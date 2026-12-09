-- =========================================================================================
-- Bloom — exigir assinatura de contas NOVAS (paywall) também no banco (MANUAL)
-- Aplicar no SQL Editor do Supabase SOMENTE com aprovação da dona do projeto.
-- Requer: 20261206120000 (billing_settings, requires_subscription, billing_access_gate),
--         20261207120000 (app_write_allowed, bloqueio de gravações) e 20261212120000 (teste grátis).
--
-- PROBLEMA CORRIGIDO
--   teacher_subscriptions.requires_subscription só era marcado no INSERT, copiando
--   billing_settings.require_subscription_for_new_accounts (padrão DESLIGADO). Contas criadas com o
--   interruptor desligado (inclusive pelo botão do Google, que cria a conta no primeiro login) ficam
--   para sempre como "conta antiga": billing_access_gate devolve 'ok' e o app inteiro fica liberado.
--   Ligar o interruptor depois não as alcançava, e com enforce_write_block desligado o banco aceitava
--   qualquer gravação sem assinatura.
--
-- O QUE ESTA MIGRATION FAZ
--   1. billing_settings.require_subscription_since (timestamptz, padrão NULL = nada muda):
--      data de corte. Contas criadas a partir dela exigem assinatura mesmo que tenham sido criadas
--      com o interruptor desligado (a regra é calculada na hora, não só no INSERT).
--   2. teacher_subscriptions.subscription_exempt (boolean, padrão false): liberação explícita de uma
--      professora convidada/autorizada criada depois do corte. Só service_role/SQL Editor altera
--      (professores não têm grant de escrita na tabela). NÃO concede Pro: a conta segue as regras
--      do plano gratuito, como as contas antigas.
--   3. billing_account_requires_subscription(): regra única = requires_subscription OU (corte
--      definido E conta criada a partir do corte), exceto contas isentas.
--   4. billing_access_gate(): usa a regra única. super_admin, Pro manual, teste grátis confirmado
--      pelo webhook e Pro pago continuam exatamente como antes.
--   5. app_write_allowed(): mesmo com enforce_write_block DESLIGADO, uma conta que exige assinatura,
--      está em 'subscription_required' e NUNCA teve cobrança paga confirmada (activated_at) não
--      grava nas tabelas protegidas (alunos, aulas, finanças, Storage...). É o mesmo tratamento que
--      essas contas já teriam com o interruptor ligado: perfil, configurações, respostas do
--      onboarding, aceite legal e a configuração inicial do onboarding (RPC próprio) continuam
--      funcionando. Contas que já pagaram e venceram continuam dependendo de enforce_write_block.
--   6. billing_mark_new_account(): marca requires_subscription também quando o corte está ativo.
--
-- CONTAS EXISTENTES
--   Nada muda enquanto require_subscription_since for NULL, exceto contas que JÁ têm
--   requires_subscription = true e nunca pagaram (só existem se o interruptor antigo foi ligado):
--   essas já viam a tela de assinatura e agora também não gravam pelo banco. Contas antigas,
--   Pro manual, super_admin, teste vigente e assinantes não são afetados. Antes de definir o corte,
--   rode a consulta de PRÉVIA no fim do arquivo _verify.sql.
--
-- ATIVAÇÃO (manual, pela dona, depois de aplicar):
--   update public.billing_settings
--      set require_subscription_since = '<data/hora do corte>', require_subscription_for_new_accounts = true,
--          updated_at = now();
--   Liberar convidada autorizada: update public.teacher_subscriptions set subscription_exempt = true
--     where teacher_id = '<uuid>';
--
-- O QUE NÃO MUDA
--   Webhooks, checkout, AbacatePay, valores, teste grátis, enforce_write_block (continua como está),
--   RLS, grants de tabelas, Bloom Student, dados pedagógicos, login.
--
-- ROLLBACK: docs/migrations/20261218120000_new_account_paywall_rollback.sql
-- Reexecutar o arquivo é seguro (idempotente). Tudo roda em uma transação.
-- =========================================================================================
begin;

do $$
begin
  if to_regprocedure('public.billing_access_gate(uuid, timestamp with time zone)') is null
     or to_regprocedure('public.billing_trial_access(text, timestamp with time zone, timestamp with time zone, timestamp with time zone, timestamp with time zone)') is null
     or to_regprocedure('public.app_write_allowed()') is null
     or to_regprocedure('public.billing_mark_new_account()') is null then
    raise exception 'PRECHECK: aplique antes 20261206120000, 20261207120000 e 20261212120000.';
  end if;
end $$;

-- ----------------------------------------------------------------------------------------
-- 1–2. Configuração: data de corte e isenção explícita
-- ----------------------------------------------------------------------------------------
alter table public.billing_settings
  add column if not exists require_subscription_since timestamptz;
comment on column public.billing_settings.require_subscription_since is
  'Contas criadas a partir desta data exigem assinatura (NULL = desligado). Alterar só manualmente.';

alter table public.teacher_subscriptions
  add column if not exists subscription_exempt boolean not null default false;
comment on column public.teacher_subscriptions.subscription_exempt is
  'Professora autorizada que não precisa assinar (não concede Pro). Alterar só via service_role/SQL Editor.';

-- ----------------------------------------------------------------------------------------
-- 3. Regra única: esta conta exige assinatura?
-- ----------------------------------------------------------------------------------------
create or replace function public.billing_account_requires_subscription(p_teacher_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce((
    select not s.subscription_exempt
       and (s.requires_subscription
            or exists (select 1 from public.billing_settings c
                        where c.require_subscription_since is not null
                          and s.created_at >= c.require_subscription_since))
      from public.teacher_subscriptions s
     where s.teacher_id = p_teacher_id), false)
$$;

revoke all on function public.billing_account_requires_subscription(uuid) from public, anon, authenticated;
grant execute on function public.billing_account_requires_subscription(uuid) to service_role;

-- ----------------------------------------------------------------------------------------
-- 4. Portão de acesso (mesma ordem de antes; só a regra da conta nova mudou)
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

  -- teste grátis de produção vigente (confirmado pelo webhook)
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
     or not public.billing_account_requires_subscription(p_teacher_id) then
    -- Pro pago com acesso, contas antigas e isentas: liberadas
    return query select 'ok'::text, null::timestamptz;
    return;
  end if;

  -- conta nova sem assinatura, teste vencido, cancelada ou suspensa: os dados ficam guardados
  return query select 'subscription_required'::text, null::timestamptz;
end;
$$;

revoke all on function public.billing_access_gate(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.billing_access_gate(uuid, timestamptz) to service_role;

-- Conta que exige assinatura, está bloqueada e nunca teve cobrança paga confirmada.
create or replace function public.billing_unpaid_account_blocked(p_teacher_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select p_teacher_id is not null
     and public.billing_account_requires_subscription(p_teacher_id)
     and not exists (select 1 from public.billing_subscriptions b
                      where b.teacher_id = p_teacher_id and b.dev_mode = false and b.activated_at is not null)
     and exists (select 1 from public.billing_access_gate(p_teacher_id) g where g.gate = 'subscription_required')
$$;

revoke all on function public.billing_unpaid_account_blocked(uuid) from public, anon, authenticated;
grant execute on function public.billing_unpaid_account_blocked(uuid) to service_role;

-- ----------------------------------------------------------------------------------------
-- 5. Gravações: conta nova que nunca pagou não grava, mesmo com enforce_write_block desligado
-- ----------------------------------------------------------------------------------------
create or replace function public.app_write_allowed()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_claims jsonb;
  v_role text;
  v_session_role text := current_setting('role', true);
  v_uid uuid;
begin
  begin
    v_claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  exception when others then
    v_claims := null;
  end;
  v_role := coalesce(nullif(v_claims ->> 'role', ''), nullif(current_setting('request.jwt.claim.role', true), ''));
  if v_role is null and v_session_role in ('anon', 'authenticated', 'service_role') then
    v_role := v_session_role;
  end if;

  -- Servidor confiável: JWT de service_role (assinado com a chave secreta).
  if v_role = 'service_role' then
    return true;
  end if;
  -- Chamada interna: nenhum papel de API (pg_cron, SQL Editor, processos internos do Supabase).
  if v_role is null then
    return true;
  end if;
  if not coalesce((select s.enforce_write_block from public.billing_settings s limit 1), false) then
    -- Interruptor desligado: só a conta nova que nunca assinou fica bloqueada (20261218120000).
    if v_role = 'authenticated' then
      v_uid := auth.uid();
      if v_uid is not null and public.billing_unpaid_account_blocked(v_uid) then
        return false;
      end if;
    end if;
    return true;
  end if;
  -- Daqui em diante o interruptor está ligado: só authenticated identificado e liberado grava.
  if v_role <> 'authenticated' then
    return false; -- anon e qualquer outro papel de API
  end if;
  v_uid := auth.uid();
  if v_uid is null then
    return false;
  end if;
  return exists (select 1 from public.billing_access_gate(v_uid) g where g.gate in ('ok', 'trial'));
end;
$$;

revoke all on function public.app_write_allowed() from public, anon;
grant execute on function public.app_write_allowed() to authenticated, service_role;

-- ----------------------------------------------------------------------------------------
-- 6. Marcação no cadastro coerente com o corte
-- ----------------------------------------------------------------------------------------
create or replace function public.billing_mark_new_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.requires_subscription := coalesce(
    (select s.require_subscription_for_new_accounts
            or (s.require_subscription_since is not null and now() >= s.require_subscription_since)
       from public.billing_settings s where s.id), false);
  return new;
end;
$$;

revoke all on function public.billing_mark_new_account() from public, anon, authenticated;

commit;
