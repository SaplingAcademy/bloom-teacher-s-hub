-- ============================================================================
-- TESTES LOCAIS — paywall de contas novas no banco (20261218120000)
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Rode com tests/sql/new_account_paywall.run.sh. Cada linha deve começar com OK.
-- ============================================================================
\set QUIET on
set client_min_messages = warning;
\pset tuples_only on
\pset format unaligned

create function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
create function pg_temp.u(p text) returns uuid language sql as $$
  select ('00000000-0000-0000-0000-0000000000' || p)::uuid $$;
-- Executa p_sql como o papel/usuário indicado (JWT simulado). 'ok' ou 'SQLSTATE:mensagem'.
create function pg_temp.run_as(p_role text, p_uid uuid, p_sql text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    case when p_uid is null then json_build_object('role', p_role)::text
         else json_build_object('sub', p_uid, 'role', p_role)::text end, true);
  perform set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
  perform set_config('role', p_role, true);
  execute p_sql;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return 'ok';
exception when others then
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return sqlstate || ':' || sqlerrm;
end $$;
create function pg_temp.blocked(p_res text) returns boolean language sql as $$
  select p_res = '42501:ACCESS_SUBSCRIPTION_REQUIRED' $$;
create function pg_temp.gate(p text) returns text language sql as $$
  select gate from public.billing_access_gate(pg_temp.u(p)) $$;
create function pg_temp.setup(p text, p_packages jsonb, p_goal numeric, p_time_off jsonb) returns text language sql as $$
  select pg_temp.run_as('authenticated', pg_temp.u(p),
    format('select public.bloom_onboarding_initial_setup(%L::jsonb, %s, %L::jsonb)',
           p_packages, coalesce(p_goal::text, 'null'), p_time_off)) $$;
create function pg_temp.n(p_table text, p text) returns integer language plpgsql as $$
declare v integer;
begin
  execute format('select count(*)::integer from public.%I where teacher_id = $1', p_table) into v using pg_temp.u(p);
  return v;
end $$;
create function pg_temp.direct_package(p text, p_name text) returns text language sql as $$
  select pg_temp.run_as('authenticated', pg_temp.u(p),
    format('insert into public.packages (teacher_id, name, price) values (auth.uid(), %L, 100)', p_name)) $$;
create function pg_temp.direct_student(p text, p_name text) returns text language sql as $$
  select pg_temp.run_as('authenticated', pg_temp.u(p),
    format('insert into public.students (teacher_id, name) values (auth.uid(), %L)', p_name)) $$;
create function pg_temp.ev(p_id text, p_type text, p_checkout text, p_subs text, p_extra jsonb default '{}',
  p_at timestamptz default now()) returns jsonb language sql as $$
  select jsonb_build_object('event_id', p_id, 'event_type', p_type, 'dev_mode', false, 'occurred_at', p_at,
    'checkout_id', p_checkout, 'subscription_id', p_subs, 'payload', '{}'::jsonb) || p_extra $$;
create function pg_temp.trial(p text) returns void language plpgsql as $$
begin
  perform public.billing_register_checkout(pg_temp.u(p), 'bill_' || p, null, 'CARD', 8900, false, true);
  perform public.billing_apply_event(pg_temp.ev('ev_' || p || '_trial', 'subscription.trial_started', 'bill_' || p, 'subs_' || p,
    jsonb_build_object('method', 'CARD', 'trial_ends_at', now() + interval '4 days', 'payment_amount_cents', 0)));
end $$;


create function pg_temp.storage_put(p text) returns text language sql as $$
  select pg_temp.run_as('authenticated', pg_temp.u(p),
    format('insert into storage.objects (bucket_id, name, owner) values (%L, %L, auth.uid())', 'resources', p || '/novo.pdf')) $$;
create function pg_temp.writes_ok(p text) returns boolean language sql as $$
  select pg_temp.direct_student(p, 'Aluno ' || p) = 'ok' and pg_temp.direct_package(p, 'Pacote ' || p) = 'ok'
     and pg_temp.storage_put(p) = 'ok' $$;
create function pg_temp.writes_blocked(p text) returns boolean language sql as $$
  select pg_temp.blocked(pg_temp.direct_student(p, 'Aluno ' || p)) and pg_temp.blocked(pg_temp.direct_package(p, 'Pacote ' || p))
     and pg_temp.storage_put(p) like '42501:%' $$;

\o /dev/null
-- ---------------------------------------------------------------------------------------
-- Cenário de PRODUÇÃO: require_subscription_for_new_accounts e enforce_write_block DESLIGADOS
-- ---------------------------------------------------------------------------------------
--   a1 antiga                a2 antiga com Pro manual     c1 super_admin nova
--   b1 nova pelo Google      c2 nova por e-mail           d2 nova com checkout só iniciado
--   d1 nova com teste confirmado pelo webhook              f1 nova com teste vencido
--   e2 nova com pagamento confirmado                       f2 nova convidada isenta
--   f3 nova que pagou e deixou vencer o período pago
insert into auth.users (id) select pg_temp.u(x) from unnest(array['a1','a2','b1','c1','c2','d1','d2','e2','f1','f2','f3']) x;
insert into public.profiles (id) select pg_temp.u(x) from unnest(array['a1','a2','b1','c1','c2','d1','d2','e2','f1','f2','f3']) x;
update public.teacher_subscriptions set created_at = now() - interval '90 days' where teacher_id in (pg_temp.u('a1'), pg_temp.u('a2'));
update public.teacher_subscriptions set plan = 'pro' where teacher_id = pg_temp.u('a2');
insert into public.user_roles (user_id, role) values (pg_temp.u('c1'), 'super_admin');
insert into public.students (teacher_id, name) values (pg_temp.u('a1'), 'Aluno antigo');
select pg_temp.trial('d1');
select public.billing_register_checkout(pg_temp.u('d2'), 'bill_d2', null, 'CARD', 8900, false, true);
select pg_temp.trial('f1');
update public.billing_subscriptions set trial_ends_at = now() - interval '1 day' where provider_checkout_id = 'bill_f1';
select public.billing_register_checkout(pg_temp.u('e2'), 'bill_e2', null, 'PIX', 7880, false);
select public.billing_apply_event(pg_temp.ev('ev_e2', 'subscription.completed', 'bill_e2', 'subs_e2',
  jsonb_build_object('method', 'PIX', 'period_end', now() + interval '20 days')));
select public.billing_register_checkout(pg_temp.u('f3'), 'bill_f3', null, 'PIX', 7880, false);
select public.billing_apply_event(pg_temp.ev('ev_f3', 'subscription.completed', 'bill_f3', 'subs_f3',
  jsonb_build_object('method', 'PIX', 'period_end', now() + interval '20 days')));
update public.billing_subscriptions set current_period_end = now() - interval '40 days', grace_until = now() - interval '30 days'
 where provider_checkout_id = 'bill_f3';

\o
\echo '--- 0. Antes do corte (migration aplicada, nada ativado): comportamento atual preservado'
select pg_temp.expect((select not require_subscription_for_new_accounts and not enforce_write_block
    and require_subscription_since is null from public.billing_settings),
  'Interruptores desligados e sem data de corte (como em produção)');
select pg_temp.expect(pg_temp.gate('b1') = 'ok' and pg_temp.gate('c2') = 'ok' and pg_temp.gate('a1') = 'ok',
  'Sem corte: conta nova continua liberada (reproduz o problema: requires_subscription = false)');
select pg_temp.expect(pg_temp.direct_student('b1', 'Aluno antes') = 'ok', 'Sem corte: aplicar a migration não muda gravações');

\o /dev/null
update public.billing_settings set require_subscription_since = now() - interval '1 hour';
\o
\echo '--- 1. Corte definido (retroativo para contas criadas depois dele), interruptores seguem desligados'
select pg_temp.expect(pg_temp.gate('b1') = 'subscription_required', 'Nova pelo Google sem assinatura: subscription_required');
select pg_temp.expect(pg_temp.gate('c2') = 'subscription_required', 'Nova por e-mail sem assinatura: subscription_required');
select pg_temp.expect(pg_temp.gate('d2') = 'subscription_required' and not public.teacher_has_pro_access(pg_temp.u('d2')),
  'Checkout só iniciado (sem confirmação da AbacatePay): bloqueada e sem Pro');
select pg_temp.expect(pg_temp.gate('d1') = 'trial' and public.teacher_has_pro_access(pg_temp.u('d1')),
  'Teste confirmado pelo webhook: trial com Pro');
select pg_temp.expect(pg_temp.gate('f1') = 'subscription_required' and not public.teacher_has_pro_access(pg_temp.u('f1')),
  'Teste vencido sem pagamento: subscription_required, sem Pro');
select pg_temp.expect(pg_temp.gate('e2') = 'ok', 'Pagamento confirmado: ok');
select pg_temp.expect(pg_temp.gate('a1') = 'ok' and pg_temp.gate('a2') = 'ok' and pg_temp.gate('c1') = 'ok',
  'Antiga, Pro manual e super_admin: ok');
select pg_temp.expect(pg_temp.gate('f3') = 'subscription_required', 'Pagou e deixou vencer: subscription_required (como antes)');

\echo '--- 2. Backend: gravações diretas (enforce_write_block desligado)'
select pg_temp.expect(pg_temp.writes_blocked('b1'), 'Nova pelo Google: alunos, pacotes e Storage bloqueados no banco');
select pg_temp.expect(pg_temp.writes_blocked('c2'), 'Nova por e-mail: alunos, pacotes e Storage bloqueados no banco');
select pg_temp.expect(pg_temp.writes_blocked('d2') and pg_temp.writes_blocked('f1'), 'Checkout pendente e teste vencido: bloqueados');
select pg_temp.expect(pg_temp.blocked(pg_temp.run_as('authenticated', pg_temp.u('b1'), $$update public.students set name = 'x' where teacher_id = auth.uid()$$))
  and pg_temp.blocked(pg_temp.run_as('authenticated', pg_temp.u('b1'), $$delete from public.students where teacher_id = auth.uid()$$)),
  'Nova sem assinatura: alterar e apagar também bloqueados');
select pg_temp.expect((select count(*) from public.students where teacher_id = pg_temp.u('b1')) = 1,
  'Dados gravados antes continuam guardados (nada é apagado)');
select pg_temp.expect(pg_temp.writes_ok('d1') and pg_temp.writes_ok('e2'), 'Teste confirmado e assinante: gravações liberadas');
select pg_temp.expect(pg_temp.writes_ok('a1') and pg_temp.writes_ok('a2') and pg_temp.writes_ok('c1'),
  'Antiga, Pro manual e super_admin: gravações liberadas');
select pg_temp.expect(pg_temp.writes_ok('f3'), 'Quem já pagou e venceu: continua dependendo de enforce_write_block só nesta migration (20261221120000 passa a bloquear; ver paywall_audit)');
select pg_temp.expect(pg_temp.run_as('anon', null, $$select 1$$) = 'ok' and public.app_write_allowed(),
  'Chamada interna (sem papel de API) continua liberada');

\echo '--- 3. O que a conta bloqueada ainda pode fazer (onboarding, contratação, configurações)'
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('c2'),
  $$update public.profiles set full_name = 'Nova' where id = auth.uid()$$) = 'ok', 'Perfil (isento)');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('c2'),
  $$insert into public.settings (teacher_id, currency) values (auth.uid(), 'BRL') on conflict (teacher_id) do update set currency = excluded.currency$$) = 'ok'
  and pg_temp.run_as('authenticated', pg_temp.u('c2'),
  $$insert into public.onboarding (teacher_id, answers) values (auth.uid(), '{}') on conflict (teacher_id) do update set answers = excluded.answers$$) = 'ok',
  'Configurações e respostas do onboarding (isentas)');
select pg_temp.expect(pg_temp.setup('c2', jsonb_build_array(jsonb_build_object('name', 'Mensal', 'price', 400)), 2000, '[]') = 'ok'
  and pg_temp.n('packages', 'c2') = 1, 'Configuração inicial do onboarding pelo RPC (só a primeira)');
select pg_temp.expect(pg_temp.blocked(pg_temp.direct_package('c2', 'depois')), 'Depois do RPC, gravação direta segue bloqueada');

\echo '--- 4. Convidada autorizada e proteção da isenção'
select pg_temp.expect(pg_temp.gate('f2') = 'subscription_required' and pg_temp.writes_blocked('f2'), 'Convidada antes da isenção: bloqueada');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('f2'),
    $$update public.teacher_subscriptions set subscription_exempt = true where teacher_id = auth.uid()$$) like '42501:%'
  and pg_temp.run_as('authenticated', pg_temp.u('f2'),
    $$update public.billing_settings set require_subscription_since = null$$) like '42501:%'
  and pg_temp.run_as('authenticated', pg_temp.u('f2'), $$select public.billing_account_requires_subscription(auth.uid())$$) like '42501:%',
  'Professor não se isenta, não altera o corte nem chama as funções internas');
\o /dev/null
update public.teacher_subscriptions set subscription_exempt = true where teacher_id = pg_temp.u('f2');
\o
select pg_temp.expect(pg_temp.gate('f2') = 'ok' and pg_temp.writes_ok('f2'), 'Isenta pela dona (SQL Editor): liberada');
select pg_temp.expect(not public.teacher_has_pro_access(pg_temp.u('f2'))
  and (select plan from public.teacher_subscriptions where teacher_id = pg_temp.u('f2')) = 'free',
  'Isenção não concede Pro (segue o plano gratuito)');
select pg_temp.expect((select plan from public.teacher_subscriptions where teacher_id = pg_temp.u('b1')) = 'free'
  and not public.teacher_has_pro_access(pg_temp.u('b1')), 'Criar a conta não concede Pro nem plano');

\echo '--- 5. Cadastro depois do corte e professor que assina'
\o /dev/null
insert into auth.users (id) values (pg_temp.u('aa'));
insert into public.profiles (id) values (pg_temp.u('aa'));
\o
select pg_temp.expect((select requires_subscription from public.teacher_subscriptions where teacher_id = pg_temp.u('aa'))
  and pg_temp.gate('aa') = 'subscription_required', 'Conta criada depois do corte é marcada mesmo com o interruptor antigo desligado');
\o /dev/null
select pg_temp.trial('b1');
\o
select pg_temp.expect(pg_temp.gate('b1') = 'trial' and pg_temp.writes_ok('b1'), 'Nova pelo Google inicia o teste confirmado: liberada');

\echo '--- 6. Interruptor ligado continua com as regras anteriores'
\o /dev/null
update public.billing_settings set enforce_write_block = true;
\o
select pg_temp.expect(pg_temp.writes_blocked('f3') and pg_temp.writes_blocked('c2') and pg_temp.writes_ok('a1') and pg_temp.writes_ok('d1'),
  'enforce_write_block ligado: vencida também bloqueada; antiga e teste liberados');
\o /dev/null
update public.billing_settings set enforce_write_block = false;
