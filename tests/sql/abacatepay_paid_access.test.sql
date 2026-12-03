-- ============================================================================
-- TESTES LOCAIS — Cobrança AbacatePay, Etapa 3 (20261204120000)
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Ordem: abacatepay_billing.setup.sql (ver cabeçalho) → migrations 20261203120000 e 20261204120000
-- → este arquivo. Cada linha deve começar com OK.
-- ============================================================================
\set QUIET on
\pset tuples_only on
create or replace function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
create or replace function pg_temp.ev(p_id text, p_type text, p_at text, p_checkout text, p_subs text,
  p_dev boolean, p_extra jsonb default '{}'::jsonb) returns jsonb language sql as $$
  select jsonb_build_object('event_id', p_id, 'event_type', p_type, 'dev_mode', p_dev, 'occurred_at', p_at,
    'checkout_id', p_checkout, 'subscription_id', p_subs, 'payload', '{}'::jsonb) || p_extra $$;
create or replace function pg_temp.plan_of(p_teacher uuid) returns text language sql as $$
  select plan || '/' || coalesce(access_source, '-') from public.teacher_subscriptions where teacher_id = p_teacher $$;
grant execute on all functions in schema pg_temp to service_role, authenticated;
set role service_role;

\echo '--- Sandbox (Modo Teste): nunca altera permissões comerciais'
select pg_temp.expect(public.billing_register_checkout('00000000-0000-0000-0000-00000000000a', 'bill_A_sandbox', null, 'PIX', 7880, true) is not null, 'Checkout sandbox de A registrado');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_trial', 'subscription.trial_started', '2027-01-01T00:00:00Z', 'bill_A_sandbox', 'subs_A_sandbox', true))->>'outcome' = 'ignored_trial_not_offered',
  'trial_started é ignorado');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_sandbox_pago', 'subscription.completed', '2027-01-02T00:00:00Z', 'bill_A_sandbox', 'subs_A_sandbox', true,
  '{"method":"PIX","period_end":"2027-02-02T00:00:00Z"}'))->>'outcome' = 'activated', 'Pagamento simulado ativa a assinatura de teste');
select pg_temp.expect(pg_temp.plan_of('00000000-0000-0000-0000-00000000000a') = 'free/-', 'Pagamento simulado NÃO concede Pro (plano e origem iguais)');
select pg_temp.expect((select upgraded_at is null and upgrade_source is distinct from 'purchase' from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-00000000000a'),
  'Sem comemoração de compra para pagamento simulado');
select pg_temp.expect((select source = 'none' and not has_access from public.billing_teacher_access('00000000-0000-0000-0000-00000000000a', '2027-01-10')),
  'Acesso comercial ignora a assinatura de sandbox');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_sandbox_renova', 'subscription.renewed', '2027-02-02T00:00:00Z', 'bill_A_sandbox', 'subs_A_sandbox', true,
  '{"period_end":"2027-03-02T00:00:00Z"}'))->>'outcome' = 'renewed' and pg_temp.plan_of('00000000-0000-0000-0000-00000000000a') = 'free/-',
  'Renovação simulada também não concede nada');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_prod_no_checkout_sandbox', 'subscription.renewed', '2027-02-03T00:00:00Z', 'bill_A_sandbox', 'subs_A_sandbox', false))->>'outcome' = 'environment_mismatch'
  and pg_temp.plan_of('00000000-0000-0000-0000-00000000000a') = 'free/-', 'Evento de produção não reaproveita checkout de sandbox');
reset role;

set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.expect((select source = 'none' and not has_access from public.my_billing_access()), 'my_billing_access do professor: sem acesso comercial');
select pg_temp.expect((select status = 'active' and dev_mode from public.billing_subscriptions where provider_checkout_id = 'bill_A_sandbox'),
  'O professor vê o resultado do teste na própria assinatura (RLS)');
reset role;

\echo '--- Produção: pagamento confirmado concede Pro pago'
set role service_role;
select pg_temp.expect(public.billing_register_checkout('00000000-0000-0000-0000-00000000000a', 'bill_A_prod', null, 'PIX', 7880, false) is not null, 'Checkout de produção de A registrado');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_prod_pago', 'subscription.completed', '2027-03-01T00:00:00Z', 'bill_A_prod', 'subs_A_prod', false,
  '{"method":"PIX","period_end":"2027-04-01T00:00:00Z"}'))->>'outcome' = 'activated', 'Pagamento real ativa a assinatura');
select pg_temp.expect((select plan = 'pro' and access_source = 'paid' and upgrade_source = 'purchase' and upgraded_to_plan = 'pro'
  from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-00000000000a'), 'Conta free vira Pro pago, com comemoração de compra');
select pg_temp.expect((select source = 'paid' and has_access from public.billing_teacher_access('00000000-0000-0000-0000-00000000000a', '2027-03-10')), 'Acesso comercial vem da assinatura de produção');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_prod_pago', 'subscription.completed', '2027-03-01T00:00:00Z', 'bill_A_prod', 'subs_A_prod', false))->>'outcome' = 'duplicate',
  'Retentativa do webhook é duplicate');

\echo '--- Pro manual preservado (sandbox e produção)'
create temp table b_before as select plan, access_source, upgraded_at, upgrade_source from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-00000000000b';
select pg_temp.expect(public.billing_register_checkout('00000000-0000-0000-0000-00000000000b', 'bill_B_sandbox', null, 'CARD', 8900, true) is not null
  and public.billing_register_checkout('00000000-0000-0000-0000-00000000000b', 'bill_B_prod', null, 'CARD', 8900, false) is not null, 'Checkouts de B registrados');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_b_sandbox', 'subscription.completed', '2027-01-03T00:00:00Z', 'bill_B_sandbox', 'subs_B_sandbox', true,
  '{"method":"CARD","period_end":"2027-02-03T00:00:00Z"}'))->>'outcome' = 'activated'
  and public.billing_apply_event(pg_temp.ev('log_b_prod', 'subscription.completed', '2027-01-04T00:00:00Z', 'bill_B_prod', 'subs_B_prod', false,
  '{"method":"CARD","period_end":"2027-02-04T00:00:00Z"}'))->>'outcome' = 'activated', 'Assinaturas de B ativas');
select pg_temp.expect((select s.plan = b.plan and s.access_source = 'manual' and s.upgraded_at is not distinct from b.upgraded_at
  and s.upgrade_source is not distinct from b.upgrade_source
  from public.teacher_subscriptions s, b_before b where s.teacher_id = '00000000-0000-0000-0000-00000000000b'), 'Pro manual não é convertido nem gera nova comemoração');
select pg_temp.expect((select source = 'manual' and has_access from public.billing_teacher_access('00000000-0000-0000-0000-00000000000b')), 'B continua com acesso manual');

\echo '--- Sem rebaixamento automático'
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_cancel', 'subscription.cancelled', '2027-03-10T00:00:00Z', 'bill_A_prod', 'subs_A_prod', false,
  '{"cancel_policy":"NEXT_CYCLE"}'))->>'outcome' = 'cancelled' and pg_temp.plan_of('00000000-0000-0000-0000-00000000000a') = 'pro/paid',
  'Cancelamento não volta para free (acesso efetivo segue em billing_teacher_access)');
reset role;

\echo '--- Escrita direta continua bloqueada'
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
create or replace function pg_temp.try_insert() returns text language plpgsql as $$
begin
  insert into public.billing_subscriptions (teacher_id, dev_mode, provider_checkout_id, method, amount_cents, status, provider_subscription_id)
  values ('00000000-0000-0000-0000-00000000000c', false, 'bill_fake', 'PIX', 7880, 'active', 'subs_fake');
  return 'FAIL  Professor criou assinatura ativa';
exception when insufficient_privilege then return 'OK    Professor não cria assinatura ativa para ganhar Pro';
end $$;
select pg_temp.try_insert();
reset role;
select pg_temp.expect(pg_temp.plan_of('00000000-0000-0000-0000-00000000000c') = 'free/-', 'C continua free');
