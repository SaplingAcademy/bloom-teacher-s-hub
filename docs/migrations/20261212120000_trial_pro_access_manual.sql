-- =========================================================================================
-- Cobrança AbacatePay — Bloom Pro durante o teste grátis e permissões pelo Pro efetivo
-- Aplicação MANUAL no SQL Editor do Supabase. Não usar ferramentas de migração gerenciadas.
-- Nome sugerido para salvar a consulta: "Bloom — Pro no teste grátis (etapa 6)"
--
-- PRÉ-REQUISITOS
--   20261203120000 → 20261204120000 → 20261205120000 → 20261206120000 (cobrança) e
--   20261117120000 (apply_plan_purchase). 20261207120000 (bloqueio de gravações) é compatível.
--
-- O QUE MUDA
--   1. billing_trial_access(): regra única do teste grátis vigente — assinatura de produção em
--      'trialing' com trial_ends_at no futuro, ou cancelada PELO PROFESSOR durante o teste
--      (cancel_requested_at preenchido) até trial_ends_at; nunca depois de uma cobrança paga
--      (activated_at), que passa a seguir as regras do período pago.
--   2. billing_teacher_access(): o teste vigente dá acesso Pro (has_access = true, access_until =
--      trial_ends_at). Como teacher_has_pro_access, my_billing_access, Academy, Biblioteca e
--      Placement já consultam essa função, todos passam a liberar o Pro durante o teste.
--   3. billing_grant_paid_access (gatilho): também em 'trialing' (só produção, só depois do
--      webhook verificado subscription.trial_started) concede plan 'pro' com access_source 'paid'.
--      No teste o evento de comemoração de compra é marcado como visto (o app mostra o
--      pop-up de boas-vindas do teste). Pro manual nunca é convertido.
--   4. billing_access_gate(): o teste vigente continua respondendo 'trial' (banner com os dias
--      restantes), agora verificado antes do Pro pago; super_admin e Pro manual seguem 'ok'.
--      Contas antigas (requires_subscription = false) continuam liberadas como hoje.
--   5. Limite de 5 alunos ativos: passa a consultar o Pro efetivo (teacher_has_pro_access) em vez
--      do plano gravado. Pro pago vencido, cancelado após o período ou teste encerrado sem
--      pagamento volta aos limites do plano gratuito. Só bloqueia NOVAS ativações: nenhum aluno é
--      apagado, arquivado ou alterado, mesmo acima do limite.
--   6. Testes grátis de produção já em andamento recebem o Pro agora (mesma regra do gatilho).
--
-- O QUE NÃO MUDA
--   Webhooks (validação, ordem, idempotência), checkout, cancelamento, carência do Pix, RLS e
--   grants de tabelas, Bloom Student, dados pedagógicos, flags de billing_settings.
--   Teste encerrado sem pagamento: plan continua 'pro' (access_source 'paid') mas o Pro efetivo é
--   falso; um pagamento posterior (subscription.renewed) restaura o acesso sem novo evento.
--
-- ROLLBACK: docs/migrations/20261212120000_trial_pro_access_rollback.sql
-- Reexecutar o arquivo é seguro (idempotente). Tudo roda em uma transação.
-- =========================================================================================
begin;

do $$
begin
  if to_regprocedure('public.billing_access_gate(uuid, timestamp with time zone)') is null
     or to_regprocedure('public.teacher_has_pro_access(uuid)') is null
     or to_regprocedure('public.billing_grant_paid_access()') is null
     or to_regprocedure('public.apply_plan_purchase(uuid, text)') is null then
    raise exception 'PRECHECK: aplique antes 20261117120000 e as etapas de cobrança 20261203120000–20261206120000.';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public'
                   and table_name = 'billing_subscriptions' and column_name = 'trial_ends_at')
     or not exists (select 1 from information_schema.columns where table_schema = 'public'
                   and table_name = 'teacher_subscriptions' and column_name = 'upgrade_acknowledged_at') then
    raise exception 'PRECHECK: colunas trial_ends_at / upgrade_acknowledged_at ausentes.';
  end if;
  if to_regprocedure('public.enforce_free_plan_active_student_limit()') is null then
    raise exception 'PRECHECK: limite de alunos (20261105040000) ausente.';
  end if;
end $$;

-- ----------------------------------------------------------------------------------------
-- 1. Teste grátis vigente (regra única)
-- ----------------------------------------------------------------------------------------
create or replace function public.billing_trial_access(
  p_status text, p_cancel_requested_at timestamptz, p_trial_ends_at timestamptz, p_activated_at timestamptz,
  p_at timestamptz default now())
returns boolean
language sql
immutable
set search_path = ''
as $$
  -- uma assinatura que já teve cobrança paga (activated_at) segue as regras do período pago
  select p_trial_ends_at is not null and p_at < p_trial_ends_at and p_activated_at is null
     and (p_status = 'trialing' or (p_status = 'cancelled' and p_cancel_requested_at is not null))
$$;

revoke all on function public.billing_trial_access(text, timestamptz, timestamptz, timestamptz, timestamptz) from public, anon;
grant execute on function public.billing_trial_access(text, timestamptz, timestamptz, timestamptz, timestamptz) to authenticated, service_role;

-- ----------------------------------------------------------------------------------------
-- 2. Acesso comercial: o teste vigente dá Pro
-- ----------------------------------------------------------------------------------------
create or replace function public.billing_teacher_access(p_teacher_id uuid, p_at timestamptz default now())
returns table (source text, effective_status text, has_access boolean, access_until timestamptz, subscription_id uuid)
language sql
stable
security invoker
set search_path = ''
as $$
  with subs as (
    select b.id, b.status, b.method, b.grace_until, b.current_period_end, b.activated_at, b.created_at,
           b.trial_ends_at,
           public.billing_trial_access(b.status, b.cancel_requested_at, b.trial_ends_at, b.activated_at, p_at) as in_trial
      from public.billing_subscriptions b
     -- só assinaturas de produção: pagamentos simulados (Modo Teste) não dão acesso comercial
     where b.teacher_id = p_teacher_id and b.status <> 'pending' and b.dev_mode = false
  ),
  paid as (
    select r.id,
           public.billing_effective_status(r.status, r.method, r.grace_until, r.current_period_end, p_at) as eff,
           (r.in_trial
            or public.billing_has_access(r.status, r.method, r.grace_until, r.current_period_end, p_at)) as ok,
           case when r.in_trial then greatest(r.trial_ends_at, r.current_period_end)
                when r.status = 'grace' then r.grace_until
                when r.status = 'active'
                  then r.current_period_end + make_interval(days => public.billing_grace_days(r.method))
                else r.current_period_end end as until_at
      from subs r
     order by (r.in_trial
               or public.billing_has_access(r.status, r.method, r.grace_until, r.current_period_end, p_at)) desc,
              coalesce(r.activated_at, r.created_at) desc
     limit 1
  ),
  manual as (
    select true as ok
      from public.teacher_subscriptions s
     where s.teacher_id = p_teacher_id and s.plan = 'pro' and s.access_source is distinct from 'paid'
  )
  select 'manual', 'active', true, null::timestamptz, null::uuid
   where exists (select 1 from manual)
  union all
  select 'paid', p.eff, p.ok, p.until_at, p.id
    from paid p
   where not exists (select 1 from manual)
  union all
  select 'none', 'none', false, null::timestamptz, null::uuid
   where not exists (select 1 from manual) and not exists (select 1 from paid)
$$;

revoke all on function public.billing_teacher_access(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.billing_teacher_access(uuid, timestamptz) to service_role;

-- ----------------------------------------------------------------------------------------
-- 3. Concessão do Pro pago: também no teste confirmado pelo webhook
-- ----------------------------------------------------------------------------------------
create or replace function public.billing_grant_paid_access()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan text;
begin
  if new.dev_mode then
    -- pagamento simulado (Modo Teste): nunca altera permissões comerciais
    return null;
  end if;

  select plan into v_plan from public.teacher_subscriptions
   where teacher_id = new.teacher_id
   for update;

  if not found then
    -- a linha é criada pelo banco no cadastro; o pagamento nunca cria outra (falha visível, com retentativa)
    raise exception 'BILLING_TEACHER_SUBSCRIPTION_MISSING' using errcode = 'P0001';
  end if;

  if v_plan = 'pro' then
    -- Pro manual (ou já pago): preservado como está
    return null;
  end if;

  perform public.apply_plan_purchase(new.teacher_id, 'pro');
  update public.teacher_subscriptions
     set access_source = 'paid',
         -- no teste o app mostra as boas-vindas do teste, não a comemoração de compra
         upgrade_acknowledged_at = case when new.status = 'trialing' then now() else upgrade_acknowledged_at end,
         updated_at = now()
   where teacher_id = new.teacher_id;
  return null;
end;
$$;

revoke all on function public.billing_grant_paid_access() from public, anon, authenticated;

drop trigger if exists billing_subscriptions_grant_paid_access on public.billing_subscriptions;
create trigger billing_subscriptions_grant_paid_access
  after insert or update of status on public.billing_subscriptions
  for each row
  when (new.status in ('active', 'trialing') and new.dev_mode = false)
  execute function public.billing_grant_paid_access();

-- ----------------------------------------------------------------------------------------
-- 4. Portão de uso: 'trial' (banner) antes do Pro pago
-- ----------------------------------------------------------------------------------------
create or replace function public.billing_access_gate(p_teacher_id uuid, p_at timestamptz default now())
returns table (gate text, trial_ends_at timestamptz)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_trial_end timestamptz;
begin
  if p_teacher_id is null then
    return query select 'subscription_required'::text, null::timestamptz;
    return;
  end if;
  if public.has_role(p_teacher_id, 'super_admin'::public.app_role)
     or exists (select 1 from public.teacher_subscriptions s
                 where s.teacher_id = p_teacher_id and s.plan = 'pro'
                   and s.access_source is distinct from 'paid') then
    -- super_admin e Pro manual: como hoje
    return query select 'ok'::text, null::timestamptz;
    return;
  end if;

  -- teste grátis de produção vigente (inclusive cancelado pelo professor durante o teste)
  select b.trial_ends_at into v_trial_end
    from public.billing_subscriptions b
   where b.teacher_id = p_teacher_id and b.dev_mode = false
     and public.billing_trial_access(b.status, b.cancel_requested_at, b.trial_ends_at, b.activated_at, p_at)
   order by b.trial_ends_at desc
   limit 1;
  if v_trial_end is not null then
    return query select 'trial'::text, v_trial_end;
    return;
  end if;

  if public.teacher_has_pro_access(p_teacher_id)
     or not coalesce((select s.requires_subscription from public.teacher_subscriptions s
                       where s.teacher_id = p_teacher_id), false) then
    -- Pro pago com acesso e contas existentes: como hoje
    return query select 'ok'::text, null::timestamptz;
    return;
  end if;

  -- teste vencido sem pagamento, cancelada, suspensa ou nunca assinada: os dados ficam guardados
  return query select 'subscription_required'::text, null::timestamptz;
end;
$$;

revoke all on function public.billing_access_gate(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.billing_access_gate(uuid, timestamptz) to service_role;

-- ----------------------------------------------------------------------------------------
-- 5. Limite de 5 alunos ativos pelo Pro efetivo (só novas ativações; nada é apagado)
-- ----------------------------------------------------------------------------------------
create or replace function public.enforce_free_plan_active_student_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_active_count integer;
  v_becomes_active boolean;
begin
  v_becomes_active := lower(coalesce(new.status, '')) in ('active', 'trial')
    and (tg_op = 'INSERT' or lower(coalesce(old.status, '')) not in ('active', 'trial'));

  if not v_becomes_active then
    return new;
  end if;

  -- Pro efetivo: Pro manual, ou Pro pago com assinatura/teste dando acesso. Sem linha de
  -- assinatura, plano free ou Pro pago vencido: limite do plano gratuito (fail-closed).
  if public.teacher_has_pro_access(new.teacher_id) then
    return new;
  end if;

  -- Serializa verificações concorrentes do mesmo professor nesta transação.
  perform pg_advisory_xact_lock(hashtext(new.teacher_id::text));

  select count(*) into v_active_count
  from public.students
  where teacher_id = new.teacher_id
    and lower(coalesce(status, '')) in ('active', 'trial')
    and (tg_op = 'INSERT' or id <> new.id);

  if v_active_count >= 5 then
    raise exception 'FREE_PLAN_ACTIVE_STUDENT_LIMIT: o plano gratuito permite ate 5 alunos ativos simultaneos.'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_free_plan_active_student_limit() from public, anon, authenticated;

-- ----------------------------------------------------------------------------------------
-- 6. Testes grátis de produção já em andamento recebem o Pro (mesma regra do gatilho)
-- ----------------------------------------------------------------------------------------
do $$
declare
  v_teacher uuid;
begin
  for v_teacher in
    select distinct b.teacher_id
      from public.billing_subscriptions b
      join public.teacher_subscriptions s on s.teacher_id = b.teacher_id
     where b.dev_mode = false and b.status = 'trialing' and b.trial_ends_at > now()
       and s.plan = 'free'
  loop
    perform public.apply_plan_purchase(v_teacher, 'pro');
    update public.teacher_subscriptions
       set access_source = 'paid', upgrade_acknowledged_at = now(), updated_at = now()
     where teacher_id = v_teacher;
  end loop;
end $$;

commit;
