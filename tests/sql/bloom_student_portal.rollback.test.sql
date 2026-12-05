-- TESTES LOCAIS depois do rollback do Bloom Student. NUNCA executar em produção.
\set QUIET on
set client_min_messages = warning;
\pset tuples_only on
\pset format unaligned
create function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
\echo '--- Rollback'
select pg_temp.expect(to_regclass('public.student_activities') is null and to_regclass('public.student_portal_accounts') is null
  and to_regprocedure('public.bloom_is_student()') is null, 'Tabelas e funções do portal removidas');
select pg_temp.expect(not exists (select 1 from pg_policy where polname in ('bloom_student_deny', 'bloom_student_deny_storage'))
  and not exists (select 1 from pg_trigger where tgname in ('bloom_student_write_block', 'aaa_bloom_student_identity_guard')),
  'Nenhuma política ou gatilho do portal restante');
select pg_temp.expect(not exists (select 1 from public.bloom_write_gate_exemptions where table_name = 'student_portal_settings')
  and not exists (select 1 from public.bloom_write_gate_unclassified() where table_name like 'student%'), 'Bloqueio por assinatura continua consistente');
select pg_temp.expect((select count(*) from public.students) = 1 and (select count(*) from public.calendar_events where teacher_id = '00000000-0000-0000-0000-0000000000b1') = 1,
  'Dados pré-existentes da outra professora intactos');
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000098', 'outra@prof.test');
select pg_temp.expect(exists (select 1 from public.profiles where id = '00000000-0000-0000-0000-000000000098')
  and exists (select 1 from public.teacher_subscriptions where teacher_id = '00000000-0000-0000-0000-000000000098'),
  'Cadastro de professora funciona depois do rollback');
select pg_temp.expect(to_regrole('bloom_student') is null
  and to_regclass('public.bloom_student_public_execute_backup') is null
  and exists (select 1 from pg_proc p, aclexplode(p.proacl) a where p.oid = 'public.search_teachers_demo(text)'::regprocedure
                and a.grantee = 0 and a.privilege_type = 'EXECUTE')
  and has_function_privilege('authenticated', 'public.search_teachers_demo(text)', 'EXECUTE'),
  'Papel bloom_student removido e RPCs antigas voltam a ser de PUBLIC como antes');
