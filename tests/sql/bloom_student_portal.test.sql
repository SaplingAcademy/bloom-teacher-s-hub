-- ============================================================================
-- TESTES LOCAIS — Bloom Student (20261208120000)
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Rode com tests/sql/bloom_student_portal.run.sh. Cada linha deve começar com OK.
-- ============================================================================
\set QUIET on
set client_min_messages = warning;
\pset tuples_only on
\pset format unaligned

create function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
create function pg_temp.u(p text) returns text language sql as $$
  select '00000000-0000-0000-0000-0000000000' || p $$;
-- JWT simulado: professor → role authenticated; aluno → role bloom_student + app_metadata.
create function pg_temp.claims(p_uid text, p_student boolean) returns text language sql as $$
  select json_build_object('sub', pg_temp.u(p_uid), 'role', case when p_student then 'bloom_student' else 'authenticated' end,
    'app_metadata', case when p_student then json_build_object('provider', 'email', 'bloom_account', 'student')
                         else json_build_object('provider', 'email') end)::text $$;
-- Executa como o PostgREST faria (SET ROLE para o claim role do JWT simulado).
-- Devolve o 1º valor, 'ok' ou 'SQLSTATE:mensagem'.
create function pg_temp.val(p_uid text, p_student boolean, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', pg_temp.claims(p_uid, p_student), true);
  perform set_config('request.jwt.claim.sub', pg_temp.u(p_uid), true);
  perform set_config('role', case when p_student then 'bloom_student' else 'authenticated' end, true);
  if p_sql ~* '^\s*(insert|update|delete)' and p_sql !~* '\mreturning\M' then execute p_sql; else execute p_sql into v; end if;
  perform set_config('role', 'none', true);
  return coalesce(v, 'ok');
exception when others then
  return sqlstate || ':' || sqlerrm;
end $$;
-- Execução com papel e JWT arbitrários (cenários de configuração errada ou JWT incompleto).
create function pg_temp.raw(p_role text, p_claims jsonb, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', p_claims::text, true);
  perform set_config('request.jwt.claim.sub', coalesce(p_claims ->> 'sub', ''), true);
  perform set_config('role', p_role, true);
  if p_sql ~* '^\s*(insert|update|delete)' and p_sql !~* '\mreturning\M' then execute p_sql; else execute p_sql into v; end if;
  perform set_config('role', 'none', true);
  return coalesce(v, 'ok');
exception when others then
  return sqlstate || ':' || sqlerrm;
end $$;
-- Backend com service role (sem usuário).
create function pg_temp.svc(p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('role', 'service_role', true);
  if p_sql ~* '^\s*(insert|update|delete)' and p_sql !~* '\mreturning\M' then execute p_sql; else execute p_sql into v; end if;
  perform set_config('role', 'none', true);
  return coalesce(v, 'ok');
exception when others then
  return sqlstate || ':' || sqlerrm;
end $$;
-- Simula o GoTrue (admin createUser): INSERT em auth.users e só depois grava app_metadata e role
-- (pior caso para as guardas de identidade).
create function pg_temp.gotrue_create(p_id text, p_email text, p_account text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  insert into auth.users (id, email, raw_app_meta_data) values (pg_temp.u(p_id)::uuid, p_email, '{"provider":"email","providers":["email"]}');
  update auth.users set raw_app_meta_data = raw_app_meta_data
         || jsonb_build_object('bloom_account', 'student', 'student_portal_account_id', p_account),
         role = 'bloom_student'
   where id = pg_temp.u(p_id)::uuid;
  return 'ok';
exception when others then
  return sqlstate || ':' || sqlerrm;
end $$;
create function pg_temp.h(p_code text) returns text language sql as $$
  select encode(sha256(convert_to(p_code, 'UTF8')), 'hex') $$;
create function pg_temp.has_trace(p_uid text) returns boolean language sql as $$
  select exists (select 1 from public.profiles where id = pg_temp.u(p_uid)::uuid)
      or exists (select 1 from public.settings where user_id = pg_temp.u(p_uid)::uuid)
      or exists (select 1 from public.teacher_subscriptions where teacher_id = pg_temp.u(p_uid)::uuid)
      or exists (select 1 from public.user_roles where user_id = pg_temp.u(p_uid)::uuid) $$;

\echo '--- Aplicação'
select pg_temp.expect(not exists (select 1 from public.zz_snapshot s where s.h is distinct from case s.t
    when 'profiles' then (select md5(string_agg(x::text, '|' order by x.id)) from public.profiles x)
    when 'teacher_subscriptions' then (select md5(string_agg(x::text, '|' order by x.teacher_id)) from public.teacher_subscriptions x)
    when 'students' then (select md5(string_agg(x::text, '|' order by x.id)) from public.students x)
    when 'calendar_events' then (select md5(string_agg(x::text, '|' order by x.id)) from public.calendar_events x)
    when 'lesson_plans' then (select md5(string_agg(x::text, '|' order by x.id)) from public.lesson_plans x) end),
  'Migration (aplicada duas vezes) não alterou perfis, planos, alunos, agenda nem planos de aula');
select pg_temp.expect((select not enabled from public.student_portal_settings), 'Portal nasce desligado');
select pg_temp.expect(not exists (select 1 from public.bloom_student_isolation_status() where status <> 'ok'), 'Isolamento completo em todas as tabelas de public');
select pg_temp.expect((select count(*) = 4 from pg_trigger where tgname = 'aaa_bloom_student_identity_guard'
    and tgrelid in ('public.profiles'::regclass, 'public.settings'::regclass, 'public.teacher_subscriptions'::regclass, 'public.user_roles'::regclass)),
  'Guardas de identidade em profiles, teacher_subscriptions, user_roles e na tabela gravada pelo cadastro (settings)');
select pg_temp.expect(not exists (select 1 from public.bloom_write_gate_unclassified() where table_name like 'student%' or table_name like 'bloom_student%'), 'Bloqueio por assinatura: tabelas novas classificadas');
select pg_temp.expect(exists (select 1 from pg_policy where polname = 'bloom_student_deny' and polrelid = 'public.students'::regclass)
  and not exists (select 1 from pg_policy where polname = 'bloom_student_deny' and polrelid = 'public.workspace_notes'::regclass)
  and exists (select 1 from pg_trigger where tgname = 'bloom_student_write_block' and tgrelid = 'public.workspace_notes'::regclass),
  'Workspace sem RESTRICTIVE nova (pré-checagem própria), mas com bloqueio de gravação');

\echo '--- Códigos de acesso (professor)'
select pg_temp.expect(pg_temp.val('a1', false, $$select public.student_portal_available()::text$$) = 'true'
  and pg_temp.val('b1', false, $$select public.student_portal_available()::text$$) = 'false',
  'Disponibilidade: super_admin sim, professora comum não (portal desligado)');
select pg_temp.expect(pg_temp.val('b1', false, $$select code from public.student_portal_issue_code('00000000-0000-0000-0000-00000000005c', 'sara@aluno.test')$$) like '42501:portal_disabled%',
  'Portal desligado: professora comum não emite acesso');
select pg_temp.expect(pg_temp.val('a1', false, $$select code from public.student_portal_issue_code('00000000-0000-0000-0000-00000000005c', 'x@aluno.test')$$) like '42501:student_not_found%',
  'Não emite acesso para aluno de outra professora (ID adulterado)');
select pg_temp.expect(pg_temp.val('a1', false, $$select code from public.student_portal_issue_code('00000000-0000-0000-0000-00000000005a', 'nao-e-email')$$) like '22023:invalid_email%',
  'E-mail inválido recusado');
select pg_temp.val('a1', false, $$select code from public.student_portal_issue_code('00000000-0000-0000-0000-00000000005a', ' Sofia@Aluno.test ')$$) as code_s1 \gset
select pg_temp.expect(:'code_s1' ~ '^[0-9a-f]{64}$', 'super_admin emite código individual (64 hex, ~244 bits aleatórios)');
select pg_temp.expect((select code_hash = pg_temp.h(:'code_s1') and email = 'sofia@aluno.test' and status = 'invited' and code_purpose = 'activate'
    from public.student_portal_accounts where student_id = '00000000-0000-0000-0000-00000000005a'),
  'Só o sha256 do código é salvo; e-mail normalizado; conta convidada');
select pg_temp.expect(pg_temp.val('a1', false, $$select code from public.student_portal_issue_code('00000000-0000-0000-0000-00000000005a', 'sofia@aluno.test')$$) like '42501:too_many_requests%',
  'Reemissão imediata limitada');
select pg_temp.expect(pg_temp.val('a1', false, $$select code from public.student_portal_issue_code('00000000-0000-0000-0000-00000000005b', 'sofia@aluno.test')$$) like '23505:email_in_use%',
  'E-mail de outro aluno recusado');
select pg_temp.expect(pg_temp.val('a1', false, $$select string_agg(column_name, ',') from information_schema.column_privileges
    where table_name = 'student_portal_accounts' and grantee = 'authenticated' and column_name = 'code_hash'$$) = 'ok'
  and pg_temp.val('a1', false, $$select count(*)::text from public.student_portal_accounts$$) = '1'
  and pg_temp.val('a1', false, $$select code_hash from public.student_portal_accounts$$) like '42501:%',
  'Professora lê a conta do próprio aluno, mas não o code_hash');
select pg_temp.expect(pg_temp.val('b1', false, $$select count(*)::text from public.student_portal_accounts$$) = '0', 'Outra professora não vê a conta');
select pg_temp.expect(pg_temp.val('a1', false, $$update public.student_portal_accounts set status = 'active'$$) like '42501:%',
  'Professora não altera a conta diretamente (só por RPC)');
update public.student_portal_accounts set last_code_issued_at = now() - interval '1 minute';
select pg_temp.val('a1', false, $$select code from public.student_portal_issue_code('00000000-0000-0000-0000-00000000005b', 'saulo@aluno.test')$$) as code_s2 \gset
select id as acc_s1 from public.student_portal_accounts where student_id = '00000000-0000-0000-0000-00000000005a' \gset
select id as acc_s2 from public.student_portal_accounts where student_id = '00000000-0000-0000-0000-00000000005b' \gset

\echo '--- Ativação (backend com service role)'
select pg_temp.expect(pg_temp.val('a1', false, format('select email from public.student_portal_claim_code(%L)', pg_temp.h(:'code_s1'))) like '42501:%',
  'Usuário autenticado não executa as RPCs de ativação');
select pg_temp.expect(pg_temp.svc(format('select email from public.student_portal_claim_code(%L)', pg_temp.h('codigo-errado'))) like '42501:invalid_code%',
  'Código errado recusado');
select pg_temp.expect(pg_temp.svc(format('select email || purpose from public.student_portal_claim_code(%L)', pg_temp.h(:'code_s1'))) = 'sofia@aluno.testactivate',
  'Código válido reserva a ativação');
select pg_temp.expect(pg_temp.gotrue_create('f1', 'sofia@aluno.test', :'acc_s1') = 'ok', 'Criação do usuário (GoTrue) não falha');
select pg_temp.expect(not pg_temp.has_trace('f1'),
  'Usuário do aluno NÃO ganha perfil, configurações, plano (teacher_subscriptions) nem papel de professor');
select pg_temp.expect(pg_temp.svc(format('select public.student_portal_finish_activation(%L, %L)::text', pg_temp.h(:'code_s1'), pg_temp.u('a1'))) like '42501:activation_mismatch%',
  'Conclusão com outro usuário recusada');
update auth.users set role = 'authenticated' where id = pg_temp.u('f1')::uuid;
select pg_temp.expect(pg_temp.svc(format('select public.student_portal_finish_activation(%L, %L)::text', pg_temp.h(:'code_s1'), pg_temp.u('f1'))) like '42501:activation_mismatch%',
  'Usuário criado sem o papel bloom_student (role do JWT) não é ativado');
update auth.users set role = 'bloom_student' where id = pg_temp.u('f1')::uuid;
select pg_temp.expect(pg_temp.svc(format('select public.student_portal_finish_activation(%L, %L)::text', pg_temp.h(:'code_s1'), pg_temp.u('f1'))) = :'acc_s1',
  'Ativação concluída para o usuário esperado');
select pg_temp.expect((select status = 'active' and user_id = pg_temp.u('f1')::uuid and code_hash is null and provisioning_until is null
    from public.student_portal_accounts where id = :'acc_s1'), 'Conta ativa, código consumido, reserva liberada');
select pg_temp.expect(pg_temp.svc(format('select email from public.student_portal_claim_code(%L)', pg_temp.h(:'code_s1'))) like '42501:invalid_code%',
  'Código não pode ser reutilizado');
-- s2: rastro inesperado em public → ativação falha (fail-closed)
select pg_temp.svc(format('select email from public.student_portal_claim_code(%L)', pg_temp.h(:'code_s2'))) as ignore \gset
select pg_temp.gotrue_create('f2', 'saulo@aluno.test', :'acc_s2') as ignore \gset
insert into public.zz_misc (teacher_id) values (pg_temp.u('f2')::uuid);
select pg_temp.expect(pg_temp.svc(format('select public.student_portal_finish_activation(%L, %L)::text', pg_temp.h(:'code_s2'), pg_temp.u('f2'))) like '42501:activation_footprint%',
  'Usuário com qualquer rastro em public não é ativado (o backend apaga o usuário)');
delete from public.zz_misc; delete from auth.users where id = pg_temp.u('f2')::uuid;
select pg_temp.svc(format('select email from public.student_portal_claim_code(%L)', pg_temp.h(:'code_s2'))) as ignore \gset
select pg_temp.gotrue_create('f2', 'saulo@aluno.test', :'acc_s2') as ignore \gset
select pg_temp.expect(pg_temp.svc(format('select public.student_portal_finish_activation(%L, %L)::text', pg_temp.h(:'code_s2'), pg_temp.u('f2'))) = :'acc_s2',
  'Nova tentativa com o mesmo código (ainda válido) ativa o segundo aluno');
-- e-mail que já é de uma conta do Bloom não é reservado
update public.student_portal_settings set enabled = true;
select pg_temp.val('b1', false, $$select code from public.student_portal_issue_code('00000000-0000-0000-0000-00000000005c', 'ana@prof.test')$$) as code_s3 \gset
select pg_temp.expect(:'code_s3' ~ '^[0-9a-f]{64}$', 'Portal ligado: professora comum emite acesso');
select pg_temp.expect(pg_temp.svc(format('select email from public.student_portal_claim_code(%L)', pg_temp.h(:'code_s3'))) like '42501:email_unavailable%'
  and (select provisioning_until is null from public.student_portal_accounts where student_id = '00000000-0000-0000-0000-00000000005c'),
  'E-mail de conta existente não é reservado (a guarda nunca atinge uma professora)');
update public.student_portal_settings set enabled = false;
-- cadastro normal de professora continua igual
insert into auth.users (id, email) values (pg_temp.u('99')::uuid, 'nova@prof.test');
select pg_temp.expect(pg_temp.has_trace('99') and exists (select 1 from public.teacher_subscriptions where teacher_id = pg_temp.u('99')::uuid),
  'Cadastro de professora continua criando perfil, configurações e plano');

\echo '--- 1. Professor acessa os próprios dados (nada mudou para professores)'
select pg_temp.expect(pg_temp.val('a1', false, $$select count(*)::text from public.invoices$$) = '2'
  and pg_temp.val('b1', false, $$select count(*)::text from public.invoices$$) = '0'
  and pg_temp.val('a1', false, $$select public.finance_summary_demo()::text$$) = '33000',
  'Financeiro: professora lê as próprias faturas e o resumo; outra professora não vê');
select pg_temp.expect(pg_temp.val('a1', false, $$select count(*)::text from public.students$$) = '2'
  and pg_temp.val('a1', false, $$select count(*)::text from public.calendar_events$$) = '4'
  and pg_temp.val('a1', false, $$select count(*)::text from public.workspace_projects$$) = '1',
  'Alunos, agenda e Workspace da professora continuam legíveis');
select pg_temp.expect(pg_temp.val('b1', false, $$select string_agg(x, ',') from public.search_teachers_demo('a') x$$) like '%ana%'
  and pg_temp.val('b1', false, $$select string_agg(x, '|') from public.community_feed_demo() x$$) = 'Post da Ana|Post da Bia'
  and pg_temp.val('b1', false, $$select count(*)::text from public.teacher_directory_demo$$) <> '0'
  and pg_temp.val('a1', false, $$select gate from public.my_access_gate()$$) not like '42501%',
  'Diretório, comunidade, view e portão de acesso seguem funcionando para professoras');
select pg_temp.expect(pg_temp.raw('anon', '{"role":"anon"}', $$select public.public_waitlist_demo()$$) = 'ok'
  and pg_temp.raw('anon', '{"role":"anon"}', $$select count(*)::text from public.search_teachers_demo('zzz')$$) = '0',
  'anon mantém o que já executava (RPC pública e as que eram de PUBLIC)');
select pg_temp.expect((select count(*) from public.bloom_student_public_execute_backup where function_signature like '%search_teachers_demo%') = 1
  and has_function_privilege('authenticated', 'public.search_teachers_demo(text)', 'EXECUTE')
  and has_function_privilege('service_role', 'public.search_teachers_demo(text)', 'EXECUTE'),
  'RPC que era de PUBLIC: registrada para rollback e concedida explicitamente aos papéis existentes');

\echo '--- 4. Aluno tenta acessar comunidade, Workspace, Financeiro e dados internos'
select pg_temp.expect(bool_and(pg_temp.val('f1', true, format('select count(*)::text from %s', t)) like '42501:permission denied%'),
  'Aluno não lê NENHUMA tabela/view do Teacher''s Hub (permission denied): ' || string_agg(t, ', '))
  from unnest(array['public.students', 'public.classes', 'public.class_members', 'public.calendar_events', 'public.lesson_plans',
    'public.profiles', 'public.settings', 'public.teacher_subscriptions', 'public.user_roles', 'public.billing_subscriptions',
    'public.billing_settings', 'public.community_posts', 'public.workspace_projects', 'public.workspace_notes', 'public.invoices',
    'public.teacher_directory_demo', 'public.student_portal_accounts', 'public.student_activities', 'public.student_activity_questions',
    'public.student_activity_submissions', 'public.student_lesson_publications', 'public.student_library_items', 'storage.objects']) t;
select pg_temp.expect(pg_temp.val('f1', true, $$insert into public.students (teacher_id, full_name) values (auth.uid(), 'x')$$) like '42501:%'
  and pg_temp.val('f1', true, $$insert into public.profiles (id) values (auth.uid())$$) like '42501:%'
  and pg_temp.val('f1', true, $$insert into public.workspace_notes (body) values ('x')$$) like '42501:%'
  and pg_temp.val('f1', true, $$insert into public.community_posts (body) values ('x')$$) like '42501:%'
  and pg_temp.val('f1', true, $$insert into storage.objects (bucket_id, name, owner) values ('resources', 'x', auth.uid())$$) like '42501:%',
  'Aluno não grava em tabelas, comunidade, Workspace nem Storage');
select pg_temp.expect(pg_temp.val('f1', true, $$select string_agg(x, ',') from public.search_teachers_demo('a') x$$) like '42501:permission denied%'
  and pg_temp.val('f1', true, $$select string_agg(x, ',') from public.community_feed_demo() x$$) like '42501:permission denied%'
  and pg_temp.val('f1', true, $$select string_agg(x, ',') from public.workspace_projects_demo() x$$) like '42501:permission denied%'
  and pg_temp.val('f1', true, $$select public.finance_summary_demo()::text$$) like '42501:permission denied%'
  and pg_temp.val('f1', true, $$select public.public_waitlist_demo()$$) like '42501:permission denied%',
  'Aluno não executa RPCs de diretório, comunidade, Workspace, financeiro nem as públicas de anon');

\echo '--- 5. Aluno tenta executar RPCs exclusivas de professores, cobrança e admin'
select pg_temp.expect(pg_temp.val('f1', true, $$select count(*)::text from public.list_admin_teachers()$$) like '42501:permission denied%'
  and pg_temp.val('f1', true, $$select gate from public.my_access_gate()$$) like '42501:permission denied%'
  and pg_temp.val('f1', true, $$select public.set_teacher_plan(auth.uid(), 'pro')::text$$) like '42501:permission denied%'
  and pg_temp.val('f1', true, $$select public.test_definer_add_student('x')::text$$) like '42501:permission denied%',
  'Admin, portão de cobrança, troca de plano e RPC antiga que grava: permission denied');
select pg_temp.expect(pg_temp.val('f1', true, $$select code from public.student_portal_issue_code('00000000-0000-0000-0000-00000000005a', 'a@b.co')$$) like '42501:permission denied%'
  and pg_temp.val('f1', true, $$select public.student_portal_set_access('00000000-0000-0000-0000-00000000005a', true)$$) like '42501:permission denied%'
  and pg_temp.val('f1', true, $$select public.student_portal_available()::text$$) like '42501:permission denied%'
  and pg_temp.val('f1', true, $$select public.student_portal_grade_submission(gen_random_uuid(), '{}', 'x', true)::text$$) like '42501:permission denied%'
  and pg_temp.val('f1', true, $$select email from public.student_portal_claim_code('x')$$) like '42501:permission denied%'
  and pg_temp.val('f1', true, $$select count(*)::text from public.bloom_student_footprint(auth.uid())$$) like '42501:permission denied%',
  'RPCs do professor e do backend do portal: permission denied para o aluno');
select pg_temp.expect(not exists (select 1 from public.bloom_student_exposure()), 'Catálogo: o papel do aluno não alcança nenhuma tabela, view, sequência ou RPC SECURITY DEFINER fora do permitido');
select pg_temp.expect((select string_agg(p.proname, ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and has_function_privilege('bloom_student', p.oid, 'EXECUTE')
      and p.prorettype <> 'trigger'::regtype)
  = 'student_portal_activities,student_portal_activity,student_portal_lessons,student_portal_library,student_portal_me,student_portal_progress,student_portal_save_answers,student_portal_submit',
  'O aluno executa exatamente as 8 RPCs do portal');
select pg_temp.expect(not has_function_privilege('authenticated', 'public.student_portal_me()', 'EXECUTE')
  and not has_function_privilege('anon', 'public.student_portal_me()', 'EXECUTE')
  and pg_has_role('authenticator', 'bloom_student', 'MEMBER')
  and not exists (select 1 from pg_auth_members m where m.member = 'bloom_student'::regrole)
  and (select not (rolcanlogin or rolsuper or rolbypassrls or rolcreaterole) from pg_roles where rolname = 'bloom_student'),
  'Papel bloom_student: sem login, sem atributos, sem herança; só o PostgREST (authenticator) assume; RPCs do aluno fora de authenticated/anon');
select pg_temp.expect(pg_temp.val('a1', false, $$select public.student_portal_me()::text$$) like '42501:permission denied%',
  'Professora não executa RPCs do aluno');
-- Defesa em profundidade: JWT de aluno que chegasse com o papel authenticated
select pg_temp.expect(pg_temp.raw('authenticated', jsonb_build_object('sub', pg_temp.u('f1'), 'role', 'authenticated', 'app_metadata', jsonb_build_object('bloom_account', 'student')),
    $$select ((select count(*) from public.students) + (select count(*) from public.invoices) + (select count(*) from public.community_posts) + (select count(*) from storage.objects))::text$$) = '0'
  and pg_temp.raw('authenticated', jsonb_build_object('sub', pg_temp.u('f1'), 'role', 'authenticated', 'app_metadata', jsonb_build_object('bloom_account', 'student')),
    $$select public.test_definer_add_student('x')::text$$) like '42501:STUDENT_WRITE_DENIED%'
  and pg_temp.raw('authenticated', jsonb_build_object('sub', pg_temp.u('f1'), 'role', 'authenticated', 'app_metadata', jsonb_build_object('bloom_account', 'student')),
    $$select code from public.student_portal_issue_code('00000000-0000-0000-0000-00000000005a', 'a@b.co')$$) like '42501:not_allowed%',
  '2ª barreira: JWT de aluno com papel authenticated não lê tabelas (RESTRICTIVE), não grava nem usa RPCs do portal do professor');
select pg_temp.expect(pg_temp.raw('bloom_student', jsonb_build_object('sub', pg_temp.u('f1'), 'role', 'bloom_student'), $$select public.student_portal_me()::text$$) like '42501:student_access_denied%'
  and pg_temp.raw('bloom_student', jsonb_build_object('sub', pg_temp.u('f1'), 'role', 'authenticated', 'app_metadata', jsonb_build_object('bloom_account', 'student')), $$select public.student_portal_me()::text$$) like '42501:student_access_denied%',
  'RPCs do aluno exigem os dois sinais do JWT (role bloom_student e app_metadata de aluno)');
select pg_temp.expect(pg_temp.val('f1', false, $$select public.student_portal_me()::text$$) like '42501:%',
  'Mesmo usuário com JWT de professor (papel authenticated) não executa as RPCs do aluno');
select pg_temp.expect(pg_temp.val('a1', true, $$select public.student_portal_me()::text$$) like '42501:student_access_denied%',
  'JWT de aluno sem conta ativa ligada é recusado');
select pg_temp.expect(pg_temp.val('f1', true, $$select public.student_portal_me() ->> 'student_name'$$) = 'Sofia Um'
  and pg_temp.val('f1', true, $$select public.student_portal_me() ->> 'teacher_name'$$) = 'ana',
  'Aluno vê o próprio nome e o da professora');

\echo '--- 2. Aluno acessa os conteúdos publicados para ele (aulas)'
select pg_temp.expect(pg_temp.val('a1', false, $$insert into public.student_lesson_publications (event_id, title, objectives, materials, published, origin)
    values ('00000000-0000-0000-0000-0000000000e1', 'Past simple', 'Falar do fim de semana', '[{"title":"Ficha","url":"https://docs.test/ficha"}]', true, 'lesson_plan')$$) = 'ok'
  and pg_temp.val('a1', false, $$insert into public.student_lesson_publications (event_id, title, published) values ('00000000-0000-0000-0000-0000000000e2', 'Aula do Saulo', true)$$) = 'ok'
  and pg_temp.val('a1', false, $$insert into public.student_lesson_publications (event_id, title, published) values ('00000000-0000-0000-0000-0000000000e3', 'Aula da turma', true)$$) = 'ok'
  and pg_temp.val('a1', false, $$insert into public.student_lesson_publications (event_id, title, published) values ('00000000-0000-0000-0000-0000000000e5', 'Rascunho', false)$$) = 'ok',
  'Professora publica aulas (individual, turma) e guarda rascunho');
select pg_temp.expect(pg_temp.val('a1', false, $$insert into public.student_lesson_publications (event_id, title) values ('00000000-0000-0000-0000-0000000000e4', 'x')$$) like '42501:event_not_found%',
  'Não publica aula de outra professora');
select pg_temp.expect(pg_temp.val('a1', false, $$insert into public.student_lesson_publications (event_id, title, materials) values ('00000000-0000-0000-0000-0000000000e5', 'x', '[{"title":"x","url":"javascript:alert(1)"}]')$$) like '23%',
  'Material com link não http(s) recusado');
select pg_temp.expect(pg_temp.val('f1', true, $$select string_agg(title, '|' order by lesson_date) from public.student_portal_lessons()$$) = 'Past simple|Aula da turma',
  'Aluno vê só as aulas publicadas dele e da turma ativa (não a do colega nem rascunho)');
select pg_temp.expect(pg_temp.val('f2', true, $$select coalesce(string_agg(title, '|'), '-') from public.student_portal_lessons()$$) = 'Aula do Saulo',
  'Aluno que saiu da turma não vê aulas posteriores à saída');
select pg_temp.expect(pg_temp.val('f1', true, $$select string_agg(t::text, '') from public.student_portal_lessons() t$$) not like '%NOTA PRIVADA%',
  'Notas privadas da agenda e do plano de aula nunca aparecem');
select pg_temp.expect(pg_temp.val('f1', true, $$select coalesce(location_link, '-') || '|' || (select location_link from public.student_portal_lessons() where title = 'Aula da turma')
    from public.student_portal_lessons() where title = 'Past simple'$$) = '-|https://meet.test/turma',
  'Link da sala só aparece em aulas futuras');

\echo '--- Atividades (professor)'
select pg_temp.expect(pg_temp.val('a1', false, $$insert into public.student_activities (title, status) values ('x', 'published')$$) like '22023:activity_must_start_as_draft%',
  'Atividade nasce como rascunho');
select pg_temp.val('a1', false, $$insert into public.student_activities (title, instructions, due_at) values ('Past simple quiz', 'Responda', now() + interval '3 days') returning id::text$$) as act1 \gset
select pg_temp.expect(pg_temp.val('a1', false, format('update public.student_activities set status = %L where id = %L', 'published', :'act1')) like '22023:activity_without_questions%',
  'Não publica atividade sem questões');
select pg_temp.val('a1', false, format($q$insert into public.student_activity_questions (activity_id, position, kind, prompt, options, answer_key, points)
  values (%L, 1, 'multiple_choice', 'Past of go?', '["goed","went","gone"]', '{"index":1}', 1) returning id::text$q$, :'act1')) as q_mc \gset
select pg_temp.val('a1', false, format($q$insert into public.student_activity_questions (activity_id, position, kind, prompt, answer_key, points)
  values (%L, 2, 'true_false', 'Went is irregular', '{"value":true}', 1) returning id::text$q$, :'act1')) as q_tf \gset
select pg_temp.val('a1', false, format($q$insert into public.student_activity_questions (activity_id, position, kind, prompt, answer_key, points)
  values (%L, 3, 'short_text', 'Past of go', '{"accepted":["went"]}', 2) returning id::text$q$, :'act1')) as q_short \gset
select pg_temp.val('a1', false, format($q$insert into public.student_activity_questions (activity_id, position, kind, prompt, points)
  values (%L, 4, 'open', 'Conte seu fim de semana', 2) returning id::text$q$, :'act1')) as q_open \gset
select pg_temp.val('a1', false, format($q$insert into public.student_activity_questions (activity_id, position, kind, prompt, url, points)
  values (%L, 5, 'external_link', 'Assista', 'https://video.test/v', 0) returning id::text$q$, :'act1')) as q_link \gset
select pg_temp.expect(:'q_mc' ~ '^[0-9a-f-]{36}$' and :'q_open' ~ '^[0-9a-f-]{36}$' and :'q_link' ~ '^[0-9a-f-]{36}$', 'Cinco tipos de questão criados');
select pg_temp.expect(pg_temp.val('a1', false, format($q$insert into public.student_activity_questions (activity_id, kind, prompt, options, answer_key) values (%L, 'multiple_choice', 'x', '["a","b"]', '{"index":5}')$q$, :'act1')) like '23514:%',
  'Gabarito fora das opções recusado');
select pg_temp.expect(pg_temp.val('b1', false, format($q$insert into public.student_activity_questions (activity_id, teacher_id, kind, prompt) values (%L, %L, 'open', 'x')$q$, :'act1', pg_temp.u('b1'))) like '42501:%',
  'Outra professora não insere questão na atividade');
select pg_temp.expect(pg_temp.val('a1', false, format('insert into public.student_activity_assignments (activity_id, student_id) values (%L, %L)', :'act1', '00000000-0000-0000-0000-00000000005c')) like '42501:student_not_found%',
  'Não atribui a aluno de outra professora');
select pg_temp.expect(pg_temp.val('a1', false, format('insert into public.student_activity_assignments (activity_id, class_id) values (%L, %L)', :'act1', '00000000-0000-0000-0000-0000000000c1')) = 'ok',
  'Atribui à turma');
select pg_temp.expect(pg_temp.val('f1', true, $$select count(*)::text from public.student_portal_activities()$$) = '0', 'Rascunho não aparece para o aluno');
select pg_temp.expect(pg_temp.val('a1', false, format('update public.student_activities set status = %L where id = %L', 'published', :'act1')) = 'ok', 'Publica');
select pg_temp.expect(pg_temp.val('a1', false, format('update public.student_activities set title = %L where id = %L', 'Outro', :'act1')) like '42501:activity_locked%'
  and pg_temp.val('a1', false, format($q$insert into public.student_activity_questions (activity_id, kind, prompt) values (%L, 'open', 'x')$q$, :'act1')) like '42501:activity_locked%'
  and pg_temp.val('a1', false, format($q$update public.student_activity_questions set answer_key = '{"index":0}' where id = %L$q$, :'q_mc')) like '42501:activity_locked%',
  'Publicada: título, questões e gabarito travados');
select pg_temp.expect(pg_temp.val('a1', false, format('update public.student_activities set due_at = now() + interval %L where id = %L', '5 days', :'act1')) = 'ok',
  'Prazo pode ser ajustado depois de publicar');

\echo '--- 2/3. Atividades: o aluno vê as atribuídas a ele, nunca as de outro aluno'
select pg_temp.expect(pg_temp.val('f1', true, $$select string_agg(title || ':' || submission_status, ',') from public.student_portal_activities()$$) = 'Past simple quiz:not_started',
  'Aluno da turma vê a atividade publicada');
select pg_temp.expect(pg_temp.val('f2', true, format('select public.student_portal_activity(%L)::text', :'act1')) like '42501:activity_not_found%',
  'Aluno não atribuído não abre a atividade pelo ID (URL adulterada)');
select pg_temp.expect(pg_temp.val('f1', true, format($q$select bool_and(q -> 'answer_key' = 'null'::jsonb and q -> 'result' = 'null'::jsonb)::text
    from jsonb_array_elements(public.student_portal_activity(%L) -> 'questions') q$q$, :'act1')) = 'true',
  'Detalhe não traz gabarito nem correção antes do envio');
select pg_temp.expect(pg_temp.val('f1', true, format('select public.student_portal_save_answers(%L, %L)::text', :'act1', jsonb_build_object(:'q_mc', 'texto'))) like '22023:invalid_answer%',
  'Resposta com tipo errado recusada');
select pg_temp.expect(pg_temp.val('f1', true, format('select public.student_portal_save_answers(%L, %L) ->> %L', :'act1', jsonb_build_object(:'q_mc', 1, 'outra-chave', 'x'), 'status')) = 'in_progress',
  'Rascunho de respostas salvo (chaves desconhecidas descartadas)');
select pg_temp.expect(pg_temp.val('f1', true, $$select string_agg(submission_status, ',') from public.student_portal_activities()$$) = 'in_progress', 'Estado: iniciada');
select pg_temp.expect(pg_temp.val('f1', true, format($q$update public.student_activity_submissions set score = 100$q$)) like '42501:%',
  'Aluno não altera envio/nota diretamente');
select pg_temp.expect(pg_temp.val('f1', true, format('select public.student_portal_submit(%L, %L) ->> %L', :'act1',
    jsonb_build_object(:'q_mc', 1, :'q_tf', false, :'q_short', '  WENT ', :'q_open', 'Fui à praia', :'q_link', true), 'status')) = 'submitted',
  'Envio com questão aberta fica "enviada" aguardando correção');
select pg_temp.expect(pg_temp.val('f1', true, format('select public.student_portal_submit(%L, %L)::text', :'act1', '{}')) like '42501:already_submitted%'
  and pg_temp.val('f1', true, format('select public.student_portal_save_answers(%L, %L)::text', :'act1', '{}')) like '42501:already_submitted%',
  'Não reenvia nem altera depois de enviar');
select pg_temp.expect((select auto_score = 3 and max_score = 6 and score = 3 and status = 'submitted' and not feedback_released
    from public.student_activity_submissions where activity_id = :'act1'),
  'Correção determinística: múltipla escolha certa, V/F errada, resposta curta normalizada (3 de 6)');
select pg_temp.expect(pg_temp.val('f1', true, format($q$select (public.student_portal_activity(%L) -> 'submission' ->> 'score') is null
    and (select bool_and(q -> 'answer_key' = 'null'::jsonb) from jsonb_array_elements(public.student_portal_activity(%L) -> 'questions') q)$q$, :'act1', :'act1')) = 'true',
  'Antes da liberação o aluno não vê nota nem gabarito');

\echo '--- Correção e feedback (professor)'
select id as sub1 from public.student_activity_submissions where activity_id = :'act1' \gset
select pg_temp.expect(pg_temp.val('b1', false, format('select public.student_portal_grade_submission(%L, %L, %L, true)::text', :'sub1', '{}', 'x')) like '42501:submission_not_found%',
  'Outra professora não corrige o envio');
select pg_temp.expect(pg_temp.val('f1', true, format('select public.student_portal_grade_submission(%L, %L, %L, true)::text', :'sub1', '{}', 'x')) like '42501:permission denied%',
  'Aluno não corrige a própria nota');
select pg_temp.expect(pg_temp.val('a1', false, format('select public.student_portal_grade_submission(%L, %L, %L, true)::text', :'sub1', '{}', 'x')) like '22023:grading_incomplete%',
  'Não libera antes de corrigir a questão aberta');
select pg_temp.expect(pg_temp.val('a1', false, format('select public.student_portal_grade_submission(%L, %L, %L, false)::text', :'sub1', jsonb_build_object(:'q_mc', 1), 'x')) like '22023:invalid_scores%',
  'Nota manual só em questão aberta/curta');
select pg_temp.expect(pg_temp.val('a1', false, format('select public.student_portal_grade_submission(%L, %L, %L, true) ->> %L', :'sub1', jsonb_build_object(:'q_open', 5), 'Muito bem!', 'score')) = '5.00'
  or pg_temp.val('a1', false, format('select score::text from public.student_activity_submissions where id = %L', :'sub1')) = '5.00',
  'Nota manual limitada aos pontos da questão (2) → total 5 de 6; feedback liberado');
select pg_temp.expect(pg_temp.val('f1', true, format($q$select (public.student_portal_activity(%L) -> 'submission' ->> 'feedback') || '|' || (public.student_portal_activity(%L) -> 'submission' ->> 'score')$q$, :'act1', :'act1')) = 'Muito bem!|5.00'
  and pg_temp.val('f1', true, format($q$select count(*)::text from jsonb_array_elements(public.student_portal_activity(%L) -> 'questions') q where q -> 'answer_key' <> 'null'::jsonb$q$, :'act1')) = '3',
  'Depois da liberação o aluno vê feedback, nota e gabarito das objetivas');
select pg_temp.expect(pg_temp.val('f1', true, $$select (p ->> 'assigned') || '/' || (p ->> 'completed') || '/' || (p ->> 'pending') || '/' || jsonb_array_length(p -> 'history') || '/' || (p -> 'history' -> 0 ->> 'feedback')
    from public.student_portal_progress() p$$) = '1/1/0/1/Muito bem!',
  'Progresso: atribuídas, concluídas, pendentes e histórico com feedback');
-- liberação automática de atividade só objetiva
select pg_temp.val('a1', false, $$insert into public.student_activities (title, auto_release) values ('Auto', true) returning id::text$$) as act2 \gset
select pg_temp.val('a1', false, format($q$insert into public.student_activity_questions (activity_id, kind, prompt, answer_key) values (%L, 'true_false', 'ok?', '{"value":true}') returning id::text$q$, :'act2')) as q2 \gset
select pg_temp.val('a1', false, format('insert into public.student_activity_assignments (activity_id, student_id) values (%L, %L)', :'act2', '00000000-0000-0000-0000-00000000005a')) as ignore \gset
select pg_temp.val('a1', false, format('update public.student_activities set status = %L where id = %L', 'published', :'act2')) as ignore \gset
select pg_temp.expect(pg_temp.val('f1', true, format('select (r ->> %L) || (r ->> %L) from public.student_portal_submit(%L, %L) r', 'status', 'feedback_released', :'act2', jsonb_build_object(:'q2', true))) = 'gradedtrue',
  'Atividade só objetiva com liberação automática: corrigida e liberada no envio');
select pg_temp.expect(pg_temp.val('f2', true, $$select count(*)::text from public.student_portal_activities()$$) = '0', 'Atividade individual de um aluno não aparece para outro');
select pg_temp.expect(pg_temp.val('a1', false, format('update public.student_activities set status = %L where id = %L', 'unpublished', :'act1')) = 'ok'
  and pg_temp.val('f1', true, $$select string_agg(title, ',') from public.student_portal_activities()$$) = 'Auto',
  'Despublicada some da lista do aluno');
select pg_temp.expect(pg_temp.val('a1', false, format('update public.student_activities set status = %L where id = %L', 'draft', :'act1')) like '42501:activity_has_submissions%'
  and pg_temp.val('a1', false, format('delete from public.student_activities where id = %L', :'act1')) like '42501:activity_has_submissions%',
  'Com envios: não volta a rascunho nem é excluída');

\echo '--- Biblioteca'
select pg_temp.expect(pg_temp.val('a1', false, $$insert into public.student_library_items (title, category, url, status, audience, skills, cefr_level) values ('Podcast', 'listening', 'https://pod.test', 'published', 'all_my_students', '{listening}', 'A2')$$) = 'ok'
  and pg_temp.val('a1', false, $$insert into public.student_library_items (title, category, content_type, body_text, status) values ('Texto do Saulo', 'reading', 'text', 'Once upon a time', 'published')$$) = 'ok'
  and pg_temp.val('a1', false, $$insert into public.student_library_items (title, category, url) values ('Rascunho', 'games', 'https://game.test')$$) = 'ok',
  'Itens da biblioteca criados (link, texto, rascunho)');
select pg_temp.expect(pg_temp.val('a1', false, $$insert into public.student_library_items (title, category, url) values ('x', 'games', 'javascript:alert(1)')$$) like '23514:%'
  and pg_temp.val('a1', false, $$insert into public.student_library_items (title, category, url, skills) values ('x', 'games', 'https://g.test', '{hacking}')$$) like '23514:%',
  'Link inseguro e habilidade desconhecida recusados');
select pg_temp.val('a1', false, format($q$insert into public.student_library_assignments (item_id, student_id) select id, %L from public.student_library_items where title = 'Texto do Saulo'$q$, '00000000-0000-0000-0000-00000000005b')) as ignore \gset
select pg_temp.expect(pg_temp.val('f1', true, $$select string_agg(title, ',' order by title) from public.student_portal_library()$$) = 'Podcast'
  and pg_temp.val('f2', true, $$select string_agg(title, ',' order by title) from public.student_portal_library()$$) = 'Podcast,Texto do Saulo',
  'Aluno vê itens para todos e os atribuídos a ele; nunca rascunhos');

\echo '--- 6. Aluno desativado tenta continuar acessando o portal; nova senha'
select pg_temp.expect(pg_temp.val('a1', false, $$select public.student_portal_set_access('00000000-0000-0000-0000-00000000005a', false)$$) = 'disabled'
  and pg_temp.val('f1', true, $$select public.student_portal_me()::text$$) like '42501:student_access_denied%',
  'Acesso desligado: o aluno perde acesso na hora');
select pg_temp.expect(bool_and(pg_temp.val('f1', true, q) like '42501:student_access_denied%'),
  'Desativado, com o mesmo JWT ainda válido: todas as 8 RPCs do aluno recusam')
  from unnest(array['select public.student_portal_me()::text', 'select count(*)::text from public.student_portal_lessons()',
    'select count(*)::text from public.student_portal_activities()', format('select public.student_portal_activity(%L)::text', :'act2'),
    format('select public.student_portal_save_answers(%L, %L)::text', :'act2', '{}'), format('select public.student_portal_submit(%L, %L)::text', :'act2', '{}'),
    'select count(*)::text from public.student_portal_library()', 'select public.student_portal_progress()::text']) q;
select pg_temp.expect(pg_temp.val('f1', true, $$select count(*)::text from public.students$$) like '42501:permission denied%'
  and pg_temp.val('f1', true, $$select string_agg(x, ',') from public.search_teachers_demo('a') x$$) like '42501:permission denied%',
  'Desativado: continua sem nenhum acesso ao Teacher''s Hub');
select pg_temp.expect(pg_temp.val('b1', false, $$select public.student_portal_set_access('00000000-0000-0000-0000-00000000005a', true)$$) like '42501:account_not_found%',
  'Outra professora não religa o acesso');
select pg_temp.expect(pg_temp.val('a1', false, $$select public.student_portal_set_access('00000000-0000-0000-0000-00000000005a', true)$$) = 'active', 'Religado');
update public.student_portal_accounts set last_code_issued_at = now() - interval '1 minute';
select pg_temp.val('a1', false, $$select code || ':' || purpose from public.student_portal_issue_code('00000000-0000-0000-0000-00000000005a', null)$$) as reset_s1 \gset
select pg_temp.expect(:'reset_s1' like '%:reset', 'Aluno ativo recebe código de nova senha');
select pg_temp.expect(pg_temp.svc(format('select public.student_portal_consume_reset(%L)::text', pg_temp.h(split_part(:'reset_s1', ':', 1)))) = pg_temp.u('f1')
  and pg_temp.svc(format('select public.student_portal_consume_reset(%L)::text', pg_temp.h(split_part(:'reset_s1', ':', 1)))) like '42501:invalid_code%',
  'Código de nova senha devolve o usuário uma única vez');

\echo '--- Bloqueio por assinatura ligado'
update public.billing_settings set enforce_write_block = true;
select pg_temp.expect(pg_temp.val('a1', false, $$insert into public.student_activities (title) values ('Com assinatura') returning 'ok'$$) = 'ok',
  'Professora com acesso continua criando conteúdo');
update public.teacher_subscriptions set requires_subscription = true, plan = 'free' where teacher_id = pg_temp.u('b1')::uuid;
select pg_temp.val('a1', false, $$insert into public.student_activities (title) values ('Com bloqueio') returning id::text$$) as act3 \gset
select pg_temp.val('a1', false, format($q$insert into public.student_activity_questions (activity_id, kind, prompt) values (%L, 'open', 'x') returning id::text$q$, :'act3')) as ignore \gset
select pg_temp.val('a1', false, format('insert into public.student_activity_assignments (activity_id, student_id) values (%L, %L)', :'act3', '00000000-0000-0000-0000-00000000005a')) as ignore \gset
select pg_temp.val('a1', false, format('update public.student_activities set status = %L where id = %L', 'published', :'act3')) as ignore \gset
select pg_temp.expect(pg_temp.val('f1', true, format('select public.student_portal_save_answers(%L, %L) ->> %L', :'act3', '{}', 'status')) = 'in_progress',
  'Aluno (sem plano próprio) continua respondendo com o bloqueio ligado');
select pg_temp.expect(pg_temp.val('b1', false, $$insert into public.student_activities (title) values ('Vencida')$$) like '42501:ACCESS_SUBSCRIPTION_REQUIRED%',
  'Professora sem assinatura (com o bloqueio ligado) não cria conteúdo do portal');
select pg_temp.expect(pg_temp.val('b1', false, $$select public.student_portal_grade_submission(gen_random_uuid(), '{}', 'x', true)::text$$) like '42501:ACCESS_SUBSCRIPTION_REQUIRED%',
  'Professora sem assinatura não corrige envios (envios isentos, mas a RPC confere o portão)');
select pg_temp.expect(exists (select 1 from public.bloom_write_gate_exemptions where table_name = 'student_activity_submissions')
  and not exists (select 1 from pg_trigger where tgrelid = 'public.student_activity_submissions'::regclass and tgname like 'bloom_write_gate%'),
  'Envios do aluno isentos do bloqueio por assinatura (com motivo registrado)');
select pg_temp.expect(pg_temp.val('f2', true, format('select public.student_portal_save_answers(%L, %L) ->> %L', :'act2', '{}', 'status')) like '42501:activity_not_found%',
  'Aluno continua limitado ao que foi atribuído a ele');
update public.billing_settings set enforce_write_block = false;
update public.teacher_subscriptions set requires_subscription = false, plan = 'pro' where teacher_id = pg_temp.u('b1')::uuid;

\echo '--- Exclusão em cascata'
select pg_temp.expect((select count(*) from public.student_activity_submissions) = 3, 'Antes: 3 envios');
delete from auth.users where id = pg_temp.u('a1')::uuid;
select pg_temp.expect(not exists (select 1 from public.student_activities) and not exists (select 1 from public.student_portal_accounts where teacher_id = pg_temp.u('a1')::uuid),
  'Excluir a conta da professora remove o conteúdo do portal em cascata (guardas não bloqueiam)');
