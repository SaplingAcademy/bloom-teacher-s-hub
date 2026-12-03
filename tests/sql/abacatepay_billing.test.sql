-- ============================================================================
-- TESTES LOCAIS — Cobrança AbacatePay, Etapa 2 (20261203120000)
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Ordem: abacatepay_billing.setup.sql (ver cabeçalho) → migration 20261203120000 → este arquivo.
-- Os eventos usam os ids e campos dos exemplos oficiais (docs.abacatepay.com, Eventos de
-- assinatura), já no formato que o servidor do Bloom monta para billing_apply_event.
-- Cada linha deve começar com OK.
-- ============================================================================
\set QUIET on
\pset tuples_only on
create or replace function pg_temp.expect_fail(p_sql text, p_label text, p_marker text default null) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'FAIL  ' || p_label || ' (executou sem erro)';
exception when others then
  if p_marker is not null and position(p_marker in sqlerrm) = 0 then
    return 'FAIL  ' || p_label || ' (erro inesperado) [' || sqlstate || '] ' || sqlerrm;
  end if;
  return 'OK    ' || p_label || '  [' || sqlstate || '] ' || left(sqlerrm, 70);
end $$;
create or replace function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
-- evento no formato do servidor
create or replace function pg_temp.ev(p_id text, p_type text, p_at text, p_checkout text, p_subs text,
  p_extra jsonb default '{}'::jsonb, p_dev boolean default false) returns jsonb language sql as $$
  select jsonb_build_object('event_id', p_id, 'event_type', p_type, 'dev_mode', p_dev, 'occurred_at', p_at,
    'checkout_id', p_checkout, 'subscription_id', p_subs, 'payload', jsonb_build_object('id', p_id, 'event', p_type)) || p_extra $$;
grant execute on all functions in schema pg_temp to authenticated, anon, service_role;

\echo '--- Dados existentes preservados'
select pg_temp.expect((select access_source = 'manual' and plan = 'pro' from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-00000000000b'),
  'Pro concedido manualmente vira access_source = manual, plano igual');
select pg_temp.expect((select bool_and(plan = 'free' and access_source is null) from public.teacher_subscriptions
  where teacher_id in ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000c')), 'Contas free continuam free, sem origem');

\echo '--- Professor não escreve nem executa funções do servidor'
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.expect_fail($q$insert into public.billing_subscriptions (teacher_id, dev_mode, provider_checkout_id, method, amount_cents, status, provider_subscription_id)
  values ('00000000-0000-0000-0000-00000000000a', false, 'bill_fake', 'PIX', 7880, 'active', 'subs_fake')$q$, 'Professor não cria a própria assinatura', 'permission denied');
select pg_temp.expect_fail($q$select public.billing_apply_event('{}'::jsonb)$q$, 'Professor não aplica eventos', 'permission denied');
select pg_temp.expect_fail($q$select public.billing_register_checkout('00000000-0000-0000-0000-00000000000a', 'bill_x', null, 'PIX', 7880, false)$q$, 'Professor não registra checkout', 'permission denied');
select pg_temp.expect_fail($q$select * from public.billing_teacher_access('00000000-0000-0000-0000-00000000000b')$q$, 'Professor não consulta o acesso de outro', 'permission denied');
select pg_temp.expect_fail($q$select count(*) from public.billing_events$q$, 'Professor não lê eventos', 'permission denied');
reset role;
set role anon;
select pg_temp.expect_fail($q$select * from public.my_billing_access()$q$, 'Anônimo não consulta acesso', 'permission denied');
reset role;

set role service_role;
\echo '--- Registro do checkout (servidor)'
select pg_temp.expect(public.billing_register_checkout('00000000-0000-0000-0000-00000000000a', 'bill_Pq1wE3rT5yU7iO9pA1sD3fG5', 'cust_aB3dE5fG7hJ9kL1mN3pQ5rS7', 'pix', 7880, false) is not null, 'Checkout Pix registrado para A');
select pg_temp.expect((select count(*) = 1 and bool_and(status = 'pending') from public.billing_subscriptions where provider_checkout_id = 'bill_Pq1wE3rT5yU7iO9pA1sD3fG5')
  and public.billing_register_checkout('00000000-0000-0000-0000-00000000000a', 'bill_Pq1wE3rT5yU7iO9pA1sD3fG5', null, 'PIX', 7880, false)
      = (select id from public.billing_subscriptions where provider_checkout_id = 'bill_Pq1wE3rT5yU7iO9pA1sD3fG5'), 'Registrar o mesmo checkout de novo é idempotente');
select pg_temp.expect_fail($q$select public.billing_register_checkout('00000000-0000-0000-0000-00000000000c', 'bill_Pq1wE3rT5yU7iO9pA1sD3fG5', null, 'PIX', 7880, false)$q$, 'Checkout de A não pode ser de C', 'BILLING_CHECKOUT_OWNED_BY_OTHER_TEACHER');
select pg_temp.expect_fail($q$select public.billing_register_checkout('00000000-0000-0000-0000-0000000000ff', 'bill_zz', null, 'PIX', 7880, false)$q$, 'Professor inexistente é recusado', 'BILLING_TEACHER_NOT_FOUND');
select pg_temp.expect_fail($q$select public.billing_apply_event('{"event_type":"subscription.renewed","dev_mode":false}'::jsonb)$q$, 'Evento sem id é recusado', 'BILLING_EVENT_INVALID');

\echo '--- Eventos sem dono e antes da assinatura existir'
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_unknown1', 'subscription.completed', '2026-10-01T12:00:00Z', 'bill_Nao_registrado', 'subs_Outro'))->>'outcome' = 'unknown_checkout',
  'Checkout não registrado pelo Bloom: nada é ativado');
select pg_temp.expect((select outcome = 'unknown_checkout' and teacher_id is null from public.billing_events where event_id = 'log_unknown1'), 'Evento sem dono fica registrado para auditoria');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_pend1', 'subscription.payment_failed', '2026-10-01T11:00:00Z', 'bill_Pq1wE3rT5yU7iO9pA1sD3fG5', null))->>'outcome' = 'ignored_pending',
  'Falha antes de existir assinatura não muda o checkout pendente');

\echo '--- Pix: contratação (subscription.completed oficial)'
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_Ws2eD4rF6tG8yH0uJ2iK4oL6', 'subscription.completed', '2026-10-01T12:05:10.210Z',
  'bill_Pq1wE3rT5yU7iO9pA1sD3fG5', 'subs_Lk9jH7gF5dS3aZ1xC9vB7nM5',
  '{"method":"PIX","amount_cents":7880,"period_start":"2026-10-01T12:05:10Z","period_end":"2026-11-01T12:05:10Z","next_charge_at":"2026-11-01T12:05:10Z"}'))->>'outcome' = 'activated',
  'Contratação ativa a assinatura');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_Ws2eD4rF6tG8yH0uJ2iK4oL6', 'subscription.completed', '2026-10-01T12:05:10.210Z',
  'bill_Pq1wE3rT5yU7iO9pA1sD3fG5', 'subs_Lk9jH7gF5dS3aZ1xC9vB7nM5'))->>'outcome' = 'duplicate', 'Retentativa com o mesmo id é descartada');
select pg_temp.expect((select count(*) = 1 from public.billing_events where event_id = 'log_Ws2eD4rF6tG8yH0uJ2iK4oL6'), 'O evento é guardado uma única vez');
select pg_temp.expect((select source = 'paid' and effective_status = 'active' and has_access from public.billing_teacher_access('00000000-0000-0000-0000-00000000000a', '2026-10-15')),
  'A tem acesso pago ativo durante o período');
select pg_temp.expect((select effective_status = 'grace' and has_access from public.billing_teacher_access('00000000-0000-0000-0000-00000000000a', '2026-11-03')),
  'Sem renovação: carência a partir do vencimento, com acesso');
select pg_temp.expect((select effective_status = 'suspended' and not has_access from public.billing_teacher_access('00000000-0000-0000-0000-00000000000a', '2026-11-07')),
  'Sem renovação: suspensa 5 dias após o vencimento');
select pg_temp.expect((select plan = 'free' from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-00000000000a'), 'O plano atual não é alterado pela cobrança nesta etapa');

\echo '--- Renovação e eventos fora de ordem'
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_Aq2sW4eD6rF8tG0yH2uJ4iK6', 'subscription.renewed', '2026-11-01T09:00:12.441Z',
  'bill_Pq1wE3rT5yU7iO9pA1sD3fG5', 'subs_Lk9jH7gF5dS3aZ1xC9vB7nM5',
  '{"period_start":"2026-11-01T12:05:10Z","period_end":"2026-12-01T12:05:10Z","next_charge_at":"2026-12-01T12:05:10Z"}'))->>'outcome' = 'renewed', 'Renovação estende o período');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_reenvio_antigo', 'subscription.completed', '2026-10-01T12:05:10.210Z',
  'bill_Pq1wE3rT5yU7iO9pA1sD3fG5', 'subs_Lk9jH7gF5dS3aZ1xC9vB7nM5', '{"period_end":"2026-11-01T12:05:10Z"}'))->>'outcome' = 'ignored_stale',
  'Reenvio manual antigo (id novo) não volta o período');
select pg_temp.expect((select current_period_end = '2026-12-01T12:05:10Z' from public.billing_subscriptions where provider_subscription_id = 'subs_Lk9jH7gF5dS3aZ1xC9vB7nM5'), 'Período continua o mais recente');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_outra_assinatura', 'subscription.renewed', '2026-11-20T00:00:00Z',
  'bill_Pq1wE3rT5yU7iO9pA1sD3fG5', 'subs_Diferente'))->>'outcome' = 'subscription_mismatch', 'Assinatura diferente da registrada é recusada');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_devmode', 'subscription.renewed', '2026-11-20T00:00:00Z',
  'bill_Pq1wE3rT5yU7iO9pA1sD3fG5', 'subs_Lk9jH7gF5dS3aZ1xC9vB7nM5', '{}', true))->>'outcome' = 'environment_mismatch', 'Evento do Modo Teste não mexe em assinatura de produção');

\echo '--- Pix recusado: carência de 5 dias e regularização'
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_pix_falha_1', 'subscription.payment_failed', '2026-12-01T12:06:00Z',
  'bill_Pq1wE3rT5yU7iO9pA1sD3fG5', 'subs_Lk9jH7gF5dS3aZ1xC9vB7nM5'))->>'outcome' = 'grace_started', 'Débito recusado inicia a carência');
select pg_temp.expect((select status = 'grace' and grace_until = '2026-12-06T12:05:10Z' from public.billing_subscriptions where provider_subscription_id = 'subs_Lk9jH7gF5dS3aZ1xC9vB7nM5'),
  'Carência termina 5 dias após o vencimento não pago');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_pix_falha_2', 'subscription.payment_failed', '2026-12-03T12:06:00Z',
  'bill_Pq1wE3rT5yU7iO9pA1sD3fG5', 'subs_Lk9jH7gF5dS3aZ1xC9vB7nM5'))->>'outcome' = 'payment_failed_again', 'Nova recusa é registrada');
select pg_temp.expect((select grace_until = '2026-12-06T12:05:10Z' from public.billing_subscriptions where provider_subscription_id = 'subs_Lk9jH7gF5dS3aZ1xC9vB7nM5'), 'Nova recusa não estende a carência');
select pg_temp.expect((select effective_status = 'grace' and has_access and access_until = '2026-12-06T12:05:10Z' from public.billing_teacher_access('00000000-0000-0000-0000-00000000000a', '2026-12-05')),
  'Durante a carência o acesso continua');
select pg_temp.expect((select effective_status = 'suspended' and not has_access from public.billing_teacher_access('00000000-0000-0000-0000-00000000000a', '2026-12-06T12:05:10Z')),
  'Após a carência: suspensa, sem acesso às funções pagas');
select pg_temp.expect((select count(*) = 1 from public.billing_subscriptions where teacher_id = '00000000-0000-0000-0000-00000000000a'), 'Suspensão não exclui nem duplica registros');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_pix_regulariza', 'subscription.renewed', '2026-12-07T10:00:00Z',
  'bill_Pq1wE3rT5yU7iO9pA1sD3fG5', 'subs_Lk9jH7gF5dS3aZ1xC9vB7nM5',
  '{"period_start":"2026-12-01T12:05:10Z","period_end":"2027-01-01T12:05:10Z","next_charge_at":"2027-01-01T12:05:10Z"}'))->>'outcome' = 'renewed', 'Pagamento regulariza');
select pg_temp.expect((select status = 'active' and grace_until is null from public.billing_subscriptions where provider_subscription_id = 'subs_Lk9jH7gF5dS3aZ1xC9vB7nM5')
  and (select has_access from public.billing_teacher_access('00000000-0000-0000-0000-00000000000a', '2026-12-08')), 'Regularizada: ativa de novo, carência limpa');

\echo '--- Cancelamento no portal (NEXT_CYCLE oficial): acesso até o fim do período pago'
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_Vf5cD3xS1zA9qW7eR5tY3uI1', 'subscription.cancelled', '2026-12-12T16:45:21Z',
  'bill_Pq1wE3rT5yU7iO9pA1sD3fG5', 'subs_Lk9jH7gF5dS3aZ1xC9vB7nM5',
  '{"cancel_policy":"NEXT_CYCLE","cancelled_due_to":"Cancelada pelo cliente no portal: Preço muito alto","canceled_at":"2026-12-12T16:45:21Z","period_end":"2027-01-01T12:05:10Z"}'))->>'outcome' = 'cancelled',
  'Cancelamento registrado');
select pg_temp.expect((select effective_status = 'cancelled' and has_access and access_until = '2027-01-01T12:05:10Z' from public.billing_teacher_access('00000000-0000-0000-0000-00000000000a', '2026-12-20')),
  'Cancelada mantém o acesso até o fim do período já pago');
select pg_temp.expect((select not has_access from public.billing_teacher_access('00000000-0000-0000-0000-00000000000a', '2027-01-02')), 'Depois do período pago, sem acesso');
select pg_temp.expect((select plan = 'free' from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-00000000000a'), 'Cancelamento não troca o plano nem apaga dados');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_depois_cancel', 'subscription.renewed', '2026-12-30T00:00:00Z',
  'bill_Pq1wE3rT5yU7iO9pA1sD3fG5', 'subs_Lk9jH7gF5dS3aZ1xC9vB7nM5', '{"period_end":"2027-02-01T00:00:00Z"}'))->>'outcome' = 'ignored_cancelled', 'Cancelada não volta a ficar ativa');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_cancel_reenvio', 'subscription.cancelled', '2026-12-12T16:45:21Z',
  'bill_Pq1wE3rT5yU7iO9pA1sD3fG5', 'subs_Lk9jH7gF5dS3aZ1xC9vB7nM5'))->>'outcome' = 'already_cancelled', 'Cancelamento reenviado é idempotente');

\echo '--- Reativação = novo checkout'
select pg_temp.expect(public.billing_register_checkout('00000000-0000-0000-0000-00000000000a', 'bill_Nova_assinatura_A', null, 'CARD', 8900, false) is not null, 'Novo checkout no cartão');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_reativa', 'subscription.completed', '2027-01-05T10:00:00Z',
  'bill_Nova_assinatura_A', 'subs_Nova_assinatura_A', '{"method":"CARD","amount_cents":8900,"period_start":"2027-01-05T10:00:00Z","period_end":"2027-02-05T10:00:00Z"}'))->>'outcome' = 'activated', 'Nova assinatura ativa');
select pg_temp.expect((select has_access and effective_status = 'active' and access_until = '2027-02-10T10:00:00Z' from public.billing_teacher_access('00000000-0000-0000-0000-00000000000a', '2027-01-10')),
  'Acesso vem da assinatura nova; histórico da cancelada preservado');

\echo '--- Cartão: tentativas esgotadas (exemplos oficiais)'
select pg_temp.expect(public.billing_register_checkout('00000000-0000-0000-0000-00000000000c', 'bill_Nm8bV6cX4zL2kJ0hG8fD6sA4', 'cust_aB3dE5fG7hJ9kL1mN3pQ5rS7', 'CARD', 8900, false) is not null, 'Checkout no cartão registrado para C');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_taQArRTApemxwcbw5EJeF3hS', 'subscription.completed', '2026-10-01T12:00:04.512Z',
  'bill_Nm8bV6cX4zL2kJ0hG8fD6sA4', 'subs_tAFqDWBhcEYTjQh2K0ZYDHau', '{"period_start":"2026-10-01T12:00:04Z","period_end":"2026-11-01T12:00:04Z","next_charge_at":"2026-11-01T12:00:04Z"}'))->>'outcome' = 'activated', 'Cartão ativo');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_Fr3tG5yH7uJ9iK1oL3pZ5xC7', 'subscription.payment_failed', '2026-11-01T12:00:05.118Z',
  'bill_Nm8bV6cX4zL2kJ0hG8fD6sA4', 'subs_tAFqDWBhcEYTjQh2K0ZYDHau'))->>'outcome' = 'grace_started', 'Falha no cartão inicia carência');
select pg_temp.expect(public.billing_apply_event(pg_temp.ev('log_Cx7vB9nM1qW3eR5tY7uI9oP1', 'subscription.cancelled', '2026-11-03T12:00:07.415Z',
  'bill_Nm8bV6cX4zL2kJ0hG8fD6sA4', 'subs_tAFqDWBhcEYTjQh2K0ZYDHau', '{"cancel_policy":"NOW","cancelled_due_to":"max_payment_retries_exceeded","canceled_at":"2026-11-03T12:00:07.415Z"}'))->>'outcome' = 'cancelled',
  'Tentativas esgotadas cancelam');
select pg_temp.expect((select effective_status = 'cancelled' and not has_access from public.billing_teacher_access('00000000-0000-0000-0000-00000000000c', '2026-11-04')),
  'Período não pago: sem acesso (não volta para free, fica cancelada)');

\echo '--- Pro manual'
select pg_temp.expect((select source = 'manual' and has_access and access_until is null from public.billing_teacher_access('00000000-0000-0000-0000-00000000000b', '2030-01-01')),
  'Pro manual mantém o acesso, sem vencimento');
reset role;

\echo '--- O professor lê só o que é seu'
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.expect((select count(*) = 2 and bool_and(teacher_id = '00000000-0000-0000-0000-00000000000a') from public.billing_subscriptions), 'A vê só as próprias assinaturas');
select pg_temp.expect((select source = 'paid' from public.my_billing_access()), 'my_billing_access de A: pago');
select pg_temp.expect_fail($q$update public.billing_subscriptions set status = 'active', grace_until = null$q$, 'A não muda o próprio status', 'permission denied');
update public.teacher_subscriptions set access_source = 'manual', plan = 'pro';  -- RLS: nenhuma linha muda
reset role;
select pg_temp.expect((select plan = 'free' and access_source is null from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-00000000000a'),
  'A não se concede Pro manual (RLS existente bloqueia o UPDATE)');
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select pg_temp.expect((select count(*) = 1 from public.billing_subscriptions), 'C vê só a própria');
reset role;
