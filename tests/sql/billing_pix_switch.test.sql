-- ============================================================================
-- TESTES LOCAIS — Troca cartão → Pix Automático no teste grátis (20261222120000)
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Rode com tests/sql/billing_pix_switch.run.sh. Cada linha deve começar com OK.
-- Nenhuma chamada à AbacatePay: os eventos do webhook são simulados.
-- Professores: b1 troca confirmada, b2 perto da cobrança, b3 cartão cobrado antes do Pix,
-- b4 cancelamento do cartão falha e cartão cobra, b5 sem teste, b6 duas autorizações Pix,
-- b7 cancelamento pedido, b8 teste expira antes da autorização, b9 sandbox isolado.
-- ============================================================================
\set QUIET on
set client_min_messages = warning;
\pset tuples_only on
\pset format unaligned

create function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
create function pg_temp.u(p text) returns uuid language sql as $$
  select ('00000000-0000-0000-0000-0000000000' || p)::uuid $$;
create function pg_temp.ev(p_id text, p_type text, p_checkout text, p_subs text, p_extra jsonb default '{}',
  p_dev boolean default false, p_at timestamptz default now()) returns jsonb language sql as $$
  select jsonb_build_object('event_id', p_id, 'event_type', p_type, 'dev_mode', p_dev, 'occurred_at', p_at,
    'checkout_id', p_checkout, 'subscription_id', p_subs, 'payload', '{}'::jsonb) || p_extra $$;
create function pg_temp.apply(p jsonb) returns text language sql as $$
  select public.billing_apply_event(p) ->> 'outcome' $$;
create function pg_temp.status(p_checkout text) returns text language sql as $$
  select status from public.billing_subscriptions where provider_checkout_id = p_checkout $$;
create function pg_temp.sw(p text, p_dev boolean default false) returns jsonb language sql as $$
  select public.billing_claim_method_switch(pg_temp.u(p), p_dev) $$;
-- teste grátis de cartão confirmado pelo webhook (fluxo normal: claim → registro → trial_started)
create function pg_temp.card_trial(p text, p_ends interval default interval '3 days', p_dev boolean default false)
returns text language plpgsql as $$
declare v jsonb;
begin
  v := public.billing_claim_checkout(pg_temp.u(p), p_dev, 'CARD', true);
  perform public.billing_register_claimed_checkout((v->>'lease')::uuid, pg_temp.u(p), 'bill_' || p || '_card', null,
    'CARD', 8900, p_dev, true, 'https://app.abacatepay.com/pay/bill_' || p || '_card');
  return pg_temp.apply(pg_temp.ev('ev_' || p || '_trial', 'subscription.trial_started', 'bill_' || p || '_card',
    'subs_' || p || '_card', jsonb_build_object('method', 'CARD', 'trial_ends_at', now() + p_ends,
    'next_charge_at', now() + p_ends), p_dev));
end $$;
-- pedido de troca: claim → checkout Pix criado na AbacatePay → registro
create function pg_temp.switch_checkout(p text, p_checkout text, p_dev boolean default false) returns text language plpgsql as $$
declare v jsonb;
begin
  v := pg_temp.sw(p, p_dev);
  if v->>'action' <> 'create' then return v->>'action'; end if;
  perform public.billing_register_switch_checkout((v->>'lease')::uuid, pg_temp.u(p), (v->>'from_subscription_id')::uuid,
    p_checkout, null, 7880, p_dev, 'https://app.abacatepay.com/pay/' || p_checkout);
  return 'created';
end $$;
create function pg_temp.pix_paid(p_id text, p_checkout text, p_subs text, p_dev boolean default false) returns text language sql as $$
  select pg_temp.apply(pg_temp.ev(p_id, 'subscription.completed', p_checkout, p_subs,
    jsonb_build_object('method', 'PIX', 'amount_cents', 7880, 'payment_amount_cents', 7880,
      'period_start', now(), 'period_end', now() + interval '1 month', 'next_charge_at', now() + interval '1 month'), p_dev)) $$;
create function pg_temp.sw_row(p_checkout text) returns public.billing_method_switches language sql as $$
  select s.* from public.billing_method_switches s
    join public.billing_subscriptions t on t.id = s.to_subscription_id
   where t.provider_checkout_id = p_checkout $$;

\o /dev/null
insert into auth.users (id) select pg_temp.u('b' || g) from generate_series(1, 9) g;
insert into public.profiles (id) select pg_temp.u('b' || g) from generate_series(1, 9) g;
\o

\echo '--- 1. Pedido de troca durante o teste (b1)'
select pg_temp.expect(pg_temp.card_trial('b1') = 'trial_started', 'Teste grátis de cartão confirmado (1ª cobrança em 3 dias)');
select pg_temp.expect(public.teacher_has_pro_access(pg_temp.u('b1')), 'Teste: Pro');
select pg_temp.expect(pg_temp.switch_checkout('b1', 'bill_b1_pix') = 'created', 'Troca: checkout Pix criado e registrado');
select pg_temp.expect((select method = 'PIX' and not with_trial and status = 'pending' and switch_from is not null
  from public.billing_subscriptions where provider_checkout_id = 'bill_b1_pix'), 'Checkout da troca: Pix, SEM teste grátis, pendente, ligado ao cartão');
select pg_temp.expect((pg_temp.sw_row('bill_b1_pix')).status = 'requested'
  and (pg_temp.sw_row('bill_b1_pix')).first_charge_at > now() + interval '2 days', 'Pedido registrado com a data real da 1ª cobrança do cartão');
select pg_temp.expect((select v->>'action' = 'reuse' and v->>'checkout_id' = 'bill_b1_pix' from (select pg_temp.sw('b1') v) x),
  'Novo clique / outra aba: reaproveita o mesmo checkout Pix (nenhum segundo)');
select pg_temp.expect(public.billing_claim_checkout(pg_temp.u('b1'), false, 'CARD', false) ->> 'action' = 'already_subscribed',
  'Checkout normal continua recusado durante o teste');
select pg_temp.expect(pg_temp.status('bill_b1_card') = 'trialing' and public.teacher_has_pro_access(pg_temp.u('b1')),
  'Pedido não cancela o cartão: teste e acesso preservados');

\echo '--- 2. Pix pendente, não autorizado ou expirado (b1)'
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_b1_pix_fail', 'subscription.payment_failed', 'bill_b1_pix', null,
  '{"method":"PIX"}'::jsonb)) = 'ignored_pending', 'Autorização recusada/expirada antes de existir assinatura: nada muda');
select pg_temp.expect(pg_temp.status('bill_b1_pix') = 'pending' and pg_temp.status('bill_b1_card') = 'trialing'
  and (select superseded_by is null from public.billing_subscriptions where provider_checkout_id = 'bill_b1_card')
  and public.teacher_has_pro_access(pg_temp.u('b1')), 'Cartão segue no teste; cobrança do cartão segue agendada');
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_b1_pix_zero', 'subscription.completed', 'bill_b1_pix', 'subs_b1_pix',
  '{"method":"PIX","payment_amount_cents":0}'::jsonb)) = 'ignored_zero_payment', 'Pagamento de R$ 0 nunca confirma a troca');

\echo '--- 3. Autorização confirmada pela AbacatePay (b1)'
select pg_temp.expect(pg_temp.pix_paid('ev_b1_pix_ok', 'bill_b1_pix', 'subs_b1_pix') = 'switch_confirmed',
  'subscription.completed do Pix (1ª cobrança paga): troca confirmada');
select pg_temp.expect(pg_temp.status('bill_b1_pix') = 'active'
  and (select activated_at is not null and current_period_end > now() from public.billing_subscriptions where provider_checkout_id = 'bill_b1_pix'),
  'Pix vira a assinatura legítima (ativa, ciclo pago)');
select pg_temp.expect(pg_temp.status('bill_b1_card') = 'trialing'
  and (select superseded_by = (select id from public.billing_subscriptions where provider_checkout_id = 'bill_b1_pix')
         from public.billing_subscriptions where provider_checkout_id = 'bill_b1_card'),
  'Cartão marcado como substituído; status só muda com a confirmação do cancelamento');
select pg_temp.expect(public.teacher_has_pro_access(pg_temp.u('b1')), 'Acesso mantido durante a transição');
select pg_temp.expect((select count(*) from public.billing_duplicate_subscriptions where teacher_id = pg_temp.u('b1')) = 0,
  'Troca confirmada não é tratada como duplicata');
select pg_temp.expect((select switch_id is not null and provider_subscription_id = 'subs_b1_card'
  from public.billing_switch_cancel_target('subs_b1_pix', false)), 'Alvo do cancelamento: o CARTÃO (nunca o Pix)');
select pg_temp.expect(not exists (select 1 from public.billing_switch_cancel_target('subs_b1_pix', true)),
  'Alvo nunca cruza ambientes');
select pg_temp.expect(pg_temp.pix_paid('ev_b1_pix_ok', 'bill_b1_pix', 'subs_b1_pix') = 'duplicate',
  'Webhook reenviado (mesmo id): idempotente');
\o /dev/null
select public.billing_switch_record_cancel((pg_temp.sw_row('bill_b1_pix')).id, true);
\o
select pg_temp.expect((pg_temp.sw_row('bill_b1_pix')).cancel_status = 'cancelled'
  and not exists (select 1 from public.billing_switch_cancel_target('subs_b1_pix', false)), 'Cancelamento do cartão registrado; nada mais a cancelar');
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_b1_card_cancel', 'subscription.cancelled', 'bill_b1_card', 'subs_b1_card',
  jsonb_build_object('cancel_policy', 'NOW', 'canceled_at', now()))) = 'cancelled', 'Webhook confirma o cancelamento do cartão');
select pg_temp.expect(pg_temp.status('bill_b1_card') = 'cancelled' and pg_temp.status('bill_b1_pix') = 'active'
  and public.teacher_has_pro_access(pg_temp.u('b1')), 'Cartão cancelado (nada cobrado), Pix ativo, Pro mantido');
select pg_temp.expect((pg_temp.sw_row('bill_b1_pix')).cancel_confirmed_at is not null
  and not (pg_temp.sw_row('bill_b1_pix')).admin_action_required, 'Troca concluída sem ação administrativa');
select pg_temp.expect(pg_temp.sw('b1') ->> 'reason' = 'no_card_trial', 'Depois da troca: nenhum novo pedido');
select pg_temp.expect(not public.billing_trial_eligible(pg_temp.u('b1'), false), 'Conta que já usou o teste: sem segundo teste');

\echo '--- 4. Renovação e falha do Pix Automático depois da troca (b1)'
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_b1_pix_renew', 'subscription.renewed', 'bill_b1_pix', 'subs_b1_pix',
  jsonb_build_object('method', 'PIX', 'amount_cents', 7880, 'payment_amount_cents', 7880, 'period_start', now() + interval '1 month',
    'period_end', now() + interval '2 months'), false, now() + interval '1 second')) = 'renewed', 'Renovação mensal confirmada');
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_b1_pix_failed', 'subscription.payment_failed', 'bill_b1_pix', 'subs_b1_pix',
  '{"method":"PIX"}'::jsonb, false, now() + interval '2 seconds')) = 'grace_started', 'Débito recusado pelo banco: carência de 5 dias');
select pg_temp.expect(public.teacher_has_pro_access(pg_temp.u('b1')), 'Carência mantém o acesso');
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_b1_pix_revoked', 'subscription.cancelled', 'bill_b1_pix', 'subs_b1_pix',
  jsonb_build_object('cancel_policy', 'NOW', 'canceled_at', now(),
    'cancelled_due_to', 'pix_automatic_authorization_refused'), false, now() + interval '3 seconds')) = 'cancelled',
  'Autorização revogada no banco: cancelada');
select pg_temp.expect(not public.teacher_has_pro_access(pg_temp.u('b1')), 'Cancelamento sem pedido do professor: acesso termina');

\echo '--- 5. Pedido perto da 1ª cobrança (b2)'
select pg_temp.expect(pg_temp.card_trial('b2', interval '10 hours') = 'trial_started', 'Teste terminando em 10 h');
select pg_temp.expect((select v->>'action' = 'not_eligible' and v->>'reason' = 'too_late' and (v->>'first_charge_at') is not null
  from (select pg_temp.sw('b2') v) x), 'Menos de 24 h da cobrança: troca recusada (sem promessa de suspender a cobrança)');
select pg_temp.expect(not exists (select 1 from public.billing_checkout_leases where teacher_id = pg_temp.u('b2')),
  'Nenhuma reserva/checkout criado');

\echo '--- 6. Cartão cobrado antes da autorização Pix (b3)'
select pg_temp.expect(pg_temp.card_trial('b3') = 'trial_started' and pg_temp.switch_checkout('b3', 'bill_b3_pix') = 'created',
  'Pedido de troca aberto');
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_b3_card_paid', 'subscription.renewed', 'bill_b3_card', 'subs_b3_card',
  jsonb_build_object('method', 'CARD', 'amount_cents', 8900, 'payment_amount_cents', 8900,
    'period_start', now(), 'period_end', now() + interval '1 month'))) = 'activated', 'Fim do teste: cartão cobrado');
select pg_temp.expect(pg_temp.pix_paid('ev_b3_pix_ok', 'bill_b3_pix', 'subs_b3_pix') = 'duplicate_subscription',
  'Pix autorizado depois: duplicata (nunca duas assinaturas ativas)');
select pg_temp.expect(pg_temp.status('bill_b3_card') = 'active'
  and (select superseded_by is null from public.billing_subscriptions where provider_checkout_id = 'bill_b3_card'),
  'Cartão pago continua o legítimo e intocado');
select pg_temp.expect((pg_temp.sw_row('bill_b3_pix')).status = 'rejected'
  and (select refund_status = 'required' and admin_action_required from public.billing_duplicate_subscriptions
        where provider_checkout_id = 'bill_b3_pix'), 'Pedido rejeitado; cobrança Pix marcada para reembolso manual');

\echo '--- 7. Falha ao cancelar o cartão e cobrança mesmo assim (b4)'
select pg_temp.expect(pg_temp.card_trial('b4') = 'trial_started' and pg_temp.switch_checkout('b4', 'bill_b4_pix') = 'created'
  and pg_temp.pix_paid('ev_b4_pix_ok', 'bill_b4_pix', 'subs_b4_pix') = 'switch_confirmed', 'Troca confirmada');
\o /dev/null
select public.billing_switch_record_cancel((pg_temp.sw_row('bill_b4_pix')).id, false, 'network');
select public.billing_switch_record_cancel((pg_temp.sw_row('bill_b4_pix')).id, false, 'http_500');
\o
select pg_temp.expect((pg_temp.sw_row('bill_b4_pix')).cancel_status = 'failed' and not (pg_temp.sw_row('bill_b4_pix')).admin_action_required
  and exists (select 1 from public.billing_switch_cancel_target('subs_b4_card', false)), 'Falha: fica na fila para nova tentativa (reenvio do webhook)');
\o /dev/null
select public.billing_switch_record_cancel((pg_temp.sw_row('bill_b4_pix')).id, false, 'http_500');
\o
select pg_temp.expect((pg_temp.sw_row('bill_b4_pix')).admin_action_required and (pg_temp.sw_row('bill_b4_pix')).cancel_attempts = 3,
  '3 falhas: ação administrativa');
select pg_temp.expect(pg_temp.apply(pg_temp.ev('ev_b4_card_paid', 'subscription.renewed', 'bill_b4_card', 'subs_b4_card',
  jsonb_build_object('method', 'CARD', 'amount_cents', 8900, 'payment_amount_cents', 8900,
    'period_start', now(), 'period_end', now() + interval '1 month'))) = 'superseded_charged', 'Cartão substituído cobrado: registrado à parte');
select pg_temp.expect(pg_temp.status('bill_b4_card') = 'trialing' and pg_temp.status('bill_b4_pix') = 'active',
  'Nunca vira uma segunda assinatura ativa');
select pg_temp.expect((pg_temp.sw_row('bill_b4_pix')).card_charged_after_switch and (pg_temp.sw_row('bill_b4_pix')).refund_status = 'required'
  and (pg_temp.sw_row('bill_b4_pix')).cancel_status = 'pending', 'Reembolso manual exigido e cancelamento de volta à fila');

\echo '--- 8. Sem teste de cartão (b5)'
select pg_temp.expect(pg_temp.sw('b5') ->> 'reason' = 'no_card_trial', 'Sem assinatura: nenhuma troca');
insert into public.billing_subscriptions (teacher_id, dev_mode, provider_checkout_id, method, amount_cents, with_trial)
values (pg_temp.u('b5'), false, 'bill_b5_pix', 'PIX', 7880, false);
select pg_temp.expect(pg_temp.pix_paid('ev_b5_ok', 'bill_b5_pix', 'subs_b5_pix') = 'activated'
  and pg_temp.sw('b5') ->> 'reason' = 'no_card_trial', 'Assinante Pix já ativo: nenhuma troca');

\echo '--- 9. Duas autorizações Pix ao mesmo tempo (b6)'
select pg_temp.expect(pg_temp.card_trial('b6') = 'trial_started', 'Teste de cartão');
select pg_temp.expect(pg_temp.sw('b6') ->> 'action' = 'create' and pg_temp.sw('b6') ->> 'action' = 'busy',
  'Dois pedidos simultâneos: um cria, o outro aguarda');
delete from public.billing_checkout_leases where teacher_id = pg_temp.u('b6');
select pg_temp.expect(pg_temp.switch_checkout('b6', 'bill_b6_pix1') = 'created', '1º checkout Pix');
update public.billing_subscriptions set created_at = now() - interval '31 minutes' where provider_checkout_id = 'bill_b6_pix1';
select pg_temp.expect(pg_temp.switch_checkout('b6', 'bill_b6_pix2') = 'created', '2º checkout Pix (o 1º passou de 30 min)');
select pg_temp.expect(pg_temp.pix_paid('ev_b6_1', 'bill_b6_pix1', 'subs_b6_pix1') = 'switch_confirmed', '1ª autorização: troca confirmada');
select pg_temp.expect(pg_temp.pix_paid('ev_b6_2', 'bill_b6_pix2', 'subs_b6_pix2') = 'duplicate_subscription',
  '2ª autorização: duplicata (cancelada e com reembolso manual)');
select pg_temp.expect((select count(*) from public.billing_subscriptions where teacher_id = pg_temp.u('b6') and status = 'active') = 1,
  'Uma única assinatura ativa');

\echo '--- 10. Cancelamento pedido e teste expirado (b7, b8)'
select pg_temp.expect(pg_temp.card_trial('b7') = 'trial_started', 'Teste de cartão');
update public.billing_subscriptions set cancel_requested_at = now() where provider_checkout_id = 'bill_b7_card';
select pg_temp.expect(pg_temp.sw('b7') ->> 'reason' = 'no_card_trial', 'Cancelamento já pedido: nenhuma troca');
select pg_temp.expect(pg_temp.card_trial('b8') = 'trial_started' and pg_temp.switch_checkout('b8', 'bill_b8_pix') = 'created', 'Pedido aberto');
update public.billing_subscriptions set trial_ends_at = now() - interval '1 minute' where provider_checkout_id = 'bill_b8_card';
select pg_temp.expect(pg_temp.pix_paid('ev_b8_ok', 'bill_b8_pix', 'subs_b8_pix') = 'duplicate_subscription'
  and (pg_temp.sw_row('bill_b8_pix')).status = 'rejected', 'Autorização depois do fim do teste: não confirma (cobrança do cartão pode ter ocorrido)');

\echo '--- 11. Sandbox isolado e permissões (b9)'
select pg_temp.expect(pg_temp.card_trial('b9', interval '3 days', true) = 'trial_started', 'Teste de cartão em Modo Teste');
select pg_temp.expect(pg_temp.sw('b9', false) ->> 'reason' = 'no_card_trial' and pg_temp.sw('b9', true) ->> 'action' = 'create',
  'Pedido só no mesmo ambiente');
select pg_temp.expect(not has_function_privilege('authenticated', 'public.billing_claim_method_switch(uuid, boolean, integer)', 'execute')
  and not has_function_privilege('anon', 'public.billing_register_switch_checkout(uuid, uuid, uuid, text, text, integer, boolean, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.billing_switch_cancel_target(text, boolean)', 'execute')
  and not has_table_privilege('authenticated', 'public.billing_method_switches', 'select'), 'Nada exposto a professor/anon');

\echo '--- 12. Preferência de pagamento (só preferência, nunca cobrança)'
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
\o /dev/null
insert into auth.users (id) values (pg_temp.u('d1')), (pg_temp.u('d2'));
insert into public.profiles (id) values (pg_temp.u('d1')), (pg_temp.u('d2'));
select pg_temp.card_trial('d1');
\o
create temp table d1_before as select id, status, superseded_by, cancel_requested_at from public.billing_subscriptions where teacher_id = pg_temp.u('d1');
grant select on d1_before to authenticated;
update public.billing_settings set enforce_write_block = true;
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('d1'),
  $$insert into public.teacher_payment_preferences (teacher_id, preferred_method) values ('00000000-0000-0000-0000-0000000000d1', 'CARD')$$) = 'ok',
  'Professor em teste grava a preferência "cartão" (bloqueio de gravações ligado)');
create temp table d1_switch as select pg_temp.run_as('authenticated', pg_temp.u('d1'),
  $$insert into public.teacher_payment_preferences (teacher_id, preferred_method) values ('00000000-0000-0000-0000-0000000000d1', 'PIX')
    on conflict (teacher_id) do update set preferred_method = excluded.preferred_method$$) r;
select pg_temp.expect((select r from d1_switch) = 'ok'
  and (select preferred_method from public.teacher_payment_preferences where teacher_id = pg_temp.u('d1')) = 'PIX',
  'Alterar a preferência para Pix');
create temp table d1_dup as select pg_temp.run_as('authenticated', pg_temp.u('d1'),
  $$insert into public.teacher_payment_preferences (teacher_id, preferred_method) values ('00000000-0000-0000-0000-0000000000d1', 'PIX')
    on conflict (teacher_id) do update set preferred_method = excluded.preferred_method$$) r;
select pg_temp.expect((select r from d1_dup) = 'ok'
  and (select count(*) from public.teacher_payment_preferences where teacher_id = pg_temp.u('d1')) = 1,
  'Requisições duplicadas: uma única preferência por professor');
select pg_temp.expect(
  (select count(*) from public.billing_subscriptions where teacher_id = pg_temp.u('d1')) = 1
  and not exists (select 1 from public.billing_method_switches where teacher_id = pg_temp.u('d1'))
  and not exists (select 1 from public.billing_checkout_leases where teacher_id = pg_temp.u('d1'))
  and (select row(status, superseded_by, cancel_requested_at)::text from public.billing_subscriptions where teacher_id = pg_temp.u('d1'))
      = (select row(status, superseded_by, cancel_requested_at)::text from d1_before),
  'Preferência Pix não cria checkout, não cancela o cartão e não muda a assinatura');
select pg_temp.expect(public.teacher_has_pro_access(pg_temp.u('d1')) and pg_temp.status('bill_d1_card') = 'trialing',
  'Cartão segue vigente (cobrança agendada) e o teste continua');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('d1'),
  $$insert into public.teacher_payment_preferences (teacher_id, preferred_method) values ('00000000-0000-0000-0000-0000000000d2', 'PIX')$$) like '42501:%',
  'Nunca grava a preferência de outro professor');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('d1'),
  $$insert into public.teacher_payment_preferences (teacher_id, preferred_method) values ('00000000-0000-0000-0000-0000000000d1', 'BOLETO')
    on conflict (teacher_id) do update set preferred_method = excluded.preferred_method$$) like '23514:%',
  'Só cartão ou Pix');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('d1'),
  $$delete from public.teacher_payment_preferences$$) like '42501:%', 'Sem exclusão pelo cliente');
select pg_temp.expect(pg_temp.run_as('anon', null, $$select * from public.teacher_payment_preferences$$) like '42501:%',
  'anon não lê preferências');
insert into public.teacher_payment_preferences (teacher_id, preferred_method) values (pg_temp.u('d2'), 'CARD');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('d1'),
  $q$do $b$ begin if (select count(*) from public.teacher_payment_preferences) <> 1 then raise exception 'leak'; end if; end $b$$q$) = 'ok',
  'Cada professor lê só a própria preferência');
update public.billing_settings set enforce_write_block = false;
