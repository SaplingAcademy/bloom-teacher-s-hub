-- ============================================================================
-- TESTES LOCAIS — Assinatura única por professor (20261214120000)
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Rode com tests/sql/billing_single_subscription.run.sh. Cada linha deve começar com OK.
-- Professores: a1 cliques/abas, a2 duas assinaturas no teste, a3 duas pagas, a4 cancelada,
-- a5 renovação, a6 falha de cancelamento, a7 isolamento, a8 sandbox.
-- ============================================================================
\set QUIET on
set client_min_messages = warning;
\pset tuples_only on
\pset format unaligned

create function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
create function pg_temp.u(p text) returns uuid language sql as $$
  select ('00000000-0000-0000-0000-0000000000' || p)::uuid $$;
create function pg_temp.claim(p text, p_trial boolean default false, p_dev boolean default false) returns jsonb language sql as $$
  select public.billing_claim_checkout(pg_temp.u(p), p_dev, 'CARD', p_trial) $$;
create function pg_temp.reg(p text, p_lease text, p_checkout text, p_trial boolean default false, p_dev boolean default false) returns uuid language sql as $$
  select public.billing_register_claimed_checkout(p_lease::uuid, pg_temp.u(p), p_checkout, null, 'CARD', 8900, p_dev, p_trial,
    'https://app.abacatepay.com/pay/' || p_checkout) $$;
create function pg_temp.ev(p_id text, p_type text, p_checkout text, p_subs text, p_extra jsonb default '{}',
  p_dev boolean default false, p_at timestamptz default now()) returns jsonb language sql as $$
  select jsonb_build_object('event_id', p_id, 'event_type', p_type, 'dev_mode', p_dev, 'occurred_at', p_at,
    'checkout_id', p_checkout, 'subscription_id', p_subs, 'payload', '{}'::jsonb) || p_extra $$;
create function pg_temp.apply(p jsonb) returns text language sql as $$
  select public.billing_apply_event(p) ->> 'outcome' $$;
create function pg_temp.status(p_checkout text) returns text language sql as $$
  select status from public.billing_subscriptions where provider_checkout_id = p_checkout $$;
create function pg_temp.run_as(p_role text, p_uid uuid, p_sql text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', p_role)::text, true);
  perform set_config('role', p_role, true);
  execute p_sql;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return 'ok';
exception when others then
  perform set_config('request.jwt.claims', '', true);
  return sqlstate || ':' || sqlerrm;
end $$;
-- cria e registra um checkout pelo fluxo novo (claim → registro)
create function pg_temp.checkout(p text, p_checkout text, p_trial boolean default false, p_dev boolean default false) returns text language plpgsql as $$
declare v jsonb;
begin
  v := pg_temp.claim(p, p_trial, p_dev);
  if v->>'action' <> 'create' then return v->>'action'; end if;
  perform pg_temp.reg(p, v->>'lease', p_checkout, p_trial, p_dev);
  return 'created';
end $$;

\o /dev/null
insert into auth.users (id) select pg_temp.u('a' || g) from generate_series(1, 9) g;
update public.billing_settings set require_subscription_for_new_accounts = true;
insert into public.profiles (id) select pg_temp.u('a' || g) from generate_series(1, 9) g;
update public.billing_settings set require_subscription_for_new_accounts = false;
\o

\echo '--- 1. Dois cliques simultâneos / duas abas / checkout pendente'
select pg_temp.expect((select pg_temp.claim('a1') ->> 'action') = 'create', '1º clique: reserva a criação do checkout');
select pg_temp.expect((select pg_temp.claim('a1') ->> 'action') = 'busy', '2º clique simultâneo: aguarda (não cria outro checkout)');
select pg_temp.expect(pg_temp.claim('a1', true) ->> 'action' = 'busy', 'Mesmo com outro tipo (teste), a criação continua única');
\o /dev/null
select pg_temp.reg('a1', (select lease_token::text from public.billing_checkout_leases where teacher_id = pg_temp.u('a1')), 'bill_a1_1');
\o
select pg_temp.expect(not exists (select 1 from public.billing_checkout_leases where teacher_id = pg_temp.u('a1')),
  'Registro libera a reserva');
select pg_temp.expect((select checkout_url from public.billing_subscriptions where provider_checkout_id = 'bill_a1_1') = 'https://app.abacatepay.com/pay/bill_a1_1',
  'URL do checkout guardada para reaproveitar');
select pg_temp.expect((select v ->> 'action' = 'reuse' and v ->> 'checkout_id' = 'bill_a1_1' and v ->> 'url' like 'https://app.abacatepay.com/%'
  from (select pg_temp.claim('a1') v) x), 'Segunda aba / novo clique: reaproveita o mesmo checkout pendente');
select pg_temp.expect((select count(*) from public.billing_subscriptions where teacher_id = pg_temp.u('a1')) = 1,
  'Cliques e abas: um único checkout registrado');
select pg_temp.expect(pg_temp.claim('a1', true) ->> 'action' = 'create', 'Checkout de outro tipo (teste) não reaproveita o pendente');
delete from public.billing_checkout_leases where teacher_id = pg_temp.u('a1');
update public.billing_subscriptions set created_at = now() - interval '31 minutes' where provider_checkout_id = 'bill_a1_1';
select pg_temp.expect(pg_temp.claim('a1') ->> 'action' = 'create', 'Pendente com mais de 30 min: não é reaproveitado (novo checkout)');
update public.billing_checkout_leases set expires_at = now() - interval '1 second' where teacher_id = pg_temp.u('a1');
select pg_temp.expect(pg_temp.claim('a1') ->> 'action' = 'create', 'Reserva expirada (requisição que caiu) não trava o professor');
select pg_temp.expect((select pg_temp.reg('a1', '11111111-1111-4111-8111-111111111111', 'bill_a1_2')) is not null
  and pg_temp.status('bill_a1_2') = 'pending',
  'Checkout criado com reserva perdida ainda é registrado (nunca fica órfão)');
select pg_temp.expect(pg_temp.run_as('service_role', null,
  $$select public.billing_register_claimed_checkout(gen_random_uuid(), '00000000-0000-0000-0000-0000000000a1', 'bill_a1_x', null, 'CARD', 8900, false, false, 'https://evil.example.com/x')$$)
  like '22023:BILLING_CHECKOUT_URL_INVALID%', 'URL fora da AbacatePay é recusada');
select pg_temp.expect(pg_temp.run_as('service_role', null,
  $$select public.billing_register_checkout('00000000-0000-0000-0000-0000000000a2', 'bill_a1_1', null, 'CARD', 8900, false, false)$$)
  like '%BILLING_CHECKOUT_OWNED_BY_OTHER_TEACHER%', 'Checkout de outro professor nunca é reaproveitado/registrado');

\echo '--- 2. Assinatura viva bloqueia novo checkout'
\o /dev/null
select pg_temp.checkout('a2', 'bill_a2_1', true);
\o
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_a2_1', 'subscription.trial_started', 'bill_a2_1', 'subs_a2_1',
  jsonb_build_object('method', 'CARD', 'trial_ends_at', now() + interval '4 days'))) = 'trial_started',
  'Teste grátis confirmado pelo webhook');
select pg_temp.expect(public.teacher_has_pro_access(pg_temp.u('a2')), 'Teste grátis de 4 dias: Pro');
select pg_temp.expect((select trial_ends_at between now() + interval '3 days 23 hours' and now() + interval '4 days 1 minute'
  from public.billing_subscriptions where provider_checkout_id = 'bill_a2_1') and public.billing_trial_days() = 4,
  'Teste continua com 4 dias');
select pg_temp.expect(pg_temp.claim('a2') ->> 'action' = 'already_subscribed', 'Durante o teste: novo checkout recusado');

\echo '--- 3. Webhook duplicado (mesma entrega)'
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_a2_1', 'subscription.trial_started', 'bill_a2_1', 'subs_a2_1',
  jsonb_build_object('method', 'CARD', 'trial_ends_at', now() + interval '4 days'))) = 'duplicate',
  'Mesma entrega reenviada: "duplicate", nada é reaplicado');
select pg_temp.expect((select count(*) from public.billing_subscriptions where teacher_id = pg_temp.u('a2') and status = 'trialing') = 1,
  'Uma única assinatura em teste');

\echo '--- 4. Duas assinaturas diferentes para o mesmo professor (teste)'
-- checkout B criado antes (aba antiga, outra janela de tempo) e pago depois
insert into public.billing_subscriptions (teacher_id, dev_mode, provider_checkout_id, method, amount_cents, with_trial, checkout_url)
values (pg_temp.u('a2'), false, 'bill_a2_2', 'CARD', 8900, true, 'https://app.abacatepay.com/pay/bill_a2_2');
create temp table a2_before as select * from public.billing_subscriptions where provider_checkout_id = 'bill_a2_1';
create temp table plan_before as select plan, access_source, upgraded_at from public.teacher_subscriptions where teacher_id = pg_temp.u('a2');
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_a2_2', 'subscription.trial_started', 'bill_a2_2', 'subs_a2_2',
  jsonb_build_object('method', 'CARD', 'trial_ends_at', now() + interval '4 days'), false, now() + interval '1 second')) = 'duplicate_subscription',
  'Segunda assinatura chega pelo webhook: identificada como duplicata');
select pg_temp.expect((select status = 'duplicate' and duplicate_of = (select id from a2_before) and provider_subscription_id = 'subs_a2_2'
  from public.billing_subscriptions where provider_checkout_id = 'bill_a2_2'), 'Duplicata: status duplicate, ligada à legítima, id da assinatura guardado');
select pg_temp.expect((select row(b.*)::text = row(a.*)::text from public.billing_subscriptions b, a2_before a where b.id = a.id),
  'Assinatura legítima não foi alterada');
select pg_temp.expect((select row(t.plan, t.access_source, t.upgraded_at)::text = row(p.plan, p.access_source, p.upgraded_at)::text
  from public.teacher_subscriptions t, plan_before p where t.teacher_id = pg_temp.u('a2')),
  'Pro não é concedido de novo (plano e registro de upgrade iguais)');
select pg_temp.expect((select refund_status = 'not_required' and cancel_status = 'pending' and charge_count = 0
  and trial_ends_at is not null and not admin_action_required
  from public.billing_duplicate_subscriptions where provider_checkout_id = 'bill_a2_2'),
  'Auditoria: duplicata em teste (nada cobrado), cancelamento pendente');
select pg_temp.expect((select count(*) from public.billing_duplicate_cancel_target('subs_a2_2', false)) = 1
  and (select count(*) from public.billing_duplicate_cancel_target('subs_a2_1', false)) = 0
  and (select count(*) from public.billing_duplicate_cancel_target('subs_a2_2', true)) = 0,
  'Cancelamento só alcança a duplicata (nunca a legítima, nunca outro ambiente)');
select pg_temp.expect(public.billing_duplicate_record_cancel((select id from public.billing_duplicate_subscriptions where provider_checkout_id = 'bill_a2_2'), true) = 'cancel_requested',
  'Cancelamento pedido à AbacatePay registrado');
select pg_temp.expect((select count(*) from public.billing_duplicate_cancel_target('subs_a2_2', false)) = 0,
  'Cancelamento já pedido não é repetido');
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_a2_2c', 'subscription.cancelled', 'bill_a2_2', 'subs_a2_2',
  jsonb_build_object('cancel_policy', 'NOW', 'canceled_at', now()), false, now() + interval '2 seconds')) = 'duplicate_cancelled',
  'Webhook do cancelamento da duplicata processado');
select pg_temp.expect((select cancel_status = 'cancelled' from public.billing_duplicate_subscriptions where provider_checkout_id = 'bill_a2_2')
  and pg_temp.status('bill_a2_1') = 'trialing' and public.teacher_has_pro_access(pg_temp.u('a2')),
  'Webhook do cancelamento da duplicata: confirmado na auditoria; legítima segue em teste com Pro');

\echo '--- 5. Duas assinaturas pagas: cobrança indevida vai para reembolso manual'
\o /dev/null
select pg_temp.checkout('a3', 'bill_a3_1');
\o
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_a3_1', 'subscription.completed', 'bill_a3_1', 'subs_a3_1',
  jsonb_build_object('method', 'CARD', 'payment_amount_cents', 8900, 'amount_cents', 8900, 'period_end', now() + interval '30 days'))) = 'activated',
  '1ª assinatura paga: ativa');
insert into public.billing_subscriptions (teacher_id, dev_mode, provider_checkout_id, method, amount_cents)
values (pg_temp.u('a3'), false, 'bill_a3_2', 'CARD', 8900);
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_a3_2', 'subscription.completed', 'bill_a3_2', 'subs_a3_2',
  jsonb_build_object('method', 'CARD', 'payment_amount_cents', 8900, 'amount_cents', 8900, 'period_end', now() + interval '30 days'), false, now() + interval '1 second')) = 'duplicate_subscription',
  '2ª assinatura paga: duplicata');
select pg_temp.expect((select refund_status = 'required' and admin_action_required and charge_count = 1 and charged_amount_cents = 8900
  from public.billing_duplicate_subscriptions where provider_checkout_id = 'bill_a3_2'),
  'Cobrança indevida registrada: reembolso necessário e ação administrativa (nada é reembolsado automaticamente)');
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_a3_2r', 'subscription.renewed', 'bill_a3_2', 'subs_a3_2',
  jsonb_build_object('payment_amount_cents', 8900, 'period_end', now() + interval '60 days'), false, now() + interval '2 seconds')) = 'duplicate_charged',
  'Nova cobrança na duplicata identificada');
select pg_temp.expect((select charge_count = 2 and charged_amount_cents = 17800 from public.billing_duplicate_subscriptions where provider_checkout_id = 'bill_a3_2')
  and pg_temp.status('bill_a3_2') = 'duplicate',
  'Nova cobrança na duplicata: somada para reembolso, nunca vira assinatura');
select pg_temp.expect((select count(*) from public.billing_subscriptions where teacher_id = pg_temp.u('a3') and status in ('active', 'trialing', 'grace')) = 1,
  'Professor segue com uma única assinatura viva');
select pg_temp.expect(not public.billing_has_access('duplicate', 'CARD', null, now() + interval '30 days', now()),
  'Status duplicate nunca dá acesso');

\echo '--- 6. Renovação da legítima'
\o /dev/null
select pg_temp.checkout('a5', 'bill_a5_1');
select pg_temp.apply(pg_temp.ev('ev_a5_1', 'subscription.completed', 'bill_a5_1', 'subs_a5_1',
  jsonb_build_object('method', 'CARD', 'payment_amount_cents', 8900, 'period_end', now() + interval '30 days')));
\o
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_a5_2', 'subscription.renewed', 'bill_a5_1', 'subs_a5_1',
  jsonb_build_object('payment_amount_cents', 8900, 'period_end', now() + interval '60 days'), false, now() + interval '1 second')) = 'renewed'
  and pg_temp.status('bill_a5_1') = 'active' and not exists (select 1 from public.billing_duplicate_subscriptions where teacher_id = pg_temp.u('a5')),
  'Renovação normal: renovada, sem duplicata');
select pg_temp.expect((select amount_cents = 8900 from public.billing_subscriptions where provider_checkout_id = 'bill_a5_1'),
  'Valor continua R$ 89,00');

\echo '--- 7. Assinatura cancelada e nova tentativa após expirar'
\o /dev/null
select pg_temp.checkout('a4', 'bill_a4_1');
select pg_temp.apply(pg_temp.ev('ev_a4_1', 'subscription.completed', 'bill_a4_1', 'subs_a4_1',
  jsonb_build_object('method', 'CARD', 'payment_amount_cents', 8900, 'period_end', now() + interval '30 days')));
select public.billing_set_cancel_request(pg_temp.u('a4'), (select id from public.billing_subscriptions where provider_checkout_id = 'bill_a4_1'), true);
select pg_temp.apply(pg_temp.ev('ev_a4_c', 'subscription.cancelled', 'bill_a4_1', 'subs_a4_1',
  jsonb_build_object('cancel_policy', 'NOW', 'canceled_at', now(), 'period_end', now() + interval '30 days'), false, now() + interval '1 second'));
\o
select pg_temp.expect(pg_temp.claim('a4') ->> 'action' = 'already_subscribed',
  'Cancelada com período pago em curso: sem nova assinatura (evita cobrança dobrada)');
update public.billing_subscriptions set current_period_end = now() - interval '1 minute' where provider_checkout_id = 'bill_a4_1';
select pg_temp.expect(pg_temp.checkout('a4', 'bill_a4_2') = 'created', 'Após o fim do período: nova assinatura permitida');
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_a4_2', 'subscription.completed', 'bill_a4_2', 'subs_a4_2',
  jsonb_build_object('method', 'CARD', 'payment_amount_cents', 8900, 'period_end', now() + interval '30 days'), false, now() + interval '2 seconds')) = 'activated',
  'Nova assinatura após a cancelada é legítima (não é duplicata)');
select pg_temp.expect(public.teacher_has_pro_access(pg_temp.u('a4')), 'Nova assinatura: Pro de volta');
\o /dev/null
select pg_temp.checkout('a9', 'bill_a9_1', true);
select pg_temp.apply(pg_temp.ev('ev_a9_1', 'subscription.trial_started', 'bill_a9_1', 'subs_a9_1',
  jsonb_build_object('method', 'CARD', 'trial_ends_at', now() + interval '4 days')));
update public.billing_subscriptions set trial_ends_at = now() - interval '1 minute' where provider_checkout_id = 'bill_a9_1';
select pg_temp.apply(pg_temp.ev('ev_a9_c', 'subscription.cancelled', 'bill_a9_1', 'subs_a9_1',
  jsonb_build_object('cancel_policy', 'NOW', 'cancelled_due_to', 'max_payment_retries_exceeded', 'canceled_at', now()), false, now() + interval '1 second'));
\o
select pg_temp.expect(pg_temp.claim('a9') ->> 'action' = 'create',
  'Teste vencido e cancelado pela AbacatePay: pode assinar de novo');

\echo '--- 8. Falha ao cancelar a duplicata'
\o /dev/null
select pg_temp.checkout('a6', 'bill_a6_1');
select pg_temp.apply(pg_temp.ev('ev_a6_1', 'subscription.completed', 'bill_a6_1', 'subs_a6_1',
  jsonb_build_object('method', 'CARD', 'payment_amount_cents', 8900, 'period_end', now() + interval '30 days')));
insert into public.billing_subscriptions (teacher_id, dev_mode, provider_checkout_id, method, amount_cents, with_trial)
values (pg_temp.u('a6'), false, 'bill_a6_2', 'CARD', 8900, true);
select pg_temp.apply(pg_temp.ev('ev_a6_2', 'subscription.trial_started', 'bill_a6_2', 'subs_a6_2',
  jsonb_build_object('method', 'CARD', 'trial_ends_at', now() + interval '4 days'), false, now() + interval '1 second'));
\o
select pg_temp.expect(public.billing_duplicate_record_cancel((select id from public.billing_duplicate_subscriptions where provider_checkout_id = 'bill_a6_2'), false, 'http_500') = 'failed',
  'Falha no cancelamento devolvida como failed');
select pg_temp.expect((select admin_action_required and cancel_attempts = 1 and last_cancel_error = 'http_500'
       from public.billing_duplicate_subscriptions where provider_checkout_id = 'bill_a6_2'),
  'Falha no cancelamento: registrada, com ação administrativa');
select pg_temp.expect((select count(*) from public.billing_duplicate_cancel_target('subs_a6_2', false)) = 1,
  'Falha: a duplicata continua na fila (nova tentativa no reenvio do webhook)');
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_a6_2', 'subscription.trial_started', 'bill_a6_2', 'subs_a6_2',
  jsonb_build_object('method', 'CARD', 'trial_ends_at', now() + interval '4 days'), false, now() + interval '1 second')) = 'duplicate'
  and pg_temp.status('bill_a6_1') = 'active', 'Reenvio do webhook não reaplica nada; a legítima segue ativa');
select pg_temp.expect(public.billing_duplicate_record_cancel((select id from public.billing_duplicate_subscriptions where provider_checkout_id = 'bill_a6_2'), true) = 'cancel_requested',
  'Nova tentativa de cancelamento bem-sucedida');
select pg_temp.expect((select cancel_attempts = 2 and not admin_action_required and last_cancel_error is null
       from public.billing_duplicate_subscriptions where provider_checkout_id = 'bill_a6_2'),
  'Nova tentativa bem-sucedida: cancelamento pedido, sem pendência administrativa (nada foi cobrado)');

\echo '--- 9. Isolamento entre professores e ambientes'
select pg_temp.expect(pg_temp.claim('a7') ->> 'action' = 'create' and pg_temp.claim('a8') ->> 'action' = 'create',
  'Reserva de um professor não bloqueia outro');
\o /dev/null
select pg_temp.reg('a7', (select lease_token::text from public.billing_checkout_leases where teacher_id = pg_temp.u('a7')), 'bill_a7_1');
\o
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_a7_1', 'subscription.completed', 'bill_a7_1', 'subs_a7_1',
  jsonb_build_object('method', 'CARD', 'payment_amount_cents', 8900, 'period_end', now() + interval '30 days'))) = 'activated',
  'Assinatura de outro professor com o mesmo dia/estado: legítima (duplicata é por professor)');
delete from public.billing_checkout_leases where teacher_id = pg_temp.u('a8');
\o /dev/null
select pg_temp.checkout('a8', 'bill_a8_dev', false, true);
select pg_temp.apply(pg_temp.ev('ev_a8_dev', 'subscription.completed', 'bill_a8_dev', 'subs_a8_dev',
  jsonb_build_object('method', 'CARD', 'payment_amount_cents', 8900, 'period_end', now() + interval '30 days'), true));
\o
select pg_temp.expect(pg_temp.claim('a8') ->> 'action' = 'create' and pg_temp.claim('a8', false, true) ->> 'action' = 'already_subscribed',
  'Sandbox e produção não se misturam');
select pg_temp.expect(
  pg_temp.run_as('authenticated', pg_temp.u('a7'), $$select public.billing_claim_checkout('00000000-0000-0000-0000-0000000000a7', false, 'CARD', false)$$) like '42501:%'
  and pg_temp.run_as('authenticated', pg_temp.u('a7'), $$select public.billing_register_claimed_checkout(gen_random_uuid(), '00000000-0000-0000-0000-0000000000a7', 'bill_x', null, 'CARD', 8900, false, false, 'https://app.abacatepay.com/pay/x')$$) like '42501:%'
  and pg_temp.run_as('authenticated', pg_temp.u('a7'), $$select public.billing_duplicate_record_cancel(gen_random_uuid(), true)$$) like '42501:%'
  and pg_temp.run_as('authenticated', pg_temp.u('a7'), $$select * from public.billing_duplicate_cancel_target('subs_a2_2', false)$$) like '42501:%',
  'Professor não executa as funções de checkout/duplicata (somente o servidor)');
select pg_temp.expect(
  pg_temp.run_as('authenticated', pg_temp.u('a7'), $$select * from public.billing_duplicate_subscriptions$$) like '42501:%'
  and pg_temp.run_as('authenticated', pg_temp.u('a7'), $$select * from public.billing_checkout_leases$$) like '42501:%'
  and pg_temp.run_as('anon', null, $$select * from public.billing_duplicate_subscriptions$$) like '42501:%',
  'Auditoria e reservas inacessíveis para professor e anon');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('a7'),
    $q$do $b$ begin if exists (select 1 from public.billing_subscriptions where teacher_id <> auth.uid()) then raise exception 'vazou'; end if; end $b$$q$) = 'ok',
  'RLS: professor lê só as próprias assinaturas');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('a2'),
    $$update public.billing_subscriptions set status = 'active' where provider_checkout_id = 'bill_a2_2'$$) like '42501:%',
  'Professor não reativa a própria duplicata');
