-- ============================================================================
-- TESTES LOCAIS — Teste grátis no cartão (20261206120000)
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Ordem: ambiente da etapa 4 (abacatepay_finalize.test.sql, cabeçalho) + 20261206120000 → este arquivo.
-- ============================================================================
\set QUIET on
\pset tuples_only on
insert into auth.users values ('00000000-0000-0000-0000-000000000011'), ('00000000-0000-0000-0000-000000000012'),
  ('00000000-0000-0000-0000-000000000013') on conflict do nothing;

create or replace function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
create or replace function pg_temp.ev(p_id text, p_type text, p_at timestamptz, p_checkout text, p_subs text,
  p_extra jsonb default '{}'::jsonb, p_dev boolean default false) returns jsonb language sql as $$
  select jsonb_build_object('event_id', p_id, 'event_type', p_type, 'dev_mode', p_dev, 'occurred_at', p_at,
    'checkout_id', p_checkout, 'subscription_id', p_subs, 'payload', '{}'::jsonb) || p_extra $$;
create or replace function pg_temp.gate(p_teacher uuid) returns text language sql as $$
  select gate from public.billing_access_gate(p_teacher) $$;
create or replace function pg_temp.try_register(p_teacher uuid, p_checkout text, p_method text, p_trial boolean) returns text
language plpgsql as $$
begin
  perform public.billing_register_checkout(p_teacher, p_checkout, null, p_method,
    case when p_method = 'PIX' then 7880 else 8900 end, false, p_trial);
  return 'ok';
exception when others then return sqlerrm;
end $$;
grant execute on all functions in schema pg_temp to service_role, authenticated;

\echo '--- Contas existentes preservadas; exigência desligada por padrão'
select pg_temp.expect(pg_temp.gate('00000000-0000-0000-0000-00000000000a') = 'ok' and pg_temp.gate('00000000-0000-0000-0000-00000000000b') = 'ok',
  'Contas existentes (free e Pro manual) seguem liberadas');
insert into public.profiles (id) values ('00000000-0000-0000-0000-000000000011');
select pg_temp.expect((select not requires_subscription and plan = 'free' from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-000000000011'),
  'Com a exigência desligada, conta nova continua como hoje');

\echo '--- Exigência ligada: conta nova precisa de assinatura'
update public.billing_settings set require_subscription_for_new_accounts = true;
insert into public.profiles (id) values ('00000000-0000-0000-0000-000000000012'), ('00000000-0000-0000-0000-000000000013');
select pg_temp.expect((select requires_subscription and plan = 'free' from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-000000000012'),
  'Conta nova marcada (plano free = limitações durante o teste)');
select pg_temp.expect(pg_temp.gate('00000000-0000-0000-0000-000000000012') = 'subscription_required', 'Sem teste nem assinatura: bloqueada');
select pg_temp.expect(pg_temp.gate('00000000-0000-0000-0000-000000000011') = 'ok', 'Conta criada antes de ligar segue liberada');

\echo '--- Teste grátis: só cartão, um por conta'
select pg_temp.expect(pg_temp.try_register('00000000-0000-0000-0000-000000000012', 'bill_T_pix', 'PIX', true) like 'BILLING_TRIAL_CARD_ONLY%', 'Teste no Pix recusado');
select pg_temp.expect(public.billing_trial_eligible('00000000-0000-0000-0000-000000000012', false), 'Elegível ao teste');
select pg_temp.expect(pg_temp.try_register('00000000-0000-0000-0000-000000000012', 'bill_T1', 'CARD', true) = 'ok', 'Checkout com teste registrado');
select pg_temp.expect(public.billing_trial_eligible('00000000-0000-0000-0000-000000000012', false), 'Checkout abandonado não consome o teste');
select pg_temp.expect(pg_temp.try_register('00000000-0000-0000-0000-000000000012', 'bill_T1', 'CARD', false) like 'BILLING_CHECKOUT_TRIAL_MISMATCH%', 'Mesmo checkout não muda de modalidade');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_trial_1', 'subscription.trial_started', now(), 'bill_T1', 'subs_T1',
  jsonb_build_object('method', 'CARD', 'trial_ends_at', now() + interval '4 days')))->>'outcome' = 'trial_started', 'trial_started inicia o teste');
select pg_temp.expect((select status = 'trialing' and trial_ends_at > now() from public.billing_subscriptions where provider_checkout_id = 'bill_T1'), 'Status trialing com fim do teste');
select pg_temp.expect(pg_temp.gate('00000000-0000-0000-0000-000000000012') = 'trial', 'Durante o teste: acesso de teste');
select pg_temp.expect((select plan = 'free' from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-000000000012')
  and not public.teacher_has_pro_access('00000000-0000-0000-0000-000000000012'), 'Durante o teste: sem Pro (limitações do free)');
select pg_temp.expect(not public.billing_trial_eligible('00000000-0000-0000-0000-000000000012', false), 'Teste consumido');
select pg_temp.expect(pg_temp.try_register('00000000-0000-0000-0000-000000000012', 'bill_T2', 'CARD', true) like 'BILLING_TRIAL_NOT_ELIGIBLE%', 'Segundo teste recusado no registro');
select pg_temp.expect(pg_temp.try_register('00000000-0000-0000-0000-000000000012', 'bill_T3', 'CARD', false) = 'ok', 'Assinatura sem teste continua possível');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_trial_3', 'subscription.trial_started', now(), 'bill_T3', 'subs_T3'))->>'outcome' = 'ignored_trial_not_offered',
  'trial_started em checkout sem teste não libera nada');

\echo '--- Transação de R$ 0 nunca ativa o Pro'
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_trial_zero_c', 'subscription.completed', now() + interval '1 millisecond', 'bill_T1', 'subs_T1',
  jsonb_build_object('payment_amount_cents', 0, 'period_end', now() + interval '30 days')))->>'outcome' = 'ignored_zero_payment', 'completed de R$ 0 ignorado');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_trial_zero_r', 'subscription.renewed', now() + interval '2 milliseconds', 'bill_T1', 'subs_T1',
  jsonb_build_object('payment_amount_cents', 0, 'period_end', now() + interval '30 days')))->>'outcome' = 'ignored_zero_payment', 'renewed de R$ 0 ignorado');
select pg_temp.expect((select status = 'trialing' from public.billing_subscriptions where provider_checkout_id = 'bill_T1')
  and not public.teacher_has_pro_access('00000000-0000-0000-0000-000000000012'), 'Após R$ 0: continua em teste, sem Pro');

\echo '--- Primeira cobrança paga: Pro completo'
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_trial_paid', 'subscription.renewed', now() + interval '1 second', 'bill_T1', 'subs_T1',
  jsonb_build_object('payment_amount_cents', 8900, 'period_end', now() + interval '30 days')))->>'outcome' = 'activated', '1ª cobrança (R$ 89,00) após o teste ativa a assinatura');
select pg_temp.expect((select plan = 'pro' and access_source = 'paid' from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-000000000012'),
  'Pro pago liberado após o pagamento');
select pg_temp.expect(pg_temp.gate('00000000-0000-0000-0000-000000000012') = 'ok', 'Assinante pago: liberado');

\echo '--- Teste vencido sem pagamento e cancelamento no teste'
select pg_temp.expect(pg_temp.try_register('00000000-0000-0000-0000-000000000013', 'bill_X', 'CARD', true) = 'ok', 'Outra conta registra teste');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_x_trial', 'subscription.trial_started', now() - interval '5 days', 'bill_X', 'subs_X',
  jsonb_build_object('trial_ends_at', now() - interval '1 day')))->>'outcome' = 'trial_started', 'Teste iniciado há 5 dias');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_x_fail', 'subscription.payment_failed', now() - interval '1 day', 'bill_X', 'subs_X'))->>'outcome' = 'card_payment_failed',
  'Cobrança após o teste recusada');
select pg_temp.expect(pg_temp.gate('00000000-0000-0000-0000-000000000013') = 'subscription_required', 'Teste vencido sem pagamento: bloqueada');
select pg_temp.expect((select plan = 'free' from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-000000000013')
  and exists (select 1 from public.profiles where id = '00000000-0000-0000-0000-000000000013'), 'Dados e conta preservados');

-- cancelamento pedido pelo professor durante o teste: segue no teste até o fim, sem cobrança
update public.billing_subscriptions set trial_ends_at = now() + interval '2 days', status = 'trialing', last_event_at = now() - interval '2 days'
 where provider_checkout_id = 'bill_X';
select pg_temp.expect(public.billing_set_cancel_request('00000000-0000-0000-0000-000000000013',
  (select id from public.billing_subscriptions where provider_checkout_id = 'bill_X'), true), 'Pedido de cancelamento no teste');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_x_cancel', 'subscription.cancelled', now(), 'bill_X', 'subs_X',
  '{"cancel_policy":"NOW"}'))->>'outcome' = 'cancelled', 'Cancelado na AbacatePay (sem cobrança)');
select pg_temp.expect(pg_temp.gate('00000000-0000-0000-0000-000000000013') = 'trial', 'Acesso de teste até o fim dos 4 dias');
select pg_temp.expect(not public.teacher_has_pro_access('00000000-0000-0000-0000-000000000013'), 'Cancelado no teste nunca vira Pro');

\echo '--- Sandbox e permissões'
select pg_temp.expect(public.billing_register_checkout('00000000-0000-0000-0000-000000000011', 'bill_S', null, 'CARD', 8900, true, true) is not null, 'Teste em sandbox registrado');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_s_trial', 'subscription.trial_started', now(), 'bill_S', 'subs_S',
  jsonb_build_object('trial_ends_at', now() + interval '4 days'), true))->>'outcome' = 'trial_started'
  and public.billing_trial_eligible('00000000-0000-0000-0000-000000000011', false), 'Teste em sandbox não consome o teste de produção');
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000012';
select pg_temp.expect((select gate = 'ok' from public.my_access_gate()), 'my_access_gate do próprio professor');
create or replace function pg_temp.try(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return 'allowed'; exception when insufficient_privilege then return 'blocked'; end $$;
select pg_temp.expect(pg_temp.try('select * from public.billing_access_gate(''00000000-0000-0000-0000-000000000013'')') = 'blocked', 'Portão de outro professor não é exposto');
select pg_temp.expect(pg_temp.try('select * from public.billing_settings') = 'blocked', 'Configuração não é exposta');
select pg_temp.try('update public.teacher_subscriptions set requires_subscription = false');
reset role;
select pg_temp.expect((select requires_subscription from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-000000000012'),
  'Professor não remove a exigência (RLS)');
