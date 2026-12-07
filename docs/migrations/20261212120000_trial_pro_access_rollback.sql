-- =========================================================================================
-- ROLLBACK de 20261212120000_trial_pro_access_manual.sql
-- Aplicação MANUAL no SQL Editor do Supabase. Restaura exatamente as versões anteriores:
--   billing_teacher_access / billing_grant_paid_access + gatilho (20261204120000),
--   billing_access_gate (20261206120000), limite de alunos pelo plano gravado (20261105040000).
-- Efeito: o teste grátis volta a não dar Pro. Professores que receberam plan 'pro'
-- (access_source 'paid') durante um teste ficam com o Pro efetivo FALSO até o primeiro pagamento
-- (teacher_has_pro_access consulta a assinatura); nenhum dado é apagado.
-- Atenção: com o limite voltando a ler o plano gravado, contas 'paid' vencidas voltam a não ter
-- limite de alunos (comportamento anterior). Reexecutar é seguro.
-- =========================================================================================
begin;

-- billing_teacher_access (20261204120000)
create or replace function public.billing_teacher_access(p_teacher_id uuid, p_at timestamptz default now())
returns table (source text, effective_status text, has_access boolean, access_until timestamptz, subscription_id uuid)
language sql
stable
security invoker
set search_path = ''
as $$
  with paid as (
    select b.id,
           public.billing_effective_status(b.status, b.method, b.grace_until, b.current_period_end, p_at) as eff,
           public.billing_has_access(b.status, b.method, b.grace_until, b.current_period_end, p_at) as ok,
           case when b.status = 'grace' then b.grace_until
                when b.status = 'active'
                  then b.current_period_end + make_interval(days => public.billing_grace_days(b.method))
                else b.current_period_end end as until_at
      from public.billing_subscriptions b
     -- só assinaturas de produção: pagamentos simulados (Modo Teste) não dão acesso comercial
     where b.teacher_id = p_teacher_id and b.status <> 'pending' and b.dev_mode = false
     order by public.billing_has_access(b.status, b.method, b.grace_until, b.current_period_end, p_at) desc,
              coalesce(b.activated_at, b.created_at) desc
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

-- billing_grant_paid_access + gatilho (20261204120000)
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
     set access_source = 'paid', updated_at = now()
   where teacher_id = new.teacher_id;
  return null;
end;
$$;

revoke all on function public.billing_grant_paid_access() from public, anon, authenticated;

drop trigger if exists billing_subscriptions_grant_paid_access on public.billing_subscriptions;
create trigger billing_subscriptions_grant_paid_access
  after insert or update of status on public.billing_subscriptions
  for each row
  when (new.status = 'active' and new.dev_mode = false)
  execute function public.billing_grant_paid_access();

-- billing_access_gate (20261206120000)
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
     or public.teacher_has_pro_access(p_teacher_id)
     or not coalesce((select s.requires_subscription from public.teacher_subscriptions s
                       where s.teacher_id = p_teacher_id), false) then
    -- super_admin, Pro (manual ou pago com acesso) e contas existentes: como hoje
    return query select 'ok'::text, null::timestamptz;
    return;
  end if;

  -- teste grátis de produção ainda vigente (inclusive cancelado pelo professor durante o teste)
  select b.trial_ends_at into v_trial_end
    from public.billing_subscriptions b
   where b.teacher_id = p_teacher_id and b.dev_mode = false and b.trial_ends_at > p_at
     and (b.status = 'trialing' or (b.status = 'cancelled' and b.cancel_requested_at is not null))
   order by b.trial_ends_at desc
   limit 1;
  if v_trial_end is not null then
    return query select 'trial'::text, v_trial_end;
    return;
  end if;

  -- teste vencido sem pagamento, cancelada, suspensa ou nunca assinada: os dados ficam guardados
  return query select 'subscription_required'::text, null::timestamptz;
end;
$$;

revoke all on function public.billing_access_gate(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.billing_access_gate(uuid, timestamptz) to service_role;

-- limite de alunos pelo plano gravado (20261105040000)
create or replace function public.enforce_free_plan_active_student_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan text;
  v_active_count integer;
  v_becomes_active boolean;
begin
  v_becomes_active := lower(coalesce(new.status, '')) in ('active', 'trial')
    and (tg_op = 'INSERT' or lower(coalesce(old.status, '')) not in ('active', 'trial'));

  if not v_becomes_active then
    return new;
  end if;

  select plan into v_plan
  from public.teacher_subscriptions
  where teacher_id = new.teacher_id;

  -- Sem linha de assinatura: fail-closed como 'free'.
  if coalesce(v_plan, 'free') <> 'free' then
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

drop function if exists public.billing_trial_access(text, timestamptz, timestamptz, timestamptz, timestamptz);

commit;
