-- =============================================================================================
-- Paywall — endurecimento após a auditoria de segurança                       20261221120000
-- =============================================================================================
-- APLICAÇÃO MANUAL (SQL Editor do Supabase), depois de 20261218120000_new_account_paywall_manual.sql.
-- Idempotente (create or replace). Não cria tabelas, não altera dados, grants, RLS, cobrança,
-- interruptores (billing_settings) nem contas antigas, isentas, super_admin ou Pro manual.
--
-- Achados corrigidos (tests/sql/paywall_audit.run.sh reproduz cada um):
--   A1. Conta criada depois do corte que JÁ PAGOU e depois cancelou / deixou vencer / teve a
--       cobrança recusada continuava gravando pela API (REST/RPC) com enforce_write_block
--       desligado: billing_unpaid_account_blocked só bloqueava quem "nunca pagou" (activated_at
--       nulo). A tela já mandava essa conta para /assinatura, mas o banco aceitava as gravações.
--       Agora toda conta que exige assinatura e está em subscription_required é bloqueada no
--       banco, como a tela. O período de carência (grace) continua liberado, porque nele o portão
--       ainda responde 'ok'; dados nunca são apagados e leituras não são bloqueadas.
--   A2. Sem linha em teacher_subscriptions (ex.: falha do gatilho de plano no cadastro), a regra
--       "exige assinatura" respondia false e a conta nova ficava liberada (fail open). Agora, sem a
--       linha, vale a data de criação de auth.users contra o corte (contas de aluno excluídas).
--
-- Verificação: 20261221120000_paywall_hardening_verify.sql
-- Reversão:    20261221120000_paywall_hardening_rollback.sql (volta às regras de 20261218120000)
-- =============================================================================================

begin;

do $$
begin
  if to_regprocedure('public.billing_access_gate(uuid, timestamptz)') is null
     or to_regprocedure('public.billing_unpaid_account_blocked(uuid)') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public'
                     and table_name = 'billing_settings' and column_name = 'require_subscription_since') then
    raise exception 'PRECHECK: aplique antes 20261218120000_new_account_paywall_manual.sql';
  end if;
end $$;

-- A2: regra única "esta conta exige assinatura", sem fail open quando falta a linha do plano.
create or replace function public.billing_account_requires_subscription(p_teacher_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(
    (select not s.subscription_exempt
            and (s.requires_subscription
                 or exists (select 1 from public.billing_settings c
                             where c.require_subscription_since is not null
                               and s.created_at >= c.require_subscription_since))
       from public.teacher_subscriptions s
      where s.teacher_id = p_teacher_id),
    -- sem linha de plano: decide pela criação da conta (nunca aluno) contra o corte
    exists (select 1 from auth.users u, public.billing_settings c
             where u.id = p_teacher_id
               and c.require_subscription_since is not null
               and u.created_at >= c.require_subscription_since
               and coalesce(u.raw_app_meta_data ->> 'bloom_account', '') <> 'student'),
    false)
$$;

revoke all on function public.billing_account_requires_subscription(uuid) from public, anon, authenticated;
grant execute on function public.billing_account_requires_subscription(uuid) to service_role;

-- A1: conta que exige assinatura e está bloqueada pelo portão (nunca pagou, teste vencido,
-- cancelada, vencida ou suspensa) não grava nas tabelas protegidas nem no Storage, mesmo com
-- enforce_write_block desligado. O nome foi mantido porque app_write_allowed() o chama.
create or replace function public.billing_unpaid_account_blocked(p_teacher_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select p_teacher_id is not null
     and public.billing_account_requires_subscription(p_teacher_id)
     and exists (select 1 from public.billing_access_gate(p_teacher_id) g where g.gate = 'subscription_required')
$$;

revoke all on function public.billing_unpaid_account_blocked(uuid) from public, anon, authenticated;
grant execute on function public.billing_unpaid_account_blocked(uuid) to service_role;

commit;
