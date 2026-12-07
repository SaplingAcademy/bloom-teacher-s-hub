-- ============================================================================
-- TESTES LOCAIS — Pro no teste grátis e limite de alunos pelo Pro efetivo (20261212120000)
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Use tests/sql/trial_pro_access.run.sh (Postgres descartável).
-- ============================================================================
\set QUIET on
\pset tuples_only on
insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000000c2'), ('00000000-0000-0000-0000-0000000000c3'),
  ('00000000-0000-0000-0000-0000000000c4'), ('00000000-0000-0000-0000-0000000000c5'),
  ('00000000-0000-0000-0000-0000000000c6'), ('00000000-0000-0000-0000-0000000000c7'),
  ('00000000-0000-0000-0000-0000000000c8');

create function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
create function pg_temp.ev(p_id text, p_type text, p_checkout text, p_subs text, p_extra jsonb default '{}',
  p_dev boolean default false, p_at timestamptz default now()) returns jsonb language sql as $$
  select jsonb_build_object('event_id', p_id, 'event_type', p_type, 'dev_mode', p_dev, 'occurred_at', p_at,
    'checkout_id', p_checkout, 'subscription_id', p_subs, 'payload', '{}'::jsonb) || p_extra $$;
create function pg_temp.pro(p uuid) returns boolean language sql as $$ select public.teacher_has_pro_access(p) $$;
create function pg_temp.gate(p uuid) returns text language sql as $$ select gate from public.billing_access_gate(p) $$;
create function pg_temp.add_student(p uuid, p_name text, p_status text default 'Active') returns text language plpgsql as $$
begin
  insert into public.students (teacher_id, name, status) values (p, p_name, p_status);
  return 'ok';
exception when others then return sqlerrm;
end $$;
create function pg_temp.set_status(p_id bigint, p_status text) returns text language plpgsql as $$
begin
  update public.students set status = p_status where id = p_id;
  return 'ok';
exception when others then return sqlerrm;
end $$;
create function pg_temp.active(p uuid) returns integer language sql as $$
  select count(*)::integer from public.students where teacher_id = p and lower(status) in ('active', 'trial') $$;
create function pg_temp.total(p uuid) returns integer language sql as $$
  select count(*)::integer from public.students where teacher_id = p $$;
create function pg_temp.trial(p uuid, p_checkout text, p_subs text, p_dev boolean default false) returns void language plpgsql as $$
begin
  perform public.billing_register_checkout(p, p_checkout, null, 'CARD', 8900, p_dev, true);
  perform public.billing_apply_event(pg_temp.ev('ev_' || p_checkout || '_trial', 'subscription.trial_started', p_checkout, p_subs,
    jsonb_build_object('method', 'CARD', 'trial_ends_at', now() + interval '4 days', 'payment_amount_cents', 0), p_dev));
end $$;

-- contas novas (exigência ligada só para criar as linhas); c7 é antiga
update public.billing_settings set require_subscription_for_new_accounts = true;
insert into public.profiles (id) values
  ('00000000-0000-0000-0000-0000000000c2'), ('00000000-0000-0000-0000-0000000000c3'),
  ('00000000-0000-0000-0000-0000000000c4'), ('00000000-0000-0000-0000-0000000000c5'),
  ('00000000-0000-0000-0000-0000000000c6');
update public.billing_settings set require_subscription_for_new_accounts = false;
insert into public.profiles (id) values ('00000000-0000-0000-0000-0000000000c7'), ('00000000-0000-0000-0000-0000000000c8');
update public.teacher_subscriptions set plan = 'pro' where teacher_id = '00000000-0000-0000-0000-0000000000c8';

\echo '--- Backfill: teste em andamento antes da migration recebe o Pro'
select pg_temp.expect((select plan = 'pro' and access_source = 'paid' and upgrade_acknowledged_at is not null
  from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-0000000000b0'), 'Teste já em andamento recebeu o Pro (sem comemoração de compra)');
select pg_temp.expect(pg_temp.pro('00000000-0000-0000-0000-0000000000b0') and pg_temp.gate('00000000-0000-0000-0000-0000000000b0') = 'trial',
  'Pro efetivo e portão trial após o backfill');

\echo '--- 1. Teste iniciado (webhook verificado) libera o Pro completo'
select pg_temp.expect(not pg_temp.pro('00000000-0000-0000-0000-0000000000c2') and pg_temp.gate('00000000-0000-0000-0000-0000000000c2') = 'subscription_required',
  'Conta nova sem assinatura: sem Pro e sem acesso');
select public.billing_register_checkout('00000000-0000-0000-0000-0000000000c2', 'bill_c2', null, 'CARD', 8900, false, true);
select pg_temp.expect(not pg_temp.pro('00000000-0000-0000-0000-0000000000c2'), 'Checkout registrado (retorno do checkout) não concede nada');
select public.billing_apply_event(pg_temp.ev('ev_c2_trial', 'subscription.trial_started', 'bill_c2', 'subs_c2',
  jsonb_build_object('method', 'CARD', 'trial_ends_at', now() + interval '4 days', 'payment_amount_cents', 0)));
select pg_temp.expect((select plan = 'pro' and access_source = 'paid' from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-0000000000c2'),
  'trial_started: plano Pro (origem paga)');
select pg_temp.expect(pg_temp.pro('00000000-0000-0000-0000-0000000000c2'), 'trial_started: Pro efetivo');
select pg_temp.expect(public.can_access_academy('00000000-0000-0000-0000-0000000000c2'), 'trial_started: Academy liberada');
select pg_temp.expect((select has_access and source = 'paid' and effective_status = 'trialing' and access_until > now() + interval '3 days'
  from public.billing_teacher_access('00000000-0000-0000-0000-0000000000c2')), 'billing_teacher_access: acesso até o fim do teste');
select pg_temp.expect((select gate = 'trial' and trial_ends_at > now() from public.billing_access_gate('00000000-0000-0000-0000-0000000000c2')),
  'Portão continua trial (banner com os dias)');
select pg_temp.expect((select upgrade_acknowledged_at is not null from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-0000000000c2'),
  'Sem pop-up de compra no teste (boas-vindas do teste no app)');
select pg_temp.expect(pg_temp.add_student('00000000-0000-0000-0000-0000000000c2', 'A' || g) = 'ok', 'Teste: aluno ativo ' || g || ' aceito')
  from generate_series(1, 7) g;
insert into public.students (teacher_id, name, status) values ('00000000-0000-0000-0000-0000000000c2', 'Inativo', 'Inactive');
select pg_temp.expect(pg_temp.active('00000000-0000-0000-0000-0000000000c2') = 7, 'Teste: 7 alunos ativos (acima do limite gratuito)');

\echo '--- 2. Teste encerrado sem pagamento remove o Pro (dados intactos)'
update public.billing_subscriptions set trial_ends_at = now() - interval '1 minute' where provider_checkout_id = 'bill_c2';
select pg_temp.expect(not pg_temp.pro('00000000-0000-0000-0000-0000000000c2'), 'Teste vencido: sem Pro efetivo');
select pg_temp.expect(not public.can_access_academy('00000000-0000-0000-0000-0000000000c2'), 'Teste vencido: Academy bloqueada');
select pg_temp.expect(pg_temp.gate('00000000-0000-0000-0000-0000000000c2') = 'subscription_required', 'Teste vencido (conta nova): assinatura exigida');
select pg_temp.expect(pg_temp.total('00000000-0000-0000-0000-0000000000c2') = 8 and pg_temp.active('00000000-0000-0000-0000-0000000000c2') = 7,
  'Teste vencido: os 8 alunos continuam, 7 ativos (nada apagado ou arquivado)');
select pg_temp.expect(pg_temp.add_student('00000000-0000-0000-0000-0000000000c2', 'Novo') like 'FREE_PLAN_ACTIVE_STUDENT_LIMIT%',
  'Teste vencido: novo aluno ativo bloqueado pelo limite gratuito');
select pg_temp.expect(pg_temp.set_status((select id from public.students where teacher_id = '00000000-0000-0000-0000-0000000000c2' and name = 'Inativo'), 'Active')
  like 'FREE_PLAN_ACTIVE_STUDENT_LIMIT%', 'Teste vencido: reativar aluno bloqueado');
select pg_temp.expect(pg_temp.add_student('00000000-0000-0000-0000-0000000000c2', 'Lead', 'Inactive') = 'ok', 'Teste vencido: aluno inativo pode ser cadastrado');
update public.students set name = 'A1 editado' where teacher_id = '00000000-0000-0000-0000-0000000000c2' and name = 'A1';
select pg_temp.expect(exists (select 1 from public.students where name = 'A1 editado'), 'Teste vencido: alunos existentes continuam editáveis');

\echo '--- 3. Pagamento confirmado depois restaura o Pro'
select public.billing_apply_event(pg_temp.ev('ev_c2_paid', 'subscription.renewed', 'bill_c2', 'subs_c2',
  jsonb_build_object('method', 'CARD', 'amount_cents', 8900, 'payment_amount_cents', 8900,
    'period_start', now(), 'period_end', now() + interval '30 days'), false, now() + interval '1 second'));
select pg_temp.expect((select status = 'active' from public.billing_subscriptions where provider_checkout_id = 'bill_c2'), 'renewed: assinatura ativa');
select pg_temp.expect(pg_temp.pro('00000000-0000-0000-0000-0000000000c2') and pg_temp.gate('00000000-0000-0000-0000-0000000000c2') = 'ok',
  'Pagamento posterior: Pro e acesso restaurados');
select pg_temp.expect(pg_temp.add_student('00000000-0000-0000-0000-0000000000c2', 'Novo pago') = 'ok', 'Pago: limite de alunos liberado de novo');

\echo '--- 4. Teste com pagamento no fim mantém o Pro sem interrupção'
select pg_temp.trial('00000000-0000-0000-0000-0000000000c3', 'bill_c3', 'subs_c3');
select pg_temp.expect(pg_temp.pro('00000000-0000-0000-0000-0000000000c3'), 'Teste: Pro');
select public.billing_apply_event(pg_temp.ev('ev_c3_zero', 'subscription.completed', 'bill_c3', 'subs_c3',
  jsonb_build_object('payment_amount_cents', 0), false, now() + interval '1 second'));
select pg_temp.expect((select status = 'trialing' from public.billing_subscriptions where provider_checkout_id = 'bill_c3') and pg_temp.pro('00000000-0000-0000-0000-0000000000c3'),
  'Validação de R$ 0 não muda nada (segue no teste com Pro)');
select public.billing_apply_event(pg_temp.ev('ev_c3_paid', 'subscription.renewed', 'bill_c3', 'subs_c3',
  jsonb_build_object('method', 'CARD', 'payment_amount_cents', 8900, 'period_end', now() + interval '30 days'), false, now() + interval '2 seconds'));
select pg_temp.expect(pg_temp.pro('00000000-0000-0000-0000-0000000000c3') and pg_temp.gate('00000000-0000-0000-0000-0000000000c3') = 'ok',
  '1ª cobrança paga: Pro mantido');
select pg_temp.expect((select upgraded_to_plan = 'pro' and upgrade_acknowledged_at is not null from public.teacher_subscriptions
  where teacher_id = '00000000-0000-0000-0000-0000000000c3'), 'Sem segundo evento de upgrade na 1ª cobrança');

\echo '--- 5. Cancelamento respeita o período pago'
select public.billing_set_cancel_request('00000000-0000-0000-0000-0000000000c3',
  (select id from public.billing_subscriptions where provider_checkout_id = 'bill_c3'), true);
select public.billing_apply_event(pg_temp.ev('ev_c3_cancel', 'subscription.cancelled', 'bill_c3', 'subs_c3',
  jsonb_build_object('cancel_policy', 'NOW', 'canceled_at', now(), 'period_end', now() + interval '30 days'), false, now() + interval '3 seconds'));
select pg_temp.expect((select status = 'cancelled' from public.billing_subscriptions where provider_checkout_id = 'bill_c3'), 'Cancelada');
select pg_temp.expect(pg_temp.pro('00000000-0000-0000-0000-0000000000c3'), 'Cancelada pelo professor: Pro até o fim do período pago');
select pg_temp.expect(pg_temp.add_student('00000000-0000-0000-0000-0000000000c3', 'B' || g) = 'ok', 'Período pago: aluno ' || g || ' aceito')
  from generate_series(1, 6) g;
update public.billing_subscriptions set current_period_end = now() - interval '1 minute' where provider_checkout_id = 'bill_c3';
select pg_temp.expect(not pg_temp.pro('00000000-0000-0000-0000-0000000000c3') and not public.can_access_academy('00000000-0000-0000-0000-0000000000c3'),
  'Após o período pago: sem Pro');
select pg_temp.expect(pg_temp.active('00000000-0000-0000-0000-0000000000c3') = 6, 'Após o período: os 6 alunos ativos continuam');
select pg_temp.expect(pg_temp.add_student('00000000-0000-0000-0000-0000000000c3', 'Excedente') like 'FREE_PLAN_ACTIVE_STUDENT_LIMIT%',
  'Após o período: limite gratuito aplicado (antes, o plano gravado liberava)');
select public.billing_apply_event(pg_temp.ev('ev_c3_late', 'subscription.renewed', 'bill_c3', 'subs_c3',
  jsonb_build_object('payment_amount_cents', 8900, 'period_end', now() + interval '60 days'), false, now() + interval '4 seconds'));
select pg_temp.expect(not pg_temp.pro('00000000-0000-0000-0000-0000000000c3'), 'Evento atrasado depois do cancelamento não reativa');

\echo '--- 6. Cancelamentos durante o teste'
select pg_temp.trial('00000000-0000-0000-0000-0000000000c4', 'bill_c4', 'subs_c4');
select public.billing_set_cancel_request('00000000-0000-0000-0000-0000000000c4',
  (select id from public.billing_subscriptions where provider_checkout_id = 'bill_c4'), true);
select public.billing_apply_event(pg_temp.ev('ev_c4_cancel', 'subscription.cancelled', 'bill_c4', 'subs_c4',
  jsonb_build_object('cancel_policy', 'NOW', 'canceled_at', now()), false, now() + interval '1 second'));
select pg_temp.expect(pg_temp.pro('00000000-0000-0000-0000-0000000000c4') and pg_temp.gate('00000000-0000-0000-0000-0000000000c4') = 'trial',
  'Cancelado pelo professor no teste: Pro até o fim do teste');
update public.billing_subscriptions set trial_ends_at = now() - interval '1 minute' where provider_checkout_id = 'bill_c4';
select pg_temp.expect(not pg_temp.pro('00000000-0000-0000-0000-0000000000c4'), '... e sem Pro depois do fim do teste');
select pg_temp.trial('00000000-0000-0000-0000-0000000000c5', 'bill_c5', 'subs_c5');
select public.billing_apply_event(pg_temp.ev('ev_c5_cancel', 'subscription.cancelled', 'bill_c5', 'subs_c5',
  jsonb_build_object('cancel_policy', 'NOW', 'cancelled_due_to', 'dispute_opened', 'canceled_at', now()), false, now() + interval '1 second'));
select pg_temp.expect(not pg_temp.pro('00000000-0000-0000-0000-0000000000c5') and pg_temp.gate('00000000-0000-0000-0000-0000000000c5') = 'subscription_required',
  'Cancelamento não pedido pelo professor (contestação): Pro encerrado na hora');

\echo '--- 7. Modo Teste nunca concede Pro; trial repetido não renova'
select pg_temp.trial('00000000-0000-0000-0000-0000000000c6', 'bill_c6', 'subs_c6', true);
select pg_temp.expect(not pg_temp.pro('00000000-0000-0000-0000-0000000000c6')
  and (select plan = 'free' from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-0000000000c6'),
  'Teste grátis do Modo Teste (sandbox): sem Pro');
select public.billing_register_checkout('00000000-0000-0000-0000-0000000000c4', 'bill_c4b', null, 'CARD', 8900, false, false);
select public.billing_apply_event(pg_temp.ev('ev_c4b', 'subscription.trial_started', 'bill_c4b', 'subs_c4b',
  jsonb_build_object('trial_ends_at', now() + interval '4 days'), false));
select pg_temp.expect(not pg_temp.pro('00000000-0000-0000-0000-0000000000c4'), 'Segundo teste (checkout sem teste) não libera Pro');

\echo '--- 8. Contas antigas e Pro manual preservados'
select pg_temp.expect(pg_temp.gate('00000000-0000-0000-0000-0000000000c7') = 'ok' and not pg_temp.pro('00000000-0000-0000-0000-0000000000c7'),
  'Conta antiga free: acesso liberado, sem Pro');
select pg_temp.expect(pg_temp.add_student('00000000-0000-0000-0000-0000000000c7', 'F' || g) = 'ok', 'Conta antiga: aluno ' || g)
  from generate_series(1, 5) g;
select pg_temp.expect(pg_temp.add_student('00000000-0000-0000-0000-0000000000c7', 'F6') like 'FREE_PLAN_ACTIVE_STUDENT_LIMIT%',
  'Conta antiga free: limite de 5 continua');
select pg_temp.expect(pg_temp.gate('00000000-0000-0000-0000-0000000000c8') = 'ok' and pg_temp.pro('00000000-0000-0000-0000-0000000000c8'),
  'Pro manual: acesso e Pro');
select pg_temp.expect(pg_temp.add_student('00000000-0000-0000-0000-0000000000c8', 'M' || g) = 'ok', 'Pro manual: aluno ' || g)
  from generate_series(1, 6) g;
select pg_temp.expect((select access_source is distinct from 'paid' from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-0000000000c8'),
  'Pro manual nunca convertido');

\echo '--- 9. Segurança'
set role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-0000-0000-0000000000c7"}', false);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c7', false);
create function pg_temp.try(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return 'ok'; exception when others then return sqlstate; end $$;
select pg_temp.expect(pg_temp.try($q$update public.teacher_subscriptions set plan = 'pro' where teacher_id = '00000000-0000-0000-0000-0000000000c7'$q$) = '42501',
  'Professor não altera o próprio plano');
select pg_temp.expect(pg_temp.try($q$insert into public.billing_subscriptions (teacher_id, dev_mode, provider_checkout_id, method, amount_cents, status) values ('00000000-0000-0000-0000-0000000000c7', false, 'bill_fake', 'CARD', 8900, 'trialing')$q$) = '42501',
  'Professor não cria assinatura/teste');
select pg_temp.expect(pg_temp.try($q$select public.billing_apply_event('{}'::jsonb)$q$) = '42501', 'Professor não aplica eventos');
select pg_temp.expect(pg_temp.try($q$select public.billing_teacher_access('00000000-0000-0000-0000-0000000000c2')$q$) = '42501',
  'Professor não consulta o acesso de outro professor');
select pg_temp.expect((select not has_access from public.my_billing_access()), 'my_billing_access: só o próprio acesso (conta antiga, sem Pro)');
reset role;
select set_config('request.jwt.claims', '', false);
select set_config('request.jwt.claim.sub', '', false);
