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
create or replace function pg_temp.ev(p_id text, p_type text, p_at text, p_checkout text, p_subs text, p_extra jsonb default '{}'::jsonb)
returns jsonb language sql as $$
  select jsonb_build_object('event_id', p_id, 'event_type', p_type, 'dev_mode', true, 'occurred_at', p_at,
    'checkout_id', p_checkout, 'subscription_id', p_subs, 'payload', '{}'::jsonb) || p_extra $$;
grant execute on all functions in schema pg_temp to service_role;
set role service_role;

\echo '--- Checkout e trial não liberam nada'
select pg_temp.expect(public.billing_register_checkout('00000000-0000-0000-0000-00000000000a', 'bill_A_pix', null, 'PIX', 7880, true) is not null, 'Checkout Pix de A registrado');
select pg_temp.expect((select plan = 'free' and access_source is null from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-00000000000a'),
  'Checkout registrado (pending) não concede Pro');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_trial', 'subscription.trial_started', '2027-01-01T00:00:00Z', 'bill_A_pix', 'subs_A'))->>'outcome' = 'ignored_trial_not_offered'
  and (select plan = 'free' from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-00000000000a'), 'trial_started não concede Pro');

\echo '--- Pagamento confirmado: Pro pago'
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_pago', 'subscription.completed', '2027-01-02T00:00:00Z', 'bill_A_pix', 'subs_A',
  '{"method":"PIX","period_end":"2027-02-02T00:00:00Z"}'))->>'outcome' = 'activated', 'Contratação ativa a assinatura');
select pg_temp.expect((select plan = 'pro' and access_source = 'paid' and upgrade_source = 'purchase' and upgraded_to_plan = 'pro'
  from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-00000000000a'), 'Conta free vira Pro pago, com comemoração de compra');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_pago', 'subscription.completed', '2027-01-02T00:00:00Z', 'bill_A_pix', 'subs_A'))->>'outcome' = 'duplicate',
  'Retentativa do webhook é duplicate');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_renova', 'subscription.renewed', '2027-02-02T00:00:00Z', 'bill_A_pix', 'subs_A',
  '{"period_end":"2027-03-02T00:00:00Z"}'))->>'outcome' = 'renewed'
  and (select count(*) = 1 from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-00000000000a'), 'Renovação não duplica nem altera o Pro');

\echo '--- Pro manual preservado'
select pg_temp.expect(public.billing_register_checkout('00000000-0000-0000-0000-00000000000b', 'bill_B_card', null, 'CARD', 8900, true) is not null, 'Checkout cartão de B registrado');
create temp table b_before as select upgraded_at, upgrade_source from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-00000000000b';
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_b', 'subscription.completed', '2027-01-03T00:00:00Z', 'bill_B_card', 'subs_B',
  '{"method":"CARD","period_end":"2027-02-03T00:00:00Z"}'))->>'outcome' = 'activated', 'Professor com Pro manual também pode assinar');
select pg_temp.expect((select s.plan = 'pro' and s.access_source = 'manual' and s.upgraded_at is not distinct from b.upgraded_at
  and s.upgrade_source is not distinct from b.upgrade_source
  from public.teacher_subscriptions s, b_before b where s.teacher_id = '00000000-0000-0000-0000-00000000000b'), 'Pro manual não é convertido nem gera nova comemoração');

\echo '--- Sem rebaixamento automático'
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_cancel', 'subscription.cancelled', '2027-02-10T00:00:00Z', 'bill_A_pix', 'subs_A',
  '{"cancel_policy":"NEXT_CYCLE"}'))->>'outcome' = 'cancelled'
  and (select plan = 'pro' and access_source = 'paid' from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-00000000000a'),
  'Cancelamento não volta para free (acesso efetivo segue em billing_teacher_access)');
reset role;

\echo '--- Escrita direta continua bloqueada'
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
create or replace function pg_temp.try_insert() returns text language plpgsql as $$
begin
  insert into public.billing_subscriptions (teacher_id, dev_mode, provider_checkout_id, method, amount_cents, status, provider_subscription_id)
  values ('00000000-0000-0000-0000-00000000000c', true, 'bill_fake', 'PIX', 7880, 'active', 'subs_fake');
  return 'FAIL  Professor criou assinatura ativa';
exception when insufficient_privilege then return 'OK    Professor não cria assinatura ativa para ganhar Pro';
end $$;
select pg_temp.try_insert();
reset role;
select pg_temp.expect((select plan = 'free' from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-00000000000c'), 'C continua free');
