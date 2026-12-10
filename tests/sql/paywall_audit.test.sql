-- ============================================================================
-- AUDITORIA DE SEGURANÇA DO PAYWALL (ataques simulados) — 20261221120000
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Rode com tests/sql/paywall_audit.run.sh (Postgres descartável, cadeia completa de migrations).
-- Cenário de produção: corte definido (require_subscription_since), enforce_write_block DESLIGADO.
-- Cada linha deve começar com OK.
-- ============================================================================
\set QUIET on
set client_min_messages = warning;
\pset tuples_only on
\pset format unaligned

create function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
create function pg_temp.u(p text) returns uuid language sql as $$
  select md5('bloom-audit-' || p)::uuid $$;
-- Executa p_sql como o papel/usuário indicado (JWT simulado, como o PostgREST). 'ok' ou 'SQLSTATE:mensagem'.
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
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return sqlstate || ':' || sqlerrm;
end $$;
-- Valor escalar lido como o usuário (para leituras sob RLS).
create function pg_temp.read_as(p_uid uuid, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  perform set_config('role', 'authenticated', true);
  execute p_sql into v;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return v;
exception when others then
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return sqlstate || ':' || sqlerrm;
end $$;
create function pg_temp.denied(p_res text) returns boolean language sql as $$
  select p_res like '42501:%' $$;
create function pg_temp.gate(p text) returns text language sql as $$
  select gate from public.billing_access_gate(pg_temp.u(p)) $$;
create function pg_temp.ev(p_id text, p_type text, p_checkout text, p_subs text, p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('event_id', p_id, 'event_type', p_type, 'dev_mode', false, 'occurred_at', now(),
    'checkout_id', p_checkout, 'subscription_id', p_subs, 'payload', '{}'::jsonb) || p_extra $$;
create function pg_temp.trial(p text) returns void language plpgsql as $$
begin
  perform public.billing_register_checkout(pg_temp.u(p), 'bill_' || p, null, 'CARD', 8900, false, true);
  perform public.billing_apply_event(pg_temp.ev('ev_' || p || '_trial', 'subscription.trial_started', 'bill_' || p, 'subs_' || p,
    jsonb_build_object('method', 'CARD', 'trial_ends_at', now() + interval '4 days', 'payment_amount_cents', 0)));
end $$;
create function pg_temp.paid(p text) returns void language plpgsql as $$
begin
  perform public.billing_register_checkout(pg_temp.u(p), 'bill_' || p, null, 'PIX', 7880, false);
  perform public.billing_apply_event(pg_temp.ev('ev_' || p, 'subscription.completed', 'bill_' || p, 'subs_' || p,
    jsonb_build_object('method', 'PIX', 'period_end', now() + interval '20 days')));
end $$;
-- gravações diretas pela API (REST) em tabelas protegidas e no Storage
create function pg_temp.w_insert(p text) returns text language sql as $$
  select pg_temp.run_as('authenticated', pg_temp.u(p),
    format('insert into public.students (teacher_id, full_name) values (auth.uid(), %L)', 'Aluno ' || p)) $$;
create function pg_temp.w_update(p text) returns text language sql as $$
  select pg_temp.run_as('authenticated', pg_temp.u(p), $q$update public.students set notes = 'x' where teacher_id = auth.uid()$q$) $$;
create function pg_temp.w_delete(p text) returns text language sql as $$
  select pg_temp.run_as('authenticated', pg_temp.u(p), $q$delete from public.students where teacher_id = auth.uid()$q$) $$;
create function pg_temp.w_package(p text) returns text language sql as $$
  select pg_temp.run_as('authenticated', pg_temp.u(p), $q$insert into public.packages (teacher_id, name, price) values (auth.uid(), 'P', 100)$q$) $$;
create function pg_temp.w_game(p text) returns text language sql as $$
  select pg_temp.run_as('authenticated', pg_temp.u(p), $q$insert into public.interactive_games (kind, title) values ('quiz', 'rascunho')$q$) $$;
create function pg_temp.w_file(p text) returns text language sql as $$
  select pg_temp.run_as('authenticated', pg_temp.u(p),
    format('insert into storage.objects (bucket_id, name, owner) values (%L, %L, auth.uid())', 'contracts', pg_temp.u(p) || '/c.pdf')) $$;
create function pg_temp.writes_blocked(p text) returns boolean language sql as $$
  -- com o bloqueio de leitura (20261223120000) o UPDATE/DELETE não enxerga as linhas: 0 linhas
  -- afetadas também é bloqueio, desde que nada tenha mudado (marcador zerado antes, como sistema)
  update public.students set notes = null where teacher_id = pg_temp.u(p) and notes = 'x';
  select pg_temp.denied(pg_temp.w_insert(p))
     and (pg_temp.denied(pg_temp.w_update(p))
          or not exists (select 1 from public.students s where s.teacher_id = pg_temp.u(p) and s.notes = 'x'))
     and (pg_temp.denied(pg_temp.w_delete(p))
          or exists (select 1 from public.students s where s.teacher_id = pg_temp.u(p)))
     and pg_temp.denied(pg_temp.w_package(p)) and pg_temp.denied(pg_temp.w_game(p)) and pg_temp.denied(pg_temp.w_file(p)) $$;
create function pg_temp.writes_ok(p text) returns boolean language sql as $$
  select pg_temp.w_insert(p) = 'ok' and pg_temp.w_update(p) = 'ok' and pg_temp.w_package(p) = 'ok'
     and pg_temp.w_game(p) = 'ok' and pg_temp.w_file(p) = 'ok' $$;

\o /dev/null
-- ---------------------------------------------------------------------------------------
-- Contas simuladas
--   ol antiga (antes do corte)      ng nova Google sem cartão     ne nova e-mail sem assinatura
--   tr nova com teste confirmado    tx nova com teste vencido     pa nova assinante ativa
--   lc nova que pagou e cancelou    lv nova que pagou e venceu    ex convidada isenta
--   nr nova sem linha de plano (falha do gatilho)                 sa super_admin
-- ---------------------------------------------------------------------------------------
insert into auth.users (id, email, created_at)
  select pg_temp.u(x), x || '@audit.test', case when x = 'ol' then now() - interval '90 days' else now() end
    from unnest(array['ol','ng','ne','tr','tx','pa','lc','lv','ex','nr','sa']) x;
insert into public.profiles (id) select pg_temp.u(x) from unnest(array['ol','ng','ne','tr','tx','pa','lc','lv','ex','nr','sa']) x on conflict do nothing;
update public.teacher_subscriptions set created_at = now() - interval '90 days' where teacher_id = pg_temp.u('ol');
delete from public.teacher_subscriptions where teacher_id = pg_temp.u('nr');
insert into public.user_roles (user_id, role) values (pg_temp.u('sa'), 'super_admin');
update public.teacher_subscriptions set subscription_exempt = true where teacher_id = pg_temp.u('ex');
update public.billing_settings set require_subscription_since = now() - interval '1 hour',
       require_subscription_for_new_accounts = true, enforce_write_block = false;
select pg_temp.trial('tr');
select pg_temp.trial('tx');
update public.billing_subscriptions set trial_ends_at = now() - interval '1 day' where provider_checkout_id = 'bill_tx';
select pg_temp.paid('pa');
select pg_temp.paid('lc');
select pg_temp.paid('lv');
-- lc: cancelou e o período pago terminou; lv: período e carência vencidos (renovação recusada)
update public.billing_subscriptions set status = 'cancelled', cancel_requested_at = now() - interval '40 days',
       current_period_end = now() - interval '10 days', grace_until = now() - interval '5 days'
 where provider_checkout_id = 'bill_lc';
update public.billing_subscriptions set current_period_end = now() - interval '40 days', grace_until = now() - interval '30 days'
 where provider_checkout_id = 'bill_lv';
insert into public.students (teacher_id, full_name)
  select pg_temp.u(x), 'Aluno existente ' || x from unnest(array['ol','ng','ne','tr','tx','pa','lc','lv','ex','nr','sa']) x;
-- dados de outro professor (pa) para os testes de isolamento
insert into public.students (id, teacher_id, full_name) values ('00000000-0000-0000-0000-00000000aaa1', pg_temp.u('pa'), 'Aluno da Paula');
insert into storage.objects (bucket_id, name, owner) values ('contracts', pg_temp.u('pa') || '/contrato.pdf', pg_temp.u('pa'));
insert into public.interactive_games (teacher_id, kind, title) values (pg_temp.u('pa'), 'quiz', 'Jogo da Paula');
\o

\echo '--- 1. Portão de acesso por situação (o que a tela usa para bloquear as rotas pagas)'
select pg_temp.expect(pg_temp.gate('ng') = 'subscription_required' and pg_temp.gate('ne') = 'subscription_required',
  'Nova Google e nova e-mail sem assinatura: subscription_required');
select pg_temp.expect(pg_temp.gate('tr') = 'trial' and pg_temp.gate('pa') = 'ok', 'Teste confirmado e assinante: liberados');
select pg_temp.expect(pg_temp.gate('tx') = 'subscription_required', 'Teste vencido: subscription_required');
select pg_temp.expect(pg_temp.gate('lc') = 'subscription_required' and pg_temp.gate('lv') = 'subscription_required',
  'Pagou e cancelou / pagou e venceu: subscription_required');
select pg_temp.expect(pg_temp.gate('nr') = 'subscription_required',
  'A2: conta nova sem linha de plano NÃO fica liberada (antes: ok por fail open)');
select pg_temp.expect(pg_temp.gate('ol') = 'ok' and pg_temp.gate('ex') = 'ok' and pg_temp.gate('sa') = 'ok',
  'Antiga, convidada isenta e super_admin: ok (exceções legítimas preservadas)');

\echo '--- 2-3. Chamadas diretas à API: gravações diretas pela API (inserir, alterar, apagar, jogos, Storage)'
select pg_temp.expect(pg_temp.writes_blocked('ng') and pg_temp.writes_blocked('ne'), 'Novas sem assinatura: todas as gravações recusadas (42501)');
select pg_temp.expect(pg_temp.writes_blocked('tx'), 'Teste vencido: gravações recusadas');
select pg_temp.expect(pg_temp.writes_blocked('lc'), 'A1: pagou e cancelou: gravações recusadas no banco (antes: aceitas)');
select pg_temp.expect(pg_temp.writes_blocked('lv'), 'A1: pagou e venceu: gravações recusadas no banco (antes: aceitas)');
select pg_temp.expect(pg_temp.writes_blocked('nr'), 'A2: sem linha de plano: gravações recusadas');
select pg_temp.expect(pg_temp.writes_ok('tr') and pg_temp.writes_ok('pa'), 'Teste confirmado e assinante: gravações liberadas');
select pg_temp.expect(pg_temp.writes_ok('ol') and pg_temp.writes_ok('ex') and pg_temp.writes_ok('sa'),
  'Antiga, isenta e super_admin: gravações liberadas');
select pg_temp.expect((select count(*) from public.students where teacher_id = pg_temp.u('pa')) >= 1,
  'Nada é apagado por causa do bloqueio');

\echo '--- 3. Leitura de conteúdo pago sem assinatura'
select pg_temp.expect(pg_temp.read_as(pg_temp.u('ng'), $$select public.assert_library_resource_access('premium-x')$$) like '42501:%LIBRARY_PREMIUM_REQUIRED%'
  or pg_temp.read_as(pg_temp.u('ng'), $$select public.assert_library_resource_access('premium-x')$$) = 'free',
  'Biblioteca: recurso Pro recusado (o conteúdo em si só sai pelo servidor, que também checa o portão)');
select pg_temp.expect(not public.can_access_academy(pg_temp.u('ng')) and not public.can_access_academy(pg_temp.u('lc')),
  'Academy: sem acesso para nova sem assinatura e para quem cancelou');
select pg_temp.expect(pg_temp.read_as(pg_temp.u('ng'), $$select public.placement_access_allowed()::text$$) = 'false'
  and pg_temp.read_as(pg_temp.u('lv'), $$select public.placement_access_allowed()::text$$) = 'false',
  'Placement (Pro): negado para nova sem assinatura e para quem venceu');
select pg_temp.expect(pg_temp.read_as(pg_temp.u('ng'), $$select count(*)::text from public.placement_templates$$) in ('0')
  or pg_temp.read_as(pg_temp.u('ng'), $$select count(*)::text from public.placement_templates$$) like '42501:%',
  'Placement: nenhum modelo legível sem Pro');

\echo '--- 4. Manipulação do status de assinatura pelo cliente'
select pg_temp.expect(pg_temp.denied(pg_temp.run_as('authenticated', pg_temp.u('ng'),
    $$update public.teacher_subscriptions set plan = 'pro', access_source = 'manual' where teacher_id = auth.uid()$$)),
  'Professor não altera o próprio plano');
select pg_temp.expect(pg_temp.denied(pg_temp.run_as('authenticated', pg_temp.u('ng'),
    $$update public.teacher_subscriptions set subscription_exempt = true, requires_subscription = false where teacher_id = auth.uid()$$)),
  'Professor não se isenta nem desmarca a exigência');
select pg_temp.expect(pg_temp.denied(pg_temp.run_as('authenticated', pg_temp.u('ng'),
    $$insert into public.teacher_subscriptions (teacher_id, plan) values (gen_random_uuid(), 'pro')$$))
  and pg_temp.denied(pg_temp.run_as('authenticated', pg_temp.u('ng'),
    $$delete from public.teacher_subscriptions where teacher_id = auth.uid()$$)),
  'Professor não cria nem apaga linhas de plano');
select pg_temp.expect(pg_temp.denied(pg_temp.run_as('authenticated', pg_temp.u('ng'),
    $$update public.billing_settings set require_subscription_since = null, enforce_write_block = false$$)),
  'Professor não altera o corte nem os interruptores');
select pg_temp.expect(pg_temp.denied(pg_temp.run_as('authenticated', pg_temp.u('ng'),
    $$insert into public.user_roles (user_id, role) values (auth.uid(), 'super_admin')$$)),
  'Professor não se promove a super_admin');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('ng'), $$select public.set_teacher_plan(auth.uid(), 'pro')$$) like '%ADMIN_ONLY%',
  'set_teacher_plan recusa quem não é super_admin');
select pg_temp.expect(pg_temp.gate('ng') = 'subscription_required', 'Depois das tentativas, a conta segue bloqueada');

\echo '--- 5. Falsificação de confirmação de pagamento ou de teste grátis'
select pg_temp.expect(pg_temp.denied(pg_temp.run_as('authenticated', pg_temp.u('ng'),
    $$insert into public.billing_subscriptions (teacher_id, provider_checkout_id, status, method) values (auth.uid(), 'fake', 'active', 'CARD')$$)),
  'Professor não cria assinatura "active"');
select pg_temp.expect(pg_temp.denied(pg_temp.run_as('authenticated', pg_temp.u('lc'),
    $$update public.billing_subscriptions set status = 'active', current_period_end = now() + interval '1 year' where teacher_id = auth.uid()$$)),
  'Professor não reativa nem estende a própria assinatura');
select pg_temp.expect(pg_temp.denied(pg_temp.run_as('authenticated', pg_temp.u('ng'),
    $$insert into public.billing_events (event_id, event_type) values ('fake', 'subscription.trial_started')$$)),
  'Professor não grava eventos de webhook');
select pg_temp.expect(pg_temp.denied(pg_temp.run_as('authenticated', pg_temp.u('ng'),
    $$select public.billing_apply_event('{"event_id":"x","event_type":"subscription.trial_started"}'::jsonb)$$))
  and pg_temp.denied(pg_temp.run_as('anon', null,
    $$select public.billing_apply_event('{"event_id":"x","event_type":"subscription.trial_started"}'::jsonb)$$)),
  'billing_apply_event (só o webhook verificado) recusado para authenticated e anon');
select pg_temp.expect(pg_temp.denied(pg_temp.run_as('authenticated', pg_temp.u('ng'),
    $$select public.billing_register_checkout(auth.uid(), 'x', null, 'CARD', 0, false, true)$$))
  and pg_temp.denied(pg_temp.run_as('authenticated', pg_temp.u('ng'),
    $$select public.billing_claim_checkout(auth.uid(), false, 'CARD', true, 8900)$$)),
  'Registro e reserva de checkout recusados ao cliente (só o servidor com service_role)');
select pg_temp.expect(pg_temp.gate('ng') = 'subscription_required' and not public.teacher_has_pro_access(pg_temp.u('ng')),
  'Sem confirmação real, nada concede acesso');

\echo '--- 7. Sessões antigas: o banco decide a cada chamada (o JWT não carrega plano)'
\o /dev/null
update public.billing_subscriptions set trial_ends_at = now() - interval '1 minute' where provider_checkout_id = 'bill_tr';
\o
select pg_temp.expect(pg_temp.gate('tr') = 'subscription_required' and pg_temp.writes_blocked('tr'),
  'Teste que acabou de vencer: o mesmo token já não grava');
\o /dev/null
select pg_temp.trial('ng');
\o
select pg_temp.expect(pg_temp.gate('ng') = 'trial' and pg_temp.writes_ok('ng'),
  'Teste confirmado pelo webhook: liberado na hora, sem novo login');

\echo '--- 8. Dados de outros professores'
select pg_temp.expect(pg_temp.read_as(pg_temp.u('ol'), format('select count(*)::text from public.students where teacher_id = %L::uuid', pg_temp.u('pa'))) = '0'
  and pg_temp.read_as(pg_temp.u('ol'), $$select count(*)::text from public.interactive_games where teacher_id <> auth.uid()$$) = '0',
  'Leitura de alunos e jogos de outro professor: nada visível');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('ol'),
    $$update public.students set full_name = 'invadido' where id = '00000000-0000-0000-0000-00000000aaa1'$$) = 'ok'
  and (select full_name from public.students where id = '00000000-0000-0000-0000-00000000aaa1') = 'Aluno da Paula',
  'Alterar aluno de outro professor: nenhuma linha afetada');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('ol'),
    $$delete from public.students where id = '00000000-0000-0000-0000-00000000aaa1'$$) = 'ok'
  and exists (select 1 from public.students where id = '00000000-0000-0000-0000-00000000aaa1'),
  'Apagar aluno de outro professor: nenhuma linha afetada');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('ol'),
    format('insert into public.students (teacher_id, full_name) values (%L, %L)', pg_temp.u('pa'), 'intruso')) like '42501:%',
  'Criar aluno em nome de outro professor: recusado pelo RLS');

\echo '--- 10. Storage'
select pg_temp.expect(pg_temp.read_as(pg_temp.u('ol'), $$select count(*)::text from storage.objects where bucket_id = 'contracts' and owner <> auth.uid()$$) = '0',
  'Arquivo privado de outro professor: invisível');
select pg_temp.expect(pg_temp.denied(pg_temp.w_file('lc')) and pg_temp.denied(pg_temp.w_file('nr')),
  'Upload em bucket protegido: recusado para conta bloqueada');

\echo '--- 9. Funções SECURITY DEFINER expostas: inventário fechado'
-- Toda função SECURITY DEFINER de public executável por anon/authenticated precisa estar nesta
-- lista (revisada: checa auth.uid()/papel ou só projeta dados públicos). Função nova = revisar e incluir.
with allowed(name, why) as (values
  ('accept_legal_documents', 'aceite do próprio usuário; versões conferidas no banco'),
  ('acknowledge_plan_upgrade', 'marca a comemoração do próprio plano'),
  ('app_write_allowed', 'o próprio portão de gravação'),
  ('assert_library_resource_access', 'classifica o recurso; Pro exige acesso efetivo'),
  ('bloom_read_allowed', 'o próprio portão de leitura (20261223120000): só o booleano do próprio usuário'),
  ('bloom_event_belongs_to_teacher', 'checagem de posse usada pelas políticas'),
  ('bloom_onboarding_initial_setup', 'onboarding: só a primeira configuração, linhas do próprio usuário'),
  ('bloom_student_activity_delete_guard', 'gatilho'),
  ('bloom_student_activity_guard', 'gatilho'),
  ('bloom_student_assignment_guard', 'gatilho'),
  ('bloom_student_in_event', 'checagem de posse usada pelas políticas'),
  ('bloom_student_publication_guard', 'gatilho'),
  ('bloom_student_question_guard', 'gatilho'),
  ('can_access_academy', 'informativo; acesso efetivo'),
  ('has_role', 'informativo'),
  ('interactive_game_check', 'link público: correção com sessão e limites'),
  ('interactive_game_public', 'link público: projeção sem gabarito'),
  ('interactive_game_start', 'link público: sessão com limites'),
  ('list_admin_teachers', 'exige super_admin'),
  ('my_access_gate', 'portão do próprio usuário'),
  ('my_billing_access', 'acesso do próprio usuário'),
  ('my_legal_status', 'aceite do próprio usuário'),
  ('placement_access_allowed', 'Pro efetivo'),
  ('placement_template_readable', 'checagem usada pelas políticas'),
  ('placement_template_writable', 'checagem usada pelas políticas'),
  ('set_library_resource_access', 'exige super_admin'),
  ('set_teacher_plan', 'exige super_admin'),
  ('student_portal_available', 'informativo'),
  ('student_portal_grade_submission', 'professor dono; gravações passam pelo bloqueio'),
  ('student_portal_issue_code', 'professor dono; gravações passam pelo bloqueio'),
  ('student_portal_set_access', 'professor dono; gravações passam pelo bloqueio'),
  ('student_portal_teacher_progress', 'leitura dos próprios alunos')),
fixtures(name) as (values  -- funções simuladas de tests/sql/bloom_student_portal.setup.sql
  ('community_feed_demo'), ('finance_summary_demo'), ('handle_new_profile_plan'), ('handle_new_user'),
  ('public_waitlist_demo'), ('search_teachers_demo'), ('test_definer_add_student'), ('workspace_projects_demo')),
exposed as (
  select distinct p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef
     and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')))
select pg_temp.expect(not exists (select 1 from exposed e where e.name not in (select name from allowed) and e.name not in (select name from fixtures)),
  'Nenhuma função SECURITY DEFINER exposta fora do inventário revisado'
  || coalesce(' — revisar: ' || (select string_agg(e.name, ', ') from exposed e
       where e.name not in (select name from allowed) and e.name not in (select name from fixtures)), ''));
select pg_temp.expect(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'billing\_%' and p.prosecdef
      and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))),
  'Nenhuma função de cobrança SECURITY DEFINER executável pelo cliente');
select pg_temp.expect(not exists (select 1 from information_schema.role_table_grants
    where table_schema = 'public' and grantee in ('anon', 'authenticated', 'PUBLIC')
      and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
      and table_name in ('teacher_subscriptions', 'billing_subscriptions', 'billing_events', 'billing_settings',
                         'user_roles', 'legal_acceptances', 'legal_settings', 'bloom_write_gate_exemptions'))
  and not exists (select 1 from information_schema.column_privileges
    where table_schema = 'public' and grantee in ('anon', 'authenticated', 'PUBLIC') and privilege_type in ('INSERT', 'UPDATE')
      and table_name in ('teacher_subscriptions', 'billing_subscriptions', 'billing_events', 'billing_settings', 'user_roles', 'legal_acceptances')),
  'Tabelas de cobrança, papéis e aceite: nenhum grant de escrita para o cliente');
select pg_temp.expect(not exists (select 1 from information_schema.role_table_grants
    where table_schema = 'public' and grantee in ('anon', 'PUBLIC') and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')),
  'anon não grava em nenhuma tabela de public');
select pg_temp.expect((select count(*) from public.bloom_write_gate_exemptions e
    where to_regclass('public.' || e.table_name) is not null
      and (has_table_privilege('authenticated', 'public.' || e.table_name, 'insert')
           or has_table_privilege('authenticated', 'public.' || e.table_name, 'delete'))
      and e.table_name not in ('profiles', 'settings', 'onboarding', 'attendance_records', 'lesson_plan_documents')) = 0,
  'Tabelas isentas graváveis pelo cliente: só perfil, configurações e onboarding (+ tabelas simuladas do teste)');

\echo '--- Onboarding e exceções legítimas continuam funcionando'
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('ne'), $$update public.profiles set full_name = 'Nova' where id = auth.uid()$$) = 'ok',
  'Conta bloqueada edita o próprio perfil');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('ne'),
    $$select public.bloom_onboarding_initial_setup(jsonb_build_array(jsonb_build_object('name', 'Mensal', 'price', 400)), 2000, '[]'::jsonb)$$) = 'ok',
  'RPC de configuração inicial do onboarding aceito para a conta bloqueada');
select pg_temp.expect((select count(*) from public.packages where teacher_id = pg_temp.u('ne')) = 1,
  'Configuração inicial do onboarding pelo RPC continua funcionando para a conta bloqueada');
