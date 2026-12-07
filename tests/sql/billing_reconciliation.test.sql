-- ============================================================================
-- TESTES LOCAIS — Conciliação AbacatePay ↔ Bloom (20261215120000)
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Rode com tests/sql/billing_reconciliation.run.sh. Cada linha deve começar com OK.
-- As "correções" abaixo são exatamente os eventos sintéticos que o servidor monta
-- (src/lib/billing/reconcile.ts) e envia a billing_apply_event.
-- Professores: b1 renovação perdida, b2 cancelamento perdido, b3 cancelada (sem reativar),
-- b4 checkout pendente pago, b5 segunda assinatura, b6 sandbox, b7 duplicata/reembolso,
-- b8 evento sem checkout, b9 isolamento; d1 administrador.
-- ============================================================================
\set QUIET on
set client_min_messages = warning;
\pset tuples_only on
\pset format unaligned

create function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
create function pg_temp.u(p text) returns uuid language sql as $$
  select ('00000000-0000-0000-0000-0000000000' || p)::uuid $$;
create function pg_temp.sid(p_checkout text) returns uuid language sql as $$
  select id from public.billing_subscriptions where provider_checkout_id = p_checkout $$;
create function pg_temp.status(p_checkout text) returns text language sql as $$
  select status from public.billing_subscriptions where provider_checkout_id = p_checkout $$;
-- evento sintético da conciliação (mesmo formato de reconcile.ts)
create function pg_temp.rec(p_type text, p_checkout text, p_subs text, p_anchor text, p_extra jsonb default '{}',
  p_dev boolean default false, p_at timestamptz default now()) returns text language sql as $$
  select public.billing_apply_event(jsonb_build_object(
    'event_id', 'reconcile:' || replace(p_type, 'subscription.', '') || ':' || p_subs || ':' || p_anchor,
    'event_type', p_type, 'dev_mode', p_dev, 'occurred_at', p_at, 'checkout_id', p_checkout,
    'subscription_id', p_subs, 'source', 'reconciliation',
    'payload', jsonb_build_object('source', 'reconciliation')) || p_extra) ->> 'outcome' $$;
create function pg_temp.run_as(p_role text, p_uid uuid, p_sql text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', p_role)::text, true);
  perform set_config('role', p_role, true);
  execute p_sql;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return 'ok';
exception when others then
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return sqlstate || ':' || sqlerrm;
end $$;
create function pg_temp.open_alerts(p_key_like text) returns bigint language sql as $$
  select count(*) from public.billing_alerts where resolved_at is null and dedupe_key like p_key_like $$;

\o /dev/null
insert into auth.users (id) select pg_temp.u('b' || g) from generate_series(1, 9) g;
insert into auth.users (id) values (pg_temp.u('d1'));
insert into public.profiles (id) select pg_temp.u('b' || g) from generate_series(1, 9) g;
insert into public.profiles (id) values (pg_temp.u('d1'));
insert into public.user_roles (user_id, role) values (pg_temp.u('d1'), 'super_admin');

insert into public.billing_subscriptions
  (teacher_id, dev_mode, provider_checkout_id, provider_subscription_id, method, amount_cents, status,
   with_trial, current_period_start, current_period_end, activated_at, last_event_at, cancelled_at, created_at)
values
  -- b1: ativa, período do Bloom vencendo hoje (renovação cujo webhook não chegou)
  (pg_temp.u('b1'), false, 'bill_b1', 'subs_b1', 'CARD', 8900, 'active', false,
   now() - interval '30 days', now() + interval '1 hour', now() - interval '30 days', now() - interval '30 days', null, now() - interval '30 days'),
  -- b2: ativa; cancelada na AbacatePay sem webhook
  (pg_temp.u('b2'), false, 'bill_b2', 'subs_b2', 'PIX', 8900, 'active', false,
   now() - interval '10 days', now() + interval '20 days', now() - interval '10 days', now() - interval '10 days', null, now() - interval '10 days'),
  -- b3: cancelada no Bloom (há 5 dias)
  (pg_temp.u('b3'), false, 'bill_b3', 'subs_b3', 'CARD', 8900, 'cancelled', false,
   now() - interval '40 days', now() - interval '5 days', now() - interval '40 days', now() - interval '5 days', now() - interval '5 days', now() - interval '40 days'),
  -- b4: checkout pendente há 1 h (pago na AbacatePay, webhook perdido)
  (pg_temp.u('b4'), false, 'bill_b4', null, 'CARD', 8900, 'pending', false, null, null, null, null, null, now() - interval '1 hour'),
  -- b5: assinatura legítima ativa + segundo checkout pendente
  (pg_temp.u('b5'), false, 'bill_b5_1', 'subs_b5_1', 'CARD', 8900, 'active', false,
   now() - interval '3 days', now() + interval '27 days', now() - interval '3 days', now() - interval '3 days', null, now() - interval '3 days'),
  (pg_temp.u('b5'), false, 'bill_b5_2', null, 'CARD', 8900, 'pending', false, null, null, null, null, null, now() - interval '2 hours'),
  -- b6: sandbox (Modo Teste)
  (pg_temp.u('b6'), true, 'bill_b6', 'subs_b6', 'CARD', 8900, 'active', false,
   now() - interval '30 days', now() + interval '1 hour', now() - interval '30 days', now() - interval '30 days', null, now() - interval '30 days'),
  -- b4/b8 fora da janela: pendentes muito novos ou muito antigos
  (pg_temp.u('b8'), false, 'bill_b8_new', null, 'CARD', 8900, 'pending', false, null, null, null, null, null, now() - interval '2 minutes'),
  (pg_temp.u('b8'), false, 'bill_b8_old', null, 'CARD', 8900, 'pending', false, null, null, null, null, null, now() - interval '9 days'),
  -- b9: cancelada há muito tempo (fora da janela de 45 dias)
  (pg_temp.u('b9'), false, 'bill_b9', 'subs_b9', 'CARD', 8900, 'cancelled', false,
   now() - interval '120 days', now() - interval '90 days', now() - interval '120 days', now() - interval '90 days', now() - interval '90 days', now() - interval '120 days');

-- b7: legítima + duplicata com cobrança e cancelamento que falhou
insert into public.billing_subscriptions
  (teacher_id, dev_mode, provider_checkout_id, provider_subscription_id, method, amount_cents, status,
   current_period_start, current_period_end, activated_at, last_event_at)
values (pg_temp.u('b7'), false, 'bill_b7_1', 'subs_b7_1', 'CARD', 8900, 'active',
        now() - interval '3 days', now() + interval '27 days', now() - interval '3 days', now() - interval '3 days');
insert into public.billing_subscriptions
  (teacher_id, dev_mode, provider_checkout_id, provider_subscription_id, method, amount_cents, status, duplicate_of, last_event_at)
values (pg_temp.u('b7'), false, 'bill_b7_2', 'subs_b7_2', 'CARD', 8900, 'duplicate', pg_temp.sid('bill_b7_1'), now() - interval '1 day');
insert into public.billing_duplicate_subscriptions
  (subscription_id, legitimate_subscription_id, teacher_id, dev_mode, provider_checkout_id, provider_subscription_id,
   detected_event_id, detected_event_type, charge_count, charged_amount_cents, refund_status, cancel_status, cancel_attempts,
   last_cancel_error, admin_action_required)
values (pg_temp.sid('bill_b7_2'), pg_temp.sid('bill_b7_1'), pg_temp.u('b7'), false, 'bill_b7_2', 'subs_b7_2',
        'ev_b7_dup', 'subscription.completed', 1, 8900, 'required', 'failed', 1, 'http_500', true);

-- b8: evento recebido há 2 h sem checkout registrado
select public.billing_apply_event(jsonb_build_object('event_id', 'ev_b8_orphan', 'event_type', 'subscription.completed',
  'dev_mode', false, 'occurred_at', now() - interval '2 hours', 'checkout_id', 'bill_b8_late', 'subscription_id', 'subs_b8_late',
  'method', 'CARD', 'amount_cents', 8900, 'payment_amount_cents', 8900,
  'period_start', now() - interval '2 hours', 'period_end', now() + interval '30 days', 'payload', '{}'::jsonb));
update public.billing_events set received_at = now() - interval '2 hours' where event_id = 'ev_b8_orphan';
\o

\echo '--- 1. Execuções simultâneas e recuperação'
create temp table runs (name text primary key, id uuid);
insert into runs values ('prod1', public.billing_reconcile_begin(false, 'apply', 'cron'));
insert into runs values ('prod2', public.billing_reconcile_begin(false, 'apply', 'cron'));
insert into runs values ('dev1', public.billing_reconcile_begin(true, 'report', 'cron'));
select pg_temp.expect((select id from runs where name = 'prod1') is not null, 'Primeira execução (produção) começa');
select pg_temp.expect((select id from runs where name = 'prod2') is null, 'Segunda execução simultânea no mesmo ambiente: recusada (busy)');
select pg_temp.expect((select id from runs where name = 'dev1') is not null, 'Sandbox tem a sua própria execução (ambientes separados)');
update public.billing_reconcile_runs set lease_expires_at = now() - interval '1 second' where id = (select id from runs where name = 'dev1');
insert into runs values ('dev2', public.billing_reconcile_begin(true, 'report', 'cron'));
select pg_temp.expect((select id from runs where name = 'dev2') is not null
  and (select status from public.billing_reconcile_runs where id = (select id from runs where name = 'dev1')) = 'expired',
  'Execução que caiu (reserva vencida) expira e a próxima assume');
select pg_temp.expect(public.billing_reconcile_finish((select id from runs where name = 'dev1'), 'ok', 0, 0, 0, 0) = 'not_running',
  'Execução expirada não registra resultado por cima da nova');
select pg_temp.expect((select count(*) from public.billing_reconcile_runs where status = 'running') = 2,
  'Uma execução em andamento por ambiente');
do $$ begin perform public.billing_reconcile_begin(false, 'everything', 'cron'); raise exception 'no error'; exception when others then
  if sqlerrm not like '%BILLING_RECONCILE_INVALID%' then raise; end if; end $$;
select pg_temp.expect(true, 'Modo inválido recusado');

\echo '--- 2. Candidatos'
create temp table cand as select * from public.billing_reconcile_candidates(false, 100);
select pg_temp.expect((select count(*) from cand where provider_checkout_id in ('bill_b1', 'bill_b2', 'bill_b3', 'bill_b4', 'bill_b5_1', 'bill_b5_2', 'bill_b7_1', 'bill_b7_2')) = 8,
  'Vivas, duplicata, cancelada recente e pendentes na janela são candidatas');
select pg_temp.expect(not exists (select 1 from cand where provider_checkout_id in ('bill_b8_new', 'bill_b8_old', 'bill_b9')),
  'Pendente recente demais/antiga e cancelada há mais de 45 dias ficam fora');
select pg_temp.expect(not exists (select 1 from cand where dev_mode) and
  (select count(*) from public.billing_reconcile_candidates(true, 100)) = 1,
  'Candidatos separados por ambiente (produção não vê sandbox e vice-versa)');
select pg_temp.expect((select duplicate_cancel_status = 'failed' and duplicate_refund_status = 'required' from cand where provider_checkout_id = 'bill_b7_2'),
  'Duplicata traz o estado de cancelamento/reembolso');

\echo '--- 3. Webhook perdido após pagamento (renovação)'
select pg_temp.expect(pg_temp.rec('subscription.renewed', 'bill_b1', 'subs_b1', 'P1',
  jsonb_build_object('period_start', now(), 'period_end', now() + interval '30 days', 'method', 'CARD', 'amount_cents', 8900)) = 'renewed',
  'Renovação confirmada pelo gateway aplicada (renewed)');
select pg_temp.expect((select current_period_end > now() + interval '29 days' from public.billing_subscriptions where provider_checkout_id = 'bill_b1'),
  'Período pago estendido');
select pg_temp.expect(pg_temp.rec('subscription.renewed', 'bill_b1', 'subs_b1', 'P1',
  jsonb_build_object('period_end', now() + interval '30 days')) = 'duplicate',
  'Mesma correção de novo (outra execução): idempotente');
select pg_temp.expect((select (public.billing_apply_event(jsonb_build_object('event_id', 'ev_b1_late', 'event_type', 'subscription.renewed',
  'dev_mode', false, 'occurred_at', now() - interval '1 hour', 'checkout_id', 'bill_b1', 'subscription_id', 'subs_b1',
  'period_end', now() + interval '30 days', 'payload', '{}'::jsonb)) ->> 'outcome') = 'ignored_stale'),
  'Webhook atrasado da mesma renovação chega depois: ignorado (fora de ordem)');

\echo '--- 4. Cancelamento não recebido'
select pg_temp.expect(pg_temp.rec('subscription.cancelled', 'bill_b2', 'subs_b2', 'C1',
  jsonb_build_object('canceled_at', now(), 'cancel_policy', 'NOW')) = 'cancelled',
  'Cancelamento confirmado pelo gateway aplicado');
select pg_temp.expect((select status = 'cancelled' and current_period_end <= now() + interval '1 second'
  from public.billing_subscriptions where provider_checkout_id = 'bill_b2'),
  'Cancelamento NOW sem pedido do professor: acesso termina no cancelamento');
select pg_temp.expect(not (select has_access from public.billing_teacher_access(pg_temp.u('b2'))),
  'Professor sem acesso pago após o cancelamento conciliado');

\echo '--- 5. Cancelada não é reativada'
select pg_temp.expect(pg_temp.rec('subscription.renewed', 'bill_b3', 'subs_b3', 'P9',
  jsonb_build_object('period_end', now() + interval '30 days')) = 'ignored_cancelled',
  'Renovação sobre assinatura cancelada: ignorada (sem reativação)');
select pg_temp.expect(pg_temp.status('bill_b3') = 'cancelled', 'Continua cancelada');

\echo '--- 6. Checkout pendente pago e segunda assinatura'
select pg_temp.expect(pg_temp.rec('subscription.completed', 'bill_b4', 'subs_b4', 'P1',
  jsonb_build_object('payment_amount_cents', 8900, 'amount_cents', 8900, 'method', 'CARD',
                     'period_start', now(), 'period_end', now() + interval '30 days')) = 'activated',
  'Pagamento do checkout pendente recuperado: ativa');
select pg_temp.expect((select plan = 'pro' from public.teacher_subscriptions where teacher_id = pg_temp.u('b4'))
  and public.teacher_has_pro_access(pg_temp.u('b4')), 'Pro concedido pelo banco (gateway confirmou)');
select pg_temp.expect(pg_temp.rec('subscription.completed', 'bill_b5_2', 'subs_b5_2', 'P1',
  jsonb_build_object('payment_amount_cents', 8900, 'period_end', now() + interval '30 days')) = 'duplicate_subscription',
  'Segunda assinatura descoberta pela conciliação: vira duplicata');
select pg_temp.expect(pg_temp.status('bill_b5_1') = 'active'
  and (select provider_subscription_id = 'subs_b5_1' from public.billing_subscriptions where provider_checkout_id = 'bill_b5_1'),
  'Assinatura legítima intocada');
select pg_temp.expect(exists (select 1 from public.billing_duplicate_cancel_target('subs_b5_2', false)),
  'Duplicata entra na fila de cancelamento (regra já aprovada)');
select pg_temp.expect(pg_temp.rec('subscription.completed', 'bill_b4', 'subs_b4', 'P0',
  jsonb_build_object('payment_amount_cents', 0)) = 'ignored_zero_payment',
  'Pagamento de R$ 0 nunca ativa');

\echo '--- 7. Sandbox / produção'
select pg_temp.expect(pg_temp.rec('subscription.renewed', 'bill_b6', 'subs_b6', 'PX',
  jsonb_build_object('period_end', now() + interval '30 days'), false) = 'environment_mismatch',
  'Correção de produção para assinatura sandbox: recusada');
select pg_temp.expect(pg_temp.rec('subscription.renewed', 'bill_b6', 'subs_b6', 'P1',
  jsonb_build_object('period_end', now() + interval '30 days'), true) = 'renewed',
  'Correção sandbox aplicada só no sandbox');
select pg_temp.expect((select plan is distinct from 'pro' from public.teacher_subscriptions where teacher_id = pg_temp.u('b6')),
  'Sandbox nunca concede o Pro');

\echo '--- 8. Divergências, verificação e pendências'
\o /dev/null
select public.billing_raise_alert('divergence', 'divergence:' || pg_temp.sid('bill_b3') || ':active_at_gateway_cancelled_in_bloom',
  'critical', false, pg_temp.sid('bill_b3'), null, '{"reason":"active_at_gateway_cancelled_in_bloom"}') is not null;
\o
\o /dev/null
select public.billing_raise_alert('divergence', 'divergence:' || pg_temp.sid('bill_b3') || ':active_at_gateway_cancelled_in_bloom',
  'warning', true, pg_temp.sid('bill_b3'), null, '{}') is not null;
\o
select pg_temp.expect((select occurrences = 2 and severity = 'critical' and teacher_id = pg_temp.u('b3') and not dev_mode
  and provider_subscription_id = 'subs_b3'
  from public.billing_alerts where dedupe_key = 'divergence:' || pg_temp.sid('bill_b3') || ':active_at_gateway_cancelled_in_bloom'),
  'Divergência repetida: uma pendência, contador, professor/ambiente vindos da assinatura (não do chamador)');
\o /dev/null
select public.billing_reconcile_record_check((select id from runs where name = 'prod1'), pg_temp.sid('bill_b3'), 'read_failed:http_503', null, true, '{}');
\o
select pg_temp.expect(pg_temp.open_alerts('divergence:' || pg_temp.sid('bill_b3') || ':%') = 1,
  'Falha temporária da API não encerra divergência (sem confirmação)');
select pg_temp.expect((select consecutive_errors = 1 from public.billing_reconcile_checks where subscription_id = pg_temp.sid('bill_b3')),
  'Falha registrada para a próxima execução');
\o /dev/null
select public.billing_reconcile_record_check((select id from runs where name = 'prod1'), pg_temp.sid('bill_b3'), 'active_at_gateway', 'ACTIVE', false,
  array['divergence:' || pg_temp.sid('bill_b3') || ':active_at_gateway_cancelled_in_bloom']);
\o
select pg_temp.expect(pg_temp.open_alerts('divergence:' || pg_temp.sid('bill_b3') || ':%') = 1,
  'Divergência ainda presente continua aberta');
\o /dev/null
select public.billing_reconcile_record_check((select id from runs where name = 'prod1'), pg_temp.sid('bill_b3'), 'consistent', 'CANCELLED', false, '{}');
\o
select pg_temp.expect(pg_temp.open_alerts('divergence:' || pg_temp.sid('bill_b3') || ':%') = 0
  and (select consecutive_errors = 0 from public.billing_reconcile_checks where subscription_id = pg_temp.sid('bill_b3')),
  'Gateway e banco voltaram a concordar: divergência encerrada automaticamente');
do $$ begin perform public.billing_reconcile_record_check((select id from runs where name = 'dev1'), pg_temp.sid('bill_b1'), 'x', null, false, '{}');
  raise exception 'no error'; exception when others then if sqlerrm not like '%NOT_RUNNING%' then raise; end if; end $$;
select pg_temp.expect(true, 'Execução expirada não grava verificações');
select pg_temp.expect((select c.provider_checkout_id <> 'bill_b3' from public.billing_reconcile_candidates(false, 1) c),
  'Rodízio: verificada agora vai para o fim da fila');

\echo '--- 9. Varredura: duplicata, reembolso, evento sem checkout'
select pg_temp.expect(public.billing_reconcile_scan(false) >= 3, 'Varredura levanta as pendências do banco');
select pg_temp.expect(pg_temp.open_alerts('duplicate_cancel_failed:' || pg_temp.sid('bill_b7_2')) = 1
  and (select severity = 'critical' from public.billing_alerts where dedupe_key = 'duplicate_cancel_failed:' || pg_temp.sid('bill_b7_2')),
  'Cancelamento de duplicata que falhou: pendência crítica');
select pg_temp.expect(pg_temp.open_alerts('refund_required:' || pg_temp.sid('bill_b7_2')) = 1,
  'Cobrança em duplicata: pendência de reembolso (nunca automático)');
select pg_temp.expect((select refund_status = 'required' from public.billing_duplicate_subscriptions where subscription_id = pg_temp.sid('bill_b7_2')),
  'Varredura não altera reembolso nem cancelamento');
select pg_temp.expect(pg_temp.open_alerts('unmatched_event:ev_b8_orphan') = 1, 'Evento sem checkout há mais de 1 h: pendência');
\o /dev/null
select public.billing_reconcile_scan(false);
\o
select pg_temp.expect((select occurrences = 2 from public.billing_alerts where dedupe_key = 'refund_required:' || pg_temp.sid('bill_b7_2') and resolved_at is null),
  'Varredura repetida não duplica pendências');
select pg_temp.expect(public.billing_reconcile_scan(true) = 0, 'Varredura do sandbox não vê pendências de produção');
select pg_temp.expect(pg_temp.status('bill_b7_1') = 'active', 'Assinatura legítima da duplicata intocada');

\echo '--- 10. Falha da conciliação'
\o /dev/null
select public.billing_reconcile_finish((select id from runs where name = 'prod1'), 'partial', 10, 2, 3, 1, null);
\o
select pg_temp.expect(pg_temp.open_alerts('reconcile_failure:false') = 1, 'Execução parcial: pendência de falha da conciliação');
insert into runs values ('prod3', public.billing_reconcile_begin(false, 'apply', 'cron'));
\o /dev/null
select public.billing_reconcile_finish((select id from runs where name = 'prod3'), 'failed', 0, 0, 0, 1, 'internal');
\o
select pg_temp.expect((select severity = 'critical' and occurrences = 2 from public.billing_alerts where dedupe_key = 'reconcile_failure:false' and resolved_at is null),
  'Falha total: mesma pendência, agora crítica');
insert into runs values ('prod4', public.billing_reconcile_begin(false, 'apply', 'cron'));
\o /dev/null
select public.billing_reconcile_finish((select id from runs where name = 'prod4'), 'ok', 10, 0, 0, 0, null);
\o
select pg_temp.expect(pg_temp.open_alerts('reconcile_failure:false') = 0, 'Execução seguinte sem falhas encerra a pendência (recuperável)');
select pg_temp.expect(pg_temp.open_alerts('reconcile_failure:true') = 0, 'Falha da produção não afeta o sandbox');

\echo '--- 11. Reprocessamento administrativo'
do $$ begin perform public.billing_admin_reprocess_event('ev_b8_orphan', pg_temp.u('b9'), 'tentativa'); raise exception 'no error';
  exception when others then if sqlstate <> '42501' then raise; end if; end $$;
select pg_temp.expect(true, 'Professor comum não reprocessa eventos (42501)');
select pg_temp.expect((select public.billing_admin_reprocess_event('ev_b8_orphan', pg_temp.u('d1'), 'antes do registro') ->> 'outcome') = 'unknown_checkout',
  'Sem checkout registrado ainda: continua unknown_checkout');
\o /dev/null
insert into public.billing_subscriptions (teacher_id, dev_mode, provider_checkout_id, method, amount_cents)
values (pg_temp.u('b8'), false, 'bill_b8_late', 'CARD', 8900);
\o
select pg_temp.expect((select r ->> 'outcome' = 'activated' and r ->> 'previous_outcome' = 'unknown_checkout'
  from (select public.billing_admin_reprocess_event('ev_b8_orphan', pg_temp.u('d1'), 'checkout registrado') r) x),
  'Administrador reprocessa com os parâmetros guardados: ativa');
select pg_temp.expect(pg_temp.open_alerts('unmatched_event:ev_b8_orphan') = 0, 'Pendência do evento encerrada pelo reprocessamento');
select pg_temp.expect((select public.billing_admin_reprocess_event('ev_b8_orphan', pg_temp.u('d1'), 'de novo') ->> 'outcome') = 'not_reprocessable'
  and (select current_period_end > now() + interval '29 days' from public.billing_subscriptions where provider_checkout_id = 'bill_b8_late'),
  'Reprocessar de novo: idempotente, nada muda');
select pg_temp.expect((select public.billing_admin_reprocess_event('ev_b1_late', pg_temp.u('d1'), null) ->> 'outcome') = 'not_reprocessable',
  'Evento já aplicado/ignorado não é reprocessado');
select pg_temp.expect((select count(*) from public.billing_admin_actions where action = 'reprocess_event' and admin_id = pg_temp.u('d1')) = 4,
  'Toda tentativa administrativa auditada');
do $$ begin perform public.billing_admin_reprocess_event('nao_existe', pg_temp.u('d1'), null); raise exception 'no error';
  exception when others then if sqlerrm not like '%BILLING_EVENT_NOT_STORED%' then raise; end if; end $$;
select pg_temp.expect(true, 'Evento inexistente: erro estável');

\echo '--- 12. Resolução administrativa'
do $$ begin perform public.billing_admin_resolve_alert((select id from public.billing_alerts where dedupe_key = 'refund_required:' || pg_temp.sid('bill_b7_2') and resolved_at is null),
  pg_temp.u('b7'), 'eu mesmo'); raise exception 'no error';
  exception when others then if sqlstate <> '42501' then raise; end if; end $$;
select pg_temp.expect(true, 'Professor não resolve pendências');
do $$ begin perform public.billing_admin_resolve_alert((select id from public.billing_alerts where dedupe_key = 'refund_required:' || pg_temp.sid('bill_b7_2') and resolved_at is null),
  pg_temp.u('d1'), ''); raise exception 'no error';
  exception when others then if sqlerrm not like '%NOTE_REQUIRED%' then raise; end if; end $$;
select pg_temp.expect(true, 'Resolução exige nota');
select pg_temp.expect(public.billing_admin_resolve_alert((select id from public.billing_alerts where dedupe_key = 'refund_required:' || pg_temp.sid('bill_b7_2') and resolved_at is null),
  pg_temp.u('d1'), 'Reembolso feito manualmente no painel da AbacatePay') = 'resolved', 'Administrador resolve com nota');
select pg_temp.expect((select resolved_by = pg_temp.u('d1') from public.billing_alerts where dedupe_key = 'refund_required:' || pg_temp.sid('bill_b7_2')),
  'Quem resolveu fica registrado');
select pg_temp.expect((select refund_status = 'required' from public.billing_duplicate_subscriptions where subscription_id = pg_temp.sid('bill_b7_2')),
  'Resolver a pendência não altera dados financeiros');

\echo '--- 13. Permissões e isolamento'
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b9'), 'select count(*) from public.billing_alerts') like '42501%',
  'Professor não lê pendências');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('d1'), 'select count(*) from public.billing_alerts') like '42501%',
  'Nem a sessão do administrador lê direto (só pelo servidor)');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b9'), 'select public.billing_reconcile_begin(false, ''apply'', ''cron'')') like '42501%',
  'Professor não inicia a conciliação');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('d1'), 'select public.billing_admin_reprocess_event(''ev_b8_orphan'', ''' || pg_temp.u('d1') || ''', null)') like '42501%',
  'Navegador não chama o reprocessamento nem com id de administrador');
select pg_temp.expect(pg_temp.run_as('anon', null, 'select * from public.billing_reconcile_candidates(false, 10)') like '42501%',
  'Anônimo não lista candidatos');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b9'), 'insert into public.billing_alerts (kind, severity, dedupe_key, dev_mode) values (''divergence'', ''warning'', ''x'', false)') like '42501%',
  'Professor não cria pendências');
select pg_temp.expect(pg_temp.run_as('service_role', null, 'select count(*) from public.billing_alerts') = 'ok',
  'service_role (servidor) lê pendências');
select pg_temp.expect(not exists (select 1 from public.billing_alerts a join public.billing_subscriptions s on s.id = a.subscription_id
  where a.teacher_id is distinct from s.teacher_id or a.dev_mode is distinct from s.dev_mode),
  'Pendências sempre com o professor e o ambiente da própria assinatura');

\echo '--- 14. Bloqueio de gravações ligado (local)'
update public.billing_settings set enforce_write_block = true;
insert into runs values ('prod5', public.billing_reconcile_begin(false, 'apply', 'cron'));
select pg_temp.expect((select id from runs where name = 'prod5') is not null
  and public.billing_reconcile_scan(false) >= 0
  and public.billing_reconcile_finish((select id from runs where name = 'prod5'), 'ok', 0, 0, 0, 0) = 'ok',
  'Com o bloqueio de gravações ligado a conciliação (servidor) continua funcionando');
update public.billing_settings set enforce_write_block = false;
