-- ============================================================================
-- TESTES LOCAIS — Relatório de Progresso, Etapa 1 (20261201120000)
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Ordem: lesson_progress_records.setup.sql → migration 20261201120000 → este arquivo.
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
grant execute on all functions in schema pg_temp to authenticated, anon;

set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
\echo '--- Criar'
insert into public.lesson_progress_records (event_id, student_id, pronunciation) values ('e1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 4);
select pg_temp.expect((select pronunciation = 4 and listening is null and content_mastery is null and english_communication is null and task_completion is null and effort is null
  and lesson_date = '2026-11-02' and teacher_id = '00000000-0000-0000-0000-00000000000a' from public.lesson_progress_records where event_id = 'e1000000-0000-0000-0000-000000000001'),
  'Avaliação com um só critério: os demais ficam sem nota (NULL, não zero); data e professor vêm do banco');
insert into public.lesson_progress_records (event_id, student_id, pronunciation, listening, content_mastery, english_communication, task_completion, effort, content_covered, notes)
  values ('e1000000-0000-0000-0000-000000000002', 'a1000000-0000-0000-0000-000000000001', 5, 4, 3, 2, 1, 5, 'Present perfect', 'Ótima participação');
select pg_temp.expect((select num_nonnulls(pronunciation, listening, content_mastery, english_communication, task_completion, effort) = 6 from public.lesson_progress_records where event_id = 'e1000000-0000-0000-0000-000000000002'), 'Avaliação com todos os critérios e textos');
select pg_temp.expect_fail($q$insert into public.lesson_progress_records (event_id, student_id) values ('e1000000-0000-0000-0000-000000000004', 'a1000000-0000-0000-0000-000000000002')$q$, 'Sem nenhum critério avaliado é recusado', 'rated_check');
select pg_temp.expect_fail($q$insert into public.lesson_progress_records (event_id, student_id, effort) values ('e1000000-0000-0000-0000-000000000004', 'a1000000-0000-0000-0000-000000000002', 0)$q$, 'Nota 0 é recusada (escala 1–5)', 'scale_check');
select pg_temp.expect_fail($q$insert into public.lesson_progress_records (event_id, student_id, effort) values ('e1000000-0000-0000-0000-000000000004', 'a1000000-0000-0000-0000-000000000002', 6)$q$, 'Nota 6 é recusada (escala 1–5)', 'scale_check');
select pg_temp.expect_fail($q$insert into public.lesson_progress_records (event_id, student_id, effort) values ('e1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 3)$q$, 'Mesma aula e mesmo aluno: duplicidade recusada', 'event_student_key');
select pg_temp.expect_fail($q$insert into public.lesson_progress_records (event_id, student_id, effort) values ('e1000000-0000-0000-0000-000000000003', 'a1000000-0000-0000-0000-000000000001', 3)$q$, 'Aula cancelada não recebe avaliação', 'PROGRESS_EVENT_CANCELLED');
select pg_temp.expect_fail($q$insert into public.lesson_progress_records (event_id, student_id, effort) values ('e1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000002', 3)$q$, 'Aluno que não participa da aula é recusado', 'row-level security');
\echo '--- Turma: cada aluno tem a sua avaliação'
insert into public.lesson_progress_records (event_id, student_id, listening) values ('e1000000-0000-0000-0000-000000000004', 'a1000000-0000-0000-0000-000000000002', 3);
insert into public.lesson_progress_records (event_id, student_id, effort, notes) values ('e1000000-0000-0000-0000-000000000004', 'a1000000-0000-0000-0000-000000000003', 5, 'Muito esforçada');
select pg_temp.expect((select count(*) from public.lesson_progress_records where event_id = 'e1000000-0000-0000-0000-000000000004') = 2, 'Dois alunos da mesma turma, duas avaliações individuais na mesma aula');
\echo '--- Editar'
update public.lesson_progress_records set pronunciation = null, listening = 5, notes = 'Revisado' where event_id = 'e1000000-0000-0000-0000-000000000001';
select pg_temp.expect((select pronunciation is null and listening = 5 and notes = 'Revisado' and lesson_date = '2026-11-02' from public.lesson_progress_records where event_id = 'e1000000-0000-0000-0000-000000000001')
  and (select count(*) from public.lesson_progress_records where student_id = 'a1000000-0000-0000-0000-000000000001') = 2, 'Editar atualiza a mesma linha (desmarca um critério, marca outro) sem duplicar');
select pg_temp.expect_fail($q$update public.lesson_progress_records set pronunciation = null, listening = null where event_id = 'e1000000-0000-0000-0000-000000000001'$q$, 'Edição que remove todos os critérios é recusada', 'rated_check');
select pg_temp.expect_fail($q$update public.lesson_progress_records set event_id = 'e1000000-0000-0000-0000-000000000002' where event_id = 'e1000000-0000-0000-0000-000000000001'$q$, 'Aula do registro é imutável', 'PROGRESS_RECORD_IMMUTABLE');
select pg_temp.expect((select count(distinct event_id) from public.lesson_progress_records where student_id = 'a1000000-0000-0000-0000-000000000001') = 2, 'Contagem do aluno: 2 aulas distintas avaliadas (a cancelada não entra)');
\echo '--- Isolamento'
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.expect((select count(*) from public.lesson_progress_records) = 0, 'B não vê avaliações da A');
update public.lesson_progress_records set effort = 1;
select pg_temp.expect_fail($q$insert into public.lesson_progress_records (event_id, student_id, effort) values ('e1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 1)$q$, 'B não cria avaliação na aula da A', 'row-level security');
select pg_temp.expect_fail($q$insert into public.lesson_progress_records (teacher_id, event_id, student_id, effort) values ('00000000-0000-0000-0000-00000000000a', 'e1000000-0000-0000-0000-000000000005', 'b1000000-0000-0000-0000-000000000001', 1)$q$, 'B não grava em nome da A', 'row-level security');
insert into public.lesson_progress_records (event_id, student_id, effort) values ('e1000000-0000-0000-0000-000000000005', 'b1000000-0000-0000-0000-000000000001', 4);
select pg_temp.expect((select count(*) from public.lesson_progress_records) = 1, 'B avalia o próprio aluno e vê só o próprio registro');
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.expect((select count(*) from public.lesson_progress_records) = 4 and (select count(*) from public.lesson_progress_records where effort = 1) = 0, 'A não vê o registro de B e nada da A foi alterado por B');
reset role; set role anon; reset request.jwt.claim.sub;
select pg_temp.expect_fail($q$select * from public.lesson_progress_records$q$, 'anon não lê avaliações', 'permission denied');
reset role;
