-- ============================================================================
-- TESTES LOCAIS — Cobrança AbacatePay, etapa final (20261205120000)
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Ordem: abacatepay_billing.setup.sql (ver cabeçalho), migrations de planos, Biblioteca e Placement,
-- 20261203120000, 20261204120000, 20261205120000 → este arquivo. Cada linha deve começar com OK.
-- ============================================================================
\set QUIET on
\pset tuples_only on
insert into auth.users values ('00000000-0000-0000-0000-00000000000e'), ('00000000-0000-0000-0000-00000000000f') on conflict do nothing;
insert into public.profiles (id) values ('00000000-0000-0000-0000-00000000000e'), ('00000000-0000-0000-0000-00000000000f') on conflict do nothing;
insert into public.library_resource_access (resource_id, access_level) values ('teste-pro', 'pro') on conflict (resource_id) do update set access_level = 'pro';

create or replace function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
-- evento de produção; datas relativas a agora, porque o acesso é calculado com now()
create or replace function pg_temp.ev(p_id text, p_type text, p_at timestamptz, p_checkout text, p_subs text,
  p_extra jsonb default '{}'::jsonb) returns jsonb language sql as $$
  select jsonb_build_object('event_id', p_id, 'event_type', p_type, 'dev_mode', false, 'occurred_at', p_at,
    'checkout_id', p_checkout, 'subscription_id', p_subs, 'payload', '{}'::jsonb) || p_extra $$;
create or replace function pg_temp.pay(p_teacher uuid, p_checkout text, p_subs text, p_method text,
  p_period_end timestamptz, p_at timestamptz default now() - interval '20 days') returns text language plpgsql as $$
begin
  perform public.billing_register_checkout(p_teacher, p_checkout, null, p_method,
    case when p_method = 'PIX' then 7880 else 8900 end, false);
  return public.billing_apply_event(pg_temp.ev('log_' || p_checkout, 'subscription.completed', p_at, p_checkout, p_subs,
    jsonb_build_object('method', p_method, 'period_end', p_period_end)))->>'outcome';
end $$;
create or replace function pg_temp.pro(p_teacher uuid) returns boolean language sql as $$
  select public.teacher_has_pro_access(p_teacher) $$;
create or replace function pg_temp.sub(p_checkout text) returns uuid language sql as $$
  select id from public.billing_subscriptions where provider_checkout_id = p_checkout $$;
create or replace function pg_temp.lib_as(p_teacher uuid) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_teacher::text, true);
  return public.assert_library_resource_access('teste-pro');
exception when insufficient_privilege then return 'blocked';
end $$;
create or replace function pg_temp.placement_as(p_teacher uuid) returns boolean language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_teacher::text, true);
  return public.placement_access_allowed();
end $$;
grant execute on all functions in schema pg_temp to service_role, authenticated;

\echo '--- Assinatura de produção ativa: Pro efetivo em todas as permissões'
select pg_temp.expect(pg_temp.pay('00000000-0000-0000-0000-00000000000a', 'bill_A', 'subs_A', 'PIX', now() + interval '10 days') = 'activated', 'A paga o Pix');
select pg_temp.expect(pg_temp.pro('00000000-0000-0000-0000-00000000000a'), 'A tem Pro efetivo');
select pg_temp.expect(public.can_access_academy('00000000-0000-0000-0000-00000000000a'), 'A acessa a Academy');
select pg_temp.expect(pg_temp.lib_as('00000000-0000-0000-0000-00000000000a') = 'pro', 'A abre recurso Pro da Biblioteca');
select pg_temp.expect(pg_temp.placement_as('00000000-0000-0000-0000-00000000000a'), 'A acessa o Placement');

\echo '--- Cancelamento pedido pelo professor: acesso até o fim do período pago'
select pg_temp.expect(not public.billing_set_cancel_request('00000000-0000-0000-0000-00000000000c', pg_temp.sub('bill_A'), true), 'Outro professor não marca a assinatura de A');
select pg_temp.expect(public.billing_set_cancel_request('00000000-0000-0000-0000-00000000000a', pg_temp.sub('bill_A'), true), 'Pedido de A registrado');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_A_cancel', 'subscription.cancelled', now(), 'bill_A', 'subs_A',
  jsonb_build_object('cancel_policy', 'NOW', 'canceled_at', now())))->>'outcome' = 'cancelled', 'Webhook de cancelamento (NOW) aplicado');
select pg_temp.expect((select status = 'cancelled' and current_period_end > now() from public.billing_subscriptions where provider_checkout_id = 'bill_A'),
  'Período pago preservado');
select pg_temp.expect(pg_temp.pro('00000000-0000-0000-0000-00000000000a'), 'A segue Pro até o fim do período');
select pg_temp.expect(not public.billing_set_cancel_request('00000000-0000-0000-0000-00000000000a', pg_temp.sub('bill_A'), false), 'Pedido não é desfeito depois de cancelada');

\echo '--- Cancelamento NOW sem pedido (reembolso/contestação): acesso termina na hora'
select pg_temp.expect(pg_temp.pay('00000000-0000-0000-0000-00000000000c', 'bill_C', 'subs_C', 'CARD', now() + interval '10 days') = 'activated', 'C paga no cartão');
select pg_temp.expect(pg_temp.pro('00000000-0000-0000-0000-00000000000c'), 'C vira Pro');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_C_refund', 'subscription.cancelled', now() - interval '1 minute', 'bill_C', 'subs_C',
  jsonb_build_object('cancel_policy', 'NOW', 'canceled_at', now() - interval '1 minute')))->>'outcome' = 'cancelled', 'Cancelamento NOW aplicado');
select pg_temp.expect(not pg_temp.pro('00000000-0000-0000-0000-00000000000c'), 'C perde o Pro efetivo');
select pg_temp.expect(not public.can_access_academy('00000000-0000-0000-0000-00000000000c')
  and pg_temp.lib_as('00000000-0000-0000-0000-00000000000c') = 'blocked'
  and not pg_temp.placement_as('00000000-0000-0000-0000-00000000000c'), 'Academy, Biblioteca Pro e Placement bloqueados');
select pg_temp.expect((select plan = 'pro' and access_source = 'paid' from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-00000000000c'),
  'Sem volta automática para free (dados e plano preservados)');
select pg_temp.expect(pg_temp.pay('00000000-0000-0000-0000-00000000000c', 'bill_C2', 'subs_C2', 'PIX', now() + interval '30 days', now()) = 'activated', 'C assina de novo');
select pg_temp.expect(pg_temp.pro('00000000-0000-0000-0000-00000000000c'), 'Nova assinatura restaura o acesso');

\echo '--- NEXT_CYCLE (portal/painel): acesso até o fim do período'
select pg_temp.expect(pg_temp.pay('00000000-0000-0000-0000-00000000000e', 'bill_E', 'subs_E', 'CARD', now() + interval '5 days') = 'activated', 'E paga');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_E_cancel', 'subscription.cancelled', now(), 'bill_E', 'subs_E',
  '{"cancel_policy":"NEXT_CYCLE"}'))->>'outcome' = 'cancelled', 'E cancela no portal (NEXT_CYCLE)');
select pg_temp.expect(pg_temp.pro('00000000-0000-0000-0000-00000000000e'), 'E segue Pro até o vencimento');

\echo '--- Suspensão por falta de pagamento'
select pg_temp.expect(pg_temp.pay('00000000-0000-0000-0000-00000000000f', 'bill_F', 'subs_F', 'CARD', now() - interval '1 day', now() - interval '31 days') = 'activated', 'F paga no cartão (período já vencido)');
select pg_temp.expect(not pg_temp.pro('00000000-0000-0000-0000-00000000000f'), 'Cartão vencido sem renovação: suspenso, sem Pro');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_F_renew', 'subscription.renewed', now(), 'bill_F', 'subs_F',
  jsonb_build_object('period_end', now() + interval '30 days')))->>'outcome' = 'renewed', 'Renovação paga aplicada');
select pg_temp.expect(pg_temp.pro('00000000-0000-0000-0000-00000000000f'), 'Renovação paga restaura o acesso');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_F_card_fail', 'subscription.payment_failed', now() + interval '1 second', 'bill_F', 'subs_F'))->>'outcome' = 'card_payment_failed', 'Falha no cartão registrada');
select pg_temp.expect(pg_temp.pro('00000000-0000-0000-0000-00000000000f'), 'Falha no cartão dentro do período pago mantém o período já pago');

\echo '--- Pro manual e sandbox'
select pg_temp.expect(pg_temp.pro('00000000-0000-0000-0000-00000000000b') and public.can_access_academy('00000000-0000-0000-0000-00000000000b')
  and pg_temp.lib_as('00000000-0000-0000-0000-00000000000b') = 'pro', 'Pro manual (B) inalterado');
select pg_temp.expect(not pg_temp.pro('00000000-0000-0000-0000-0000000000ad'), 'Professor sem plano Pro continua sem Pro');
reset role;
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
create or replace function pg_temp.try(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return 'allowed'; exception when insufficient_privilege then return 'blocked'; end $$;
select pg_temp.expect(pg_temp.try('select public.teacher_has_pro_access(''00000000-0000-0000-0000-00000000000b'')') = 'blocked', 'teacher_has_pro_access não é exposta ao navegador');
select pg_temp.expect(pg_temp.try('select public.billing_set_cancel_request(''00000000-0000-0000-0000-00000000000a'', gen_random_uuid(), true)') = 'blocked', 'Professor não marca cancelamento direto');
select pg_temp.expect((select cancel_requested_at is not null from public.billing_subscriptions where provider_checkout_id = 'bill_A'), 'Professor lê o próprio pedido de cancelamento');
reset role;
