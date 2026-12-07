-- ============================================================================
-- TESTES LOCAIS — Onboarding com o bloqueio de gravações (20261213120000)
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Rode com tests/sql/onboarding_write_gate.run.sh. Cada linha deve começar com OK.
-- Contas (todas criadas aqui; depois as DUAS configurações ficam ligadas):
--   n1, n2  novas sem assinatura          t1 nova em teste grátis (webhook)
--   p1      nova com pagamento ativo      e1 nova com teste vencido
--   c1      nova com assinatura cancelada (período pago encerrado)
--   o1      antiga (sem exigência)        m1 Pro manual      s1 super_admin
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

\o /dev/null
-- ---------------------------------------------------------------------------------------
-- Contas e situações de cobrança
-- ---------------------------------------------------------------------------------------
insert into auth.users (id) select pg_temp.u(x) from unnest(array['a1','a2','b1','c2','d1','e2','f1','f2','f3']) x;
-- antigas (exigência desligada): o1 = a1, m1 = a2 (Pro manual)
insert into public.profiles (id) values (pg_temp.u('a1')), (pg_temp.u('a2'));
update public.teacher_subscriptions set plan = 'pro' where teacher_id = pg_temp.u('a2');
-- novas (exigência ligada): n1 = b1, n2 = c2, t1 = d1, p1 = e2, e1 = f1, c1 = f2, s1 = f3
update public.billing_settings set require_subscription_for_new_accounts = true;
insert into public.profiles (id) select pg_temp.u(x) from unnest(array['b1','c2','d1','e2','f1','f2','f3']) x;
insert into public.user_roles (user_id, role) values (pg_temp.u('f3'), 'super_admin');
select pg_temp.trial('d1');
select public.billing_register_checkout(pg_temp.u('e2'), 'bill_e2', null, 'PIX', 7880, false);
select public.billing_apply_event(pg_temp.ev('ev_e2', 'subscription.completed', 'bill_e2', 'subs_e2',
  jsonb_build_object('method', 'PIX', 'period_end', now() + interval '20 days')));
select pg_temp.trial('f1');
update public.billing_subscriptions set trial_ends_at = now() - interval '1 day' where provider_checkout_id = 'bill_f1';
select pg_temp.trial('f2');
select public.billing_apply_event(pg_temp.ev('ev_f2_paid', 'subscription.renewed', 'bill_f2', 'subs_f2',
  jsonb_build_object('method', 'CARD', 'payment_amount_cents', 8900, 'period_end', now() + interval '30 days'), now() + interval '1 second'));
select public.billing_set_cancel_request(pg_temp.u('f2'), (select id from public.billing_subscriptions where provider_checkout_id = 'bill_f2'), true);
select public.billing_apply_event(pg_temp.ev('ev_f2_cancel', 'subscription.cancelled', 'bill_f2', 'subs_f2',
  jsonb_build_object('cancel_policy', 'NOW', 'canceled_at', now(), 'period_end', now() + interval '30 days'), now() + interval '2 seconds'));
update public.billing_subscriptions set current_period_end = now() - interval '1 minute' where provider_checkout_id = 'bill_f2';

-- dados existentes antes de ligar o bloqueio (devem continuar intactos)
insert into public.students (teacher_id, name) values (pg_temp.u('f1'), 'Aluno do teste vencido'), (pg_temp.u('f2'), 'Aluno da cancelada');
insert into public.packages (teacher_id, name, price) values (pg_temp.u('f1'), 'Pacote antigo', 300), (pg_temp.u('f2'), 'Pacote da cancelada', 400);
update public.profiles set onboarding_completed = true where id in (pg_temp.u('f2'), pg_temp.u('a1'), pg_temp.u('a2'));
create temp table snapshot as
  select 'students' as t, md5(string_agg(s::text, '|' order by s.id)) as h from public.students s
  union all select 'packages', md5(string_agg(p::text, '|' order by p.id)) from public.packages p;

-- AS DUAS CONFIGURAÇÕES LIGADAS (somente neste banco local)
update public.billing_settings set require_subscription_for_new_accounts = true, enforce_write_block = true;

\o
\echo '--- 0. Configuração e portões'
select pg_temp.expect((select require_subscription_for_new_accounts and enforce_write_block from public.billing_settings),
  'require_subscription_for_new_accounts = true e enforce_write_block = true (banco local)');
select pg_temp.expect(pg_temp.gate('b1') = 'subscription_required' and pg_temp.gate('c2') = 'subscription_required'
  and pg_temp.gate('f1') = 'subscription_required' and pg_temp.gate('f2') = 'subscription_required'
  and pg_temp.gate('d1') = 'trial' and pg_temp.gate('e2') = 'ok' and pg_temp.gate('a1') = 'ok'
  and pg_temp.gate('a2') = 'ok' and pg_temp.gate('f3') = 'ok',
  'Portões: sem assinatura/vencido/cancelado = subscription_required; teste = trial; paga/antiga/Pro manual/super_admin = ok');

\echo '--- 1. Novo professor sem assinatura conclui o onboarding'
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b1'),
  $$update public.profiles set full_name = 'Nova Professora' where id = auth.uid()$$) = 'ok', 'Nome no perfil (isenta)');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b1'),
  $$insert into public.onboarding (teacher_id, answers) values (auth.uid(), '{"status":"in_progress"}')
    on conflict (teacher_id) do update set answers = excluded.answers$$) = 'ok', 'Respostas do onboarding (isenta)');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b1'),
  $$insert into public.settings (teacher_id, currency, working_availability) values (auth.uid(), 'BRL', '{}')
    on conflict (teacher_id) do update set currency = excluded.currency$$) = 'ok', 'Configurações e disponibilidade (isenta)');
select pg_temp.expect(pg_temp.blocked(pg_temp.direct_package('b1', 'direto')), 'Sem assinatura: pacote gravado direto continua bloqueado');
select pg_temp.expect(pg_temp.blocked(pg_temp.run_as('authenticated', pg_temp.u('b1'),
  $$insert into public.business_goals (teacher_id, title, target_value, metric_name) values (auth.uid(), 'x', 1, 'monthly_revenue')$$)),
  'Sem assinatura: meta gravada direto continua bloqueada');
select pg_temp.expect(pg_temp.blocked(pg_temp.run_as('authenticated', pg_temp.u('b1'),
  $$insert into public.teacher_time_off (teacher_id, start_date, end_date) values (auth.uid(), current_date, current_date)$$)),
  'Sem assinatura: folga gravada direto continua bloqueada');
select pg_temp.expect(pg_temp.setup('b1',
  jsonb_build_array(
    jsonb_build_object('teacher_id', pg_temp.u('c2'), 'name', 'Mensal 4 aulas', 'price', 480, 'lessons', 4,
      'lesson_duration_minutes', 60, 'frequency', 'Monthly', 'default_installment_count', null,
      'billing_model', 'monthly', 'billing_duration_type', 'continuous', 'contract_duration_months', null),
    jsonb_build_object('name', 'Avulsa', 'price', 150)),
  3000, jsonb_build_array(jsonb_build_object('start_date', current_date + 10, 'end_date', current_date + 15, 'type', 'Férias', 'title', 'Férias'))) = 'ok',
  'Sem assinatura: configuração inicial do onboarding gravada pelo RPC');
select pg_temp.expect(pg_temp.n('packages', 'b1') = 2 and pg_temp.n('packages', 'c2') = 0,
  'Pacotes gravados para o próprio professor (teacher_id enviado é ignorado)');
select pg_temp.expect((select bool_and(method = 'Pix') from public.packages where teacher_id = pg_temp.u('b1'))
  and (select frequency = 'monthly' and lessons = 4 and lesson_duration_minutes is null from public.packages where teacher_id = pg_temp.u('b1') and name = 'Avulsa')
  and (select frequency = 'Monthly' and billing_model = 'monthly' and price = 480 from public.packages where teacher_id = pg_temp.u('b1') and name = 'Mensal 4 aulas'),
  'Pacotes: method Pix, colunas enviadas gravadas e ausentes com o padrão da tabela (como o insert anterior)');
select pg_temp.expect((select target_value = 3000 and metric_name = 'monthly_revenue' from public.business_goals where teacher_id = pg_temp.u('b1'))
  and pg_temp.n('teacher_time_off', 'b1') = 1, 'Meta mensal e folga gravadas');
select pg_temp.expect(not exists (select 1 from public.bloom_onboarding_setup_passes), 'Nenhuma permissão de onboarding sobra depois do RPC');
select pg_temp.expect(pg_temp.setup('b1', jsonb_build_array(jsonb_build_object('name', 'Outro', 'price', 1)), 9999,
  jsonb_build_array(jsonb_build_object('start_date', current_date + 30, 'end_date', current_date + 31))) = 'ok'
  and pg_temp.n('packages', 'b1') = 2 and pg_temp.n('teacher_time_off', 'b1') = 1
  and (select target_value = 3000 from public.business_goals where teacher_id = pg_temp.u('b1')),
  'Repetir o RPC sem assinatura não grava de novo (só a primeira configuração) e não trava o cadastro');
select pg_temp.expect(pg_temp.blocked(pg_temp.direct_package('b1', 'depois')), 'Depois do RPC a permissão não vale para gravações diretas');
select pg_temp.expect(pg_temp.blocked(pg_temp.run_as('authenticated', pg_temp.u('b1'), $$update public.packages set price = 1 where teacher_id = auth.uid()$$))
  and pg_temp.blocked(pg_temp.run_as('authenticated', pg_temp.u('b1'), $$delete from public.packages where teacher_id = auth.uid()$$)),
  'Sem assinatura: alterar ou apagar pacotes continua bloqueado');
select pg_temp.expect(pg_temp.blocked(pg_temp.direct_student('b1', 'Aluno')), 'Sem assinatura: cadastrar aluno continua bloqueado');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b1'),
  $$update public.profiles set onboarding_completed = true where id = auth.uid()$$) = 'ok', 'Onboarding concluído (perfil isento)');
select pg_temp.expect(pg_temp.setup('b1', jsonb_build_array(jsonb_build_object('name', 'Tarde', 'price', 1)), null, '[]') like '%ONBOARDING_ALREADY_COMPLETED%'
  and pg_temp.n('packages', 'b1') = 2, 'Depois de concluir, o RPC é recusado');
select pg_temp.expect(pg_temp.gate('b1') = 'subscription_required' and not public.teacher_has_pro_access(pg_temp.u('b1')),
  'Concluir o onboarding não libera nada: segue para a assinatura, sem Pro');

\echo '--- 2. Tentativas sem autorização'
select pg_temp.expect(pg_temp.setup('c2', '[]', 0, '[]') like '%INVALID_MONTHLY_GOAL%'
  and pg_temp.setup('c2', (select jsonb_agg(jsonb_build_object('name', 'P' || g, 'price', 1)) from generate_series(1, 21) g), null, '[]') like '%ONBOARDING_PAYLOAD_TOO_LARGE%'
  and pg_temp.setup('c2', jsonb_build_array(jsonb_build_object('name', '', 'price', 1)), null, '[]') like '%INVALID_ONBOARDING_PACKAGE%'
  and pg_temp.setup('c2', '{"x":1}', null, '[]') like '%INVALID_ONBOARDING_PAYLOAD%'
  and pg_temp.n('packages', 'c2') = 0 and pg_temp.n('business_goals', 'c2') = 0,
  'Entradas inválidas ou acima do limite: recusadas sem gravar nada');
select pg_temp.expect(pg_temp.run_as('anon', null, $$select public.bloom_onboarding_initial_setup('[]', 100, '[]')$$) like '42501:%',
  'anon não executa o RPC');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('c2'),
    $$insert into public.bloom_onboarding_setup_passes (txid, teacher_id) values (txid_current(), auth.uid())$$) like '42501:%'
  and pg_temp.run_as('authenticated', pg_temp.u('c2'), $$select * from public.bloom_onboarding_setup_passes$$) like '42501:%'
  and pg_temp.run_as('authenticated', pg_temp.u('c2'), $$select public.bloom_write_gate_onboarding_pass('packages')$$) like '42501:%',
  'Professor não forja a permissão (sem acesso à tabela interna nem à função), nem com SQL direto');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('c2'),
    $q$do $b$ begin perform set_config('bloom.onboarding_setup', auth.uid()::text, true);
      insert into public.packages (teacher_id, name, price) values (auth.uid(), 'forjado', 1); end $b$$q$) = '42501:ACCESS_SUBSCRIPTION_REQUIRED',
  'Variáveis de sessão não liberam nada');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('c2'),
    $$insert into public.packages (teacher_id, name, price) values ('00000000-0000-0000-0000-0000000000b1', 'alheio', 1)$$) like '42501:%'
  and (select count(*) from public.packages where name = 'alheio') = 0,
  'Isolamento: não grava pacote de outro professor (RLS)');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('c2'),
    $q$do $b$ begin if (select count(*) from public.packages) <> 0 or (select count(*) from public.business_goals) <> 0 then raise exception 'vazou'; end if; end $b$$q$) = 'ok',
  'Isolamento: não lê pacotes nem metas de outro professor (RLS)');
select pg_temp.expect(pg_temp.setup('c2', '[]', 1200, '[]') = 'ok' and pg_temp.n('business_goals', 'c2') = 1
  and pg_temp.n('packages', 'b1') = 2, 'Isolamento: o RPC de um professor não toca dados de outro');

\echo '--- 3. Professor durante o teste grátis'
select pg_temp.expect(pg_temp.setup('d1', jsonb_build_array(jsonb_build_object('name', 'Mensal', 'price', 500)), 2500, '[]') = 'ok'
  and pg_temp.n('packages', 'd1') = 1, 'Teste: RPC do onboarding grava');
select pg_temp.expect(pg_temp.direct_package('d1', 'direto') = 'ok' and pg_temp.direct_student('d1', 'Aluno') = 'ok'
  and pg_temp.run_as('authenticated', pg_temp.u('d1'), $$update public.packages set price = 600 where teacher_id = auth.uid() and name = 'Mensal'$$) = 'ok',
  'Teste: gravações normais liberadas (pacotes, alunos, edição)');
select pg_temp.expect(public.teacher_has_pro_access(pg_temp.u('d1')), 'Teste: Pro efetivo');

\echo '--- 4. Professor com pagamento ativo'
select pg_temp.expect(pg_temp.setup('e2', jsonb_build_array(jsonb_build_object('name', 'Mensal', 'price', 500)), 2500, '[]') = 'ok'
  and pg_temp.direct_package('e2', 'direto') = 'ok' and pg_temp.direct_student('e2', 'Aluno') = 'ok',
  'Pago: RPC e gravações normais liberados');

\echo '--- 5. Teste vencido'
select pg_temp.expect(pg_temp.blocked(pg_temp.direct_package('f1', 'novo')) and pg_temp.blocked(pg_temp.direct_student('f1', 'novo')),
  'Teste vencido: gravações protegidas bloqueadas');
select pg_temp.expect(pg_temp.setup('f1', jsonb_build_array(jsonb_build_object('name', 'Mais um', 'price', 1)), 800, '[]') = 'ok'
  and pg_temp.n('packages', 'f1') = 1 and pg_temp.n('business_goals', 'f1') = 1,
  'Teste vencido: o RPC não acrescenta pacotes a quem já tem (só a primeira configuração passa)');
select pg_temp.expect(pg_temp.blocked(pg_temp.run_as('authenticated', pg_temp.u('f1'),
  $$select public.bloom_onboarding_initial_setup('[]', 900, '[]'); update public.business_goals set target_value = 1 where teacher_id = auth.uid()$$)),
  'Teste vencido: a meta registrada não pode ser alterada depois (sem assinatura)');

\echo '--- 6. Assinatura cancelada (período pago encerrado)'
select pg_temp.expect(pg_temp.blocked(pg_temp.direct_package('f2', 'novo')) and pg_temp.blocked(pg_temp.direct_student('f2', 'novo')),
  'Cancelada: gravações protegidas bloqueadas');
select pg_temp.expect(pg_temp.setup('f2', jsonb_build_array(jsonb_build_object('name', 'x', 'price', 1)), null, '[]') like '%ONBOARDING_ALREADY_COMPLETED%',
  'Cancelada com onboarding concluído: RPC recusado');

\echo '--- 7. Contas antigas, Pro manual e super_admin'
select pg_temp.expect(pg_temp.direct_package('a1', 'antiga') = 'ok' and pg_temp.direct_student('a1', 'Aluno antigo') = 'ok',
  'Conta antiga (sem exigência): grava normalmente');
select pg_temp.expect(pg_temp.direct_package('a2', 'manual') = 'ok' and pg_temp.direct_student('a2', 'Aluno manual') = 'ok',
  'Pro manual: grava normalmente');
select pg_temp.expect(pg_temp.setup('f3', jsonb_build_array(jsonb_build_object('name', 'Admin', 'price', 1)), null, '[]') = 'ok'
  and pg_temp.direct_package('f3', 'admin') = 'ok', 'super_admin: RPC e gravações normais');

\echo '--- 8. Dados existentes intactos'
select pg_temp.expect(pg_temp.n('students', 'f1') = 1 and pg_temp.n('students', 'f2') = 1
  and (select count(*) from public.packages where name in ('Pacote antigo', 'Pacote da cancelada')) = 2,
  'Alunos e pacotes anteriores de contas vencida/cancelada preservados');
select pg_temp.expect((select count(*) from public.packages p where p.name = 'Pacote antigo' and p.price = 300) = 1,
  'Nenhum dado anterior alterado');

\echo '--- 9. Assinatura confirmada pelo webhook libera o uso (4 dias grátis)'
\o /dev/null
select pg_temp.trial('b1');
\o
select pg_temp.expect(pg_temp.gate('b1') = 'trial' and public.teacher_has_pro_access(pg_temp.u('b1')), 'trial_started: teste grátis com Pro');
select pg_temp.expect(pg_temp.direct_package('b1', 'no teste') = 'ok' and pg_temp.direct_student('b1', 'Primeiro aluno') = 'ok'
  and pg_temp.run_as('authenticated', pg_temp.u('b1'), $$update public.business_goals set target_value = 3500 where teacher_id = auth.uid()$$) = 'ok',
  'Teste confirmado: gravações liberadas');

\echo '--- 10. Interruptor desligado: nada muda para ninguém'
update public.billing_settings set enforce_write_block = false;
select pg_temp.expect(pg_temp.direct_package('c2', 'livre') = 'ok' and pg_temp.direct_student('f1', 'livre') = 'ok',
  'enforce_write_block = false: contas sem assinatura gravam como antes');
update public.billing_settings set enforce_write_block = true;
