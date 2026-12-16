-- ============================================================================
-- TESTES LOCAIS — Regularização após teste grátis vencido (20270105120000)
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Rode com tests/sql/billing_trial_regularization.run.sh. Cada linha deve começar com OK.
-- Professores: b1 regularização completa (Pix), b2 teste vigente, b3 pago após o teste,
-- b4 cancelamento NEXT_CYCLE sem período, b5 por que o registro do cancelamento é obrigatório,
-- b6/b7 nunca dois checkouts pagáveis (fim da janela de 30 min), b8 cancelamento automático da
-- AbacatePay sem webhook, b9 compatibilidade com o código em produção (claim original intacto).
-- ============================================================================
\set QUIET on
set client_min_messages = warning;
\pset tuples_only on
\pset format unaligned

create function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
create function pg_temp.u(p text) returns uuid language sql as $$
  select ('00000000-0000-0000-0000-0000000000' || p)::uuid $$;
create function pg_temp.claim(p text, p_method text default 'CARD', p_trial boolean default false) returns jsonb language sql as $$
  select public.billing_claim_checkout_v2(pg_temp.u(p), false, p_method, p_trial) $$;
create function pg_temp.checkout(p text, p_checkout text, p_method text default 'CARD', p_trial boolean default false) returns text language plpgsql as $$
declare v jsonb;
begin
  v := pg_temp.claim(p, p_method, p_trial);
  if v->>'action' <> 'create' then return v->>'action'; end if;
  perform public.billing_register_claimed_checkout((v->>'lease')::uuid, pg_temp.u(p), p_checkout, null, p_method,
    case when p_method = 'PIX' then 7880 else 8900 end, false, p_trial, 'https://app.abacatepay.com/pay/' || p_checkout);
  return 'created';
end $$;
create function pg_temp.ev(p_id text, p_type text, p_checkout text, p_subs text, p_extra jsonb default '{}',
  p_at timestamptz default now()) returns jsonb language sql as $$
  select jsonb_build_object('event_id', p_id, 'event_type', p_type, 'dev_mode', false, 'occurred_at', p_at,
    'checkout_id', p_checkout, 'subscription_id', p_subs, 'payload', '{}'::jsonb) || p_extra $$;
create function pg_temp.apply(p jsonb) returns text language sql as $$
  select public.billing_apply_event(p) ->> 'outcome' $$;
create function pg_temp.row_of(p_checkout text) returns public.billing_subscriptions language sql as $$
  select * from public.billing_subscriptions where provider_checkout_id = p_checkout $$;
-- o mesmo evento que o servidor monta (regularizationCancelEvent): sem ciclo, política documentada
create function pg_temp.regularize_ev(p_checkout text, p_subs text, p_policy text, p_canceled timestamptz) returns jsonb language sql as $$
  select pg_temp.ev('regularize:cancelled:' || p_subs || ':' || p_canceled::text, 'subscription.cancelled',
    p_checkout, p_subs, jsonb_build_object('cancel_policy', p_policy, 'canceled_at', p_canceled,
    'period_start', null, 'period_end', null, 'source', 'regularization'), p_canceled) $$;
-- teste grátis confirmado pelo webhook, que terminou há p_ago
create function pg_temp.trial(p text, p_checkout text, p_subs text, p_ago interval) returns text language plpgsql as $$
begin
  perform pg_temp.checkout(p, p_checkout, 'CARD', true);
  return pg_temp.apply(pg_temp.ev('ev_' || p_checkout || '_trial', 'subscription.trial_started', p_checkout, p_subs,
    jsonb_build_object('method', 'CARD', 'trial_ends_at', now() - p_ago), now() - p_ago - interval '4 days'));
end $$;

create function pg_temp.run_as_check(p_role text) returns boolean language plpgsql as $$
begin
  return not has_function_privilege(p_role, 'public.billing_retire_pending_checkout(uuid, boolean, text)', 'execute');
end $$;

\o /dev/null
insert into auth.users (id) select pg_temp.u('b' || g) from generate_series(1, 9) g;
insert into public.profiles (id) select pg_temp.u('b' || g) from generate_series(1, 9) g;
\o

\echo '--- 1. Teste vencido sem pagamento: só a regularização segue'
select pg_temp.expect(pg_temp.trial('b1', 'bill_b1_t', 'subs_b1_t', interval '2 days') = 'trial_started', 'Teste grátis confirmado (vencido há 2 dias)');
select pg_temp.expect((pg_temp.row_of('bill_b1_t')).status = 'trialing' and not public.teacher_has_pro_access(pg_temp.u('b1')),
  'Linha segue "trialing", sem acesso Pro');
select pg_temp.expect(pg_temp.claim('b1') ->> 'action' = 'regularization_required', 'Cartão: checkout recusado enquanto a anterior pode cobrar');
select pg_temp.expect(pg_temp.claim('b1', 'PIX') ->> 'action' = 'regularization_required', 'Pix: checkout recusado enquanto a anterior pode cobrar');
select pg_temp.expect(not exists (select 1 from public.billing_checkout_leases where teacher_id = pg_temp.u('b1')),
  'Nenhuma reserva criada antes da regularização');

\echo '--- 2. Cancelamento confirmado na AbacatePay registrado pelo caminho do webhook'
-- canceledAt vem da AbacatePay: o mesmo fato tem sempre o mesmo instante
select now() - interval '1 minute' as b1_cancel \gset
select pg_temp.expect(pg_temp.apply(pg_temp.regularize_ev('bill_b1_t', 'subs_b1_t', 'NOW', :'b1_cancel')) = 'cancelled',
  'Evento da regularização: "cancelled"');
select pg_temp.expect((pg_temp.row_of('bill_b1_t')).status = 'cancelled'
  and coalesce((pg_temp.row_of('bill_b1_t')).current_period_end, '-infinity') <= now()
  and (pg_temp.row_of('bill_b1_t')).activated_at is null,
  'Linha cancelada, período termina no cancelamento (nada é liberado)');
select pg_temp.expect(not public.teacher_has_pro_access(pg_temp.u('b1'))
  and (select gate from public.billing_access_gate(pg_temp.u('b1'))) is distinct from 'trial',
  'Continua sem acesso: o acesso só volta com pagamento confirmado');
select pg_temp.expect(pg_temp.apply(pg_temp.regularize_ev('bill_b1_t', 'subs_b1_t', 'NOW', :'b1_cancel')) = 'duplicate',
  'Mesmo fato de novo (outra aba): idempotente');
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_b1_cancel_hook', 'subscription.cancelled', 'bill_b1_t', 'subs_b1_t',
  jsonb_build_object('cancel_policy', 'NOW', 'canceled_at', now()))) = 'already_cancelled',
  'Webhook real do cancelamento depois: "already_cancelled"');
select pg_temp.expect((select count(*) from public.billing_subscriptions where teacher_id = pg_temp.u('b1')) = 1,
  'Dados preservados: nenhuma linha apagada');

\echo '--- 3. Novo checkout: sem teste, uma página pagável por vez'
select pg_temp.expect(pg_temp.claim('b1', 'CARD', true) ->> 'action' = 'trial_used', 'Segundo teste grátis recusado antes de criar na AbacatePay');
select pg_temp.expect(pg_temp.checkout('b1', 'bill_b1_pix', 'PIX') = 'created', 'Regularização por Pix: checkout criado');
select pg_temp.expect((pg_temp.row_of('bill_b1_pix')).status = 'pending' and not (pg_temp.row_of('bill_b1_pix')).with_trial,
  'Checkout pendente, sem teste');
select pg_temp.expect(pg_temp.claim('b1', 'PIX') ->> 'action' = 'reuse', 'Novo clique no Pix: mesma página');
select pg_temp.expect((select v ->> 'action' = 'retire_required' and v ->> 'checkout_id' = 'bill_b1_pix'
  from (select pg_temp.claim('b1', 'CARD') v) x),
  'Cartão com Pix aberto: "retire_required" (o Pix precisa ser desativado antes; sem duas páginas pagáveis)');
select pg_temp.expect(not exists (select 1 from public.billing_checkout_leases where teacher_id = pg_temp.u('b1')),
  'Nenhuma reserva enquanto houver outro link pagável');
select pg_temp.expect(not public.teacher_has_pro_access(pg_temp.u('b1')), 'Checkout criado não libera nada');

\echo '--- 4. Pagamento confirmado pelo webhook restabelece o acesso'
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_b1_pix_paid', 'subscription.completed', 'bill_b1_pix', 'subs_b1_pix',
  jsonb_build_object('method', 'PIX', 'amount_cents', 7880, 'payment_amount_cents', 7880,
    'period_start', now(), 'period_end', now() + interval '1 month'))) = 'activated',
  'Pix pago: "activated" (não é tratado como duplicata)');
select pg_temp.expect(public.teacher_has_pro_access(pg_temp.u('b1'))
  and (select gate from public.billing_access_gate(pg_temp.u('b1'))) = 'ok', 'Acesso restabelecido após a confirmação');
select pg_temp.expect(not exists (select 1 from public.billing_duplicate_subscriptions where teacher_id = pg_temp.u('b1')),
  'Nenhuma assinatura duplicada');
select pg_temp.expect(pg_temp.claim('b1', 'CARD') ->> 'action' = 'already_subscribed', 'Pago: nenhum checkout novo');

\echo '--- 5. Casos que não mudam'
select pg_temp.expect(pg_temp.trial('b2', 'bill_b2_t', 'subs_b2_t', interval '-2 days') = 'trial_started'
  and pg_temp.claim('b2') ->> 'action' = 'already_subscribed', 'Teste vigente: "already_subscribed" (como antes)');
select pg_temp.expect(pg_temp.trial('b3', 'bill_b3_t', 'subs_b3_t', interval '1 day') = 'trial_started'
  and pg_temp.apply(pg_temp.ev('ev_b3_paid', 'subscription.renewed', 'bill_b3_t', 'subs_b3_t',
    jsonb_build_object('method', 'CARD', 'amount_cents', 8900, 'payment_amount_cents', 8900,
      'period_start', now() - interval '1 day', 'period_end', now() + interval '29 days'))) = 'activated'
  and pg_temp.claim('b3') ->> 'action' = 'already_subscribed', 'Primeira cobrança após o teste paga: "already_subscribed"');

\echo '--- 6. NEXT_CYCLE nunca cria período em teste não pago'
select pg_temp.expect(pg_temp.trial('b4', 'bill_b4_t', 'subs_b4_t', interval '3 days') = 'trial_started'
  and pg_temp.apply(pg_temp.regularize_ev('bill_b4_t', 'subs_b4_t', 'NEXT_CYCLE', now() - interval '1 hour')) = 'cancelled'
  and not public.teacher_has_pro_access(pg_temp.u('b4'))
  and pg_temp.claim('b4', 'CARD') ->> 'action' = 'create', 'Cancelado (NEXT_CYCLE) sem período: sem acesso; checkout liberado');

\echo '--- 7. Por que o cancelamento precisa ser registrado antes'
select pg_temp.expect(pg_temp.trial('b5', 'bill_b5_t', 'subs_b5_t', interval '2 days') = 'trial_started', 'Teste vencido (b5)');
\o /dev/null
-- caminho antigo (registro direto, sem claim): a linha vencida ainda está "trialing"
select public.billing_register_checkout(pg_temp.u('b5'), 'bill_b5_card', null, 'CARD', 8900, false, false);
\o
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_b5_paid', 'subscription.completed', 'bill_b5_card', 'subs_b5_card',
  jsonb_build_object('method', 'CARD', 'amount_cents', 8900, 'payment_amount_cents', 8900,
    'period_start', now(), 'period_end', now() + interval '1 month'))) = 'duplicate_subscription'
  and not public.teacher_has_pro_access(pg_temp.u('b5')),
  'Sem o registro do cancelamento, o pagamento novo vira duplicata (por isso o claim exige a regularização)');

\echo '--- 8. Fim da janela de 30 min: nunca dois checkouts pagáveis'
select pg_temp.expect(pg_temp.checkout('b6', 'bill_b6_1') = 'created', 'Checkout de cartão criado (b6)');
update public.billing_subscriptions set created_at = now() - interval '31 minutes' where provider_checkout_id = 'bill_b6_1';
select pg_temp.expect((select v ->> 'action' = 'retire_required' and v ->> 'checkout_id' = 'bill_b6_1'
  from (select pg_temp.claim('b6') v) x), 'Pendente com mais de 30 min: "retire_required" (antes: criava um segundo)');
select pg_temp.expect(pg_temp.claim('b6', 'CARD', true) ->> 'action' = 'retire_required', 'Outro tipo também exige a desativação');
select pg_temp.expect(not public.billing_retire_pending_checkout(pg_temp.u('b7'), false, 'bill_b6_1'),
  'Retirar checkout de outro professor: nada muda');
select pg_temp.expect(not public.billing_retire_pending_checkout(pg_temp.u('b6'), true, 'bill_b6_1'),
  'Retirar no outro ambiente: nada muda');
select pg_temp.expect(public.billing_retire_pending_checkout(pg_temp.u('b6'), false, 'bill_b6_1')
  and (pg_temp.row_of('bill_b6_1')).checkout_retired_at is not null
  and (pg_temp.row_of('bill_b6_1')).status = 'pending', 'Retirado: continua "pending" (um pagamento tardio ainda é processado)');
select pg_temp.expect(not public.billing_retire_pending_checkout(pg_temp.u('b6'), false, 'bill_b6_1'), 'Retirar de novo: idempotente');
select pg_temp.expect(pg_temp.checkout('b6', 'bill_b6_2') = 'created', 'Depois da desativação comprovada: novo checkout');
select pg_temp.expect(pg_temp.claim('b6') ->> 'checkout_id' = 'bill_b6_2', 'O retirado nunca é reaproveitado');
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_b6_late', 'subscription.completed', 'bill_b6_1', 'subs_b6_1',
  jsonb_build_object('method', 'CARD', 'amount_cents', 8900, 'payment_amount_cents', 8900,
    'period_start', now(), 'period_end', now() + interval '1 month'))) = 'activated',
  'Pagamento tardio no link retirado: processado normalmente (nada se perde)');
select pg_temp.expect((select has_access from public.billing_teacher_access(pg_temp.u('b6'))),
  'Pagamento tardio: acesso concedido pelo banco');
select pg_temp.expect(pg_temp.claim('b6') ->> 'action' = 'already_subscribed', 'Pago: nenhum checkout novo');
select pg_temp.expect((select count(*) from public.billing_subscriptions where teacher_id = pg_temp.u('b6')) = 2,
  'Dados preservados');
-- b7: um pendente recente reaproveitável E um antigo ainda pagável
select pg_temp.expect(pg_temp.checkout('b7', 'bill_b7_1') = 'created', 'Checkout antigo (b7)');
update public.billing_subscriptions set created_at = now() - interval '2 hours' where provider_checkout_id = 'bill_b7_1';
\o /dev/null
select public.billing_register_checkout(pg_temp.u('b7'), 'bill_b7_2', null, 'CARD', 8900, false, false);
update public.billing_subscriptions set checkout_url = 'https://app.abacatepay.com/pay/bill_b7_2' where provider_checkout_id = 'bill_b7_2';
\o
select pg_temp.expect((select v ->> 'action' = 'retire_required' and v ->> 'checkout_id' = 'bill_b7_1'
  from (select pg_temp.claim('b7') v) x), 'Com um recente e um antigo pagável: o antigo é desativado antes de reaproveitar');
select pg_temp.expect(public.billing_retire_pending_checkout(pg_temp.u('b7'), false, 'bill_b7_1')
  and pg_temp.claim('b7') ->> 'checkout_id' = 'bill_b7_2', 'Depois: reaproveita o recente (um único link pagável)');
select pg_temp.expect(pg_temp.run_as_check('anon') and pg_temp.run_as_check('authenticated'),
  'anon/authenticated não executam billing_retire_pending_checkout');

\echo '--- 9. Cancelamento automático (retentativas esgotadas) sem o webhook de cancelamento'
select pg_temp.expect(pg_temp.trial('b8', 'bill_b8_t', 'subs_b8_t', interval '3 days') = 'trial_started'
  and pg_temp.claim('b8') ->> 'action' = 'regularization_required', 'Teste vencido, AbacatePay ainda sem resposta: nada é criado');
select now() - interval '1 hour' as b8_cancel \gset
-- o servidor leu CANCELLED na API (max_payment_retries_exceeded) e registra pelo caminho do webhook
select pg_temp.expect(pg_temp.apply(pg_temp.ev('regularize:cancelled:subs_b8_t:' || :'b8_cancel', 'subscription.cancelled',
  'bill_b8_t', 'subs_b8_t', jsonb_build_object('cancel_policy', null, 'cancelled_due_to', 'max_payment_retries_exceeded',
    'canceled_at', :'b8_cancel'::timestamptz, 'period_start', null, 'period_end', null, 'source', 'regularization'),
  :'b8_cancel'::timestamptz)) = 'cancelled', 'Cancelamento lido na API registrado sem o webhook (sem política, sem ciclo)');
select pg_temp.expect(not public.teacher_has_pro_access(pg_temp.u('b8'))
  and (pg_temp.row_of('bill_b8_t')).activated_at is null, 'Nenhum acesso concedido pelo cancelamento');
select pg_temp.expect(pg_temp.claim('b8', 'CARD', true) ->> 'action' = 'trial_used', 'Sem outro teste grátis');
select pg_temp.expect(pg_temp.checkout('b8', 'bill_b8_card') = 'created', 'Novo checkout de cartão liberado');
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_b8_hook_late', 'subscription.cancelled', 'bill_b8_t', 'subs_b8_t',
  jsonb_build_object('cancel_policy', 'NOW', 'cancelled_due_to', 'max_payment_retries_exceeded', 'canceled_at', :'b8_cancel'::timestamptz))) = 'already_cancelled',
  'Webhook de cancelamento que chega depois: "already_cancelled"');
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_b8_paid', 'subscription.completed', 'bill_b8_card', 'subs_b8_card',
  jsonb_build_object('method', 'CARD', 'amount_cents', 8900, 'payment_amount_cents', 8900,
    'period_start', now(), 'period_end', now() + interval '1 month'))) = 'activated',
  'Pagamento aprovado (webhook verificado): "activated", não duplicata');
select pg_temp.expect(public.teacher_has_pro_access(pg_temp.u('b8')), 'Acesso volta só com o pagamento confirmado');
select pg_temp.expect(pg_temp.claim('b8') ->> 'action' = 'already_subscribed'
  and public.billing_claim_checkout(pg_temp.u('b8'), false, 'CARD', false) ->> 'action' = 'already_subscribed',
  'Contratação duplicada depois do pagamento: recusada (v2 e claim original)');

\echo '--- 10. Compatibilidade com o código em produção'
select pg_temp.expect(public.billing_checkout_contract() = 20270105, 'Contrato 20270105 disponível para o servidor novo');
select pg_temp.expect(not has_function_privilege('anon', 'public.billing_checkout_contract()', 'execute')
  and not has_function_privilege('authenticated', 'public.billing_checkout_contract()', 'execute')
  and not has_function_privilege('anon', 'public.billing_claim_checkout_v2(uuid, boolean, text, boolean, integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.billing_claim_checkout_v2(uuid, boolean, text, boolean, integer)', 'execute'),
  'Funções novas fechadas para anon/authenticated');
select pg_temp.expect(position('retire_required' in pg_get_functiondef('public.billing_claim_checkout(uuid, boolean, text, boolean, integer)'::regprocedure)) = 0
  and position('regularization_required' in pg_get_functiondef('public.billing_claim_checkout(uuid, boolean, text, boolean, integer)'::regprocedure)) = 0,
  'Claim original (usado pelo código atual) não foi alterado');
select pg_temp.expect(public.billing_claim_checkout(pg_temp.u('b1'), false, 'CARD', false) ->> 'action' in ('create', 'already_subscribed', 'busy', 'reuse'),
  'Claim original só devolve ações que o código atual entende');
