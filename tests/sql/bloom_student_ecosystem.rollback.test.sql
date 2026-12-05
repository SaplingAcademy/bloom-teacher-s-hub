-- TESTES LOCAIS depois do rollback do ecossistema (o portal de 20261208120000 continua). NUNCA em produção.
\set QUIET on
set client_min_messages = warning;
\pset tuples_only on
\pset format unaligned
create function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
\echo '--- Rollback do ecossistema'
select pg_temp.expect(to_regclass('public.student_games') is null and to_regclass('public.student_learning_plans') is null
  and to_regclass('public.student_library_folders') is null and to_regprocedure('public.student_portal_game_start(uuid)') is null,
  'Tabelas e RPCs do ecossistema removidas');
select pg_temp.expect((select count(*) from public.bloom_student_rpcs()) = 8
  and to_regclass('public.student_activities') is not null and to_regprocedure('public.student_portal_progress()') is not null
  and not exists (select 1 from public.bloom_student_exposure())
  and not exists (select 1 from public.bloom_student_isolation_status() where status <> 'ok'),
  'Portal volta às 8 RPCs originais, isolado e sem exposição');
select pg_temp.expect(not exists (select 1 from information_schema.columns where table_name = 'student_library_items' and column_name = 'resource_type')
  and not exists (select 1 from information_schema.columns where table_name = 'student_lesson_publications' and column_name = 'show_attendance')
  and (select count(*) from public.lesson_plans where notes = 'NOTA_SECRETA') = 5
  and (select count(*) from public.attendance_records) = 1,
  'Colunas removidas; Lesson Plans e presença intactos');
select pg_temp.expect(not exists (select 1 from public.bloom_write_gate_unclassified() where table_name like 'student%')
  and not exists (select 1 from public.bloom_write_gate_exemptions where table_name = 'student_game_attempts'),
  'Bloqueio por assinatura consistente depois do rollback');
-- limpeza das fixtures do ecossistema (os testes de rollback do portal conferem os dados originais)
delete from public.calendar_events where teacher_id in ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c2');
delete from auth.users where id in ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000e3',
  '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c2');
select pg_temp.expect(not exists (select 1 from public.students where teacher_id in ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c2')),
  'Fixtures do ecossistema removidas');
