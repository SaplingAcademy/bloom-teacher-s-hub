-- ============================================================================
-- TESTES LOCAIS — Relatório de Progresso, Etapa 2 (20261211120000)
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Use tests/sql/progress_reports.run.sh. Cada linha deve começar com OK.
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
\echo '--- Avaliações da Etapa 1 (4 aulas)'
insert into public.lesson_progress_records (event_id, student_id, pronunciation, effort, content_covered)
select ('e1000000-0000-0000-0000-00000000000' || n)::uuid, 'a1000000-0000-0000-0000-000000000001', 2 + (n % 3), 5, 'Unidade ' || n
  from generate_series(1, 4) n;
select pg_temp.expect_fail($q$insert into public.progress_reports (student_id, period_start, period_end, title, body)
  values ('a1000000-0000-0000-0000-000000000001', '2026-11-01', '2026-12-31', 'Relatório', 'Texto')$q$,
  'Com 4 aulas avaliadas o relatório é recusado (regra das 5 aulas)', 'PROGRESS_REPORT_THRESHOLD');

\echo '--- Quinta avaliação libera o relatório'
insert into public.lesson_progress_records (event_id, student_id, listening, notes)
  values ('e1000000-0000-0000-0000-000000000005', 'a1000000-0000-0000-0000-000000000001', 4, 'Boa evolução');
select pg_temp.expect_fail($q$insert into public.progress_reports (student_id, period_start, period_end, title, body)
  values ('a1000000-0000-0000-0000-000000000001', '2026-11-03', '2026-12-31', 'Relatório', 'Texto')$q$,
  'Período que deixa uma aula de fora (4 no período) é recusado', 'PROGRESS_REPORT_THRESHOLD');
create temp table snapshot as select id, pronunciation, listening, effort, content_covered, notes, updated_at
  from public.lesson_progress_records;
grant select on snapshot to authenticated;
insert into public.progress_reports (student_id, period_start, period_end, title, body, evaluated_lessons, summary)
  values ('a1000000-0000-0000-0000-000000000001', '2026-11-01', '2026-12-31', 'Relatório de novembro', 'Texto revisado', 99,
          '{"criteria": {"pronunciation": {"count": 9, "average": 5}}}');
select pg_temp.expect((select evaluated_lessons = 5 and teacher_id = '00000000-0000-0000-0000-00000000000a'
  and (summary #>> '{criteria,pronunciation,count}')::int = 4
  and (summary #>> '{criteria,effort,average}')::numeric = 5
  and (summary #>> '{criteria,listening,count}')::int = 1
  and (summary #>> '{criteria,content_mastery,count}')::int = 0
  and summary #> '{criteria,content_mastery,average}' = 'null'::jsonb
  and jsonb_array_length(summary -> 'record_ids') = 5
  and summary ->> 'first_lesson' = '2026-11-02' and summary ->> 'last_lesson' = '2026-11-30'
  from public.progress_reports),
  'Contagem e resumo vêm do banco (valores enviados pelo cliente são ignorados); critério sem nota fica null');
select pg_temp.expect((select count(*) = 5 from public.lesson_progress_records r join snapshot s using (id)
  where (r.pronunciation, r.listening, r.effort, r.content_covered, r.notes, r.updated_at)
    is not distinct from (s.pronunciation, s.listening, s.effort, s.content_covered, s.notes, s.updated_at)),
  'Gerar o relatório não altera nenhuma avaliação original');

\echo '--- Edição'
update public.progress_reports set title = 'Relatório — novembro', body = 'Texto final';
select pg_temp.expect((select title = 'Relatório — novembro' and body = 'Texto final' and evaluated_lessons = 5 from public.progress_reports),
  'Título e texto são editáveis');
select pg_temp.expect_fail($q$update public.progress_reports set period_start = '2026-11-03'$q$, 'Período é imutável', 'PROGRESS_REPORT_IMMUTABLE');
select pg_temp.expect_fail($q$update public.progress_reports set summary = '{}'$q$, 'Resumo é imutável', 'PROGRESS_REPORT_IMMUTABLE');
select pg_temp.expect_fail($q$update public.progress_reports set evaluated_lessons = 10$q$, 'Contagem é imutável', 'PROGRESS_REPORT_IMMUTABLE');
select pg_temp.expect_fail($q$update public.progress_reports set body = '   '$q$, 'Texto vazio é recusado', 'body_len');
select pg_temp.expect_fail($q$insert into public.progress_reports (student_id, period_start, period_end, title, body)
  values ('a1000000-0000-0000-0000-000000000001', '2026-12-31', '2026-11-01', 'X', 'Y')$q$, 'Período invertido é recusado', 'PROGRESS_REPORT_PERIOD');

\echo '--- Isolamento entre professores'
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.expect((select count(*) from public.progress_reports) = 0, 'B não vê relatórios da A');
update public.progress_reports set body = 'invadido';
delete from public.progress_reports;
select pg_temp.expect_fail($q$insert into public.progress_reports (student_id, period_start, period_end, title, body)
  values ('a1000000-0000-0000-0000-000000000001', '2026-11-01', '2026-12-31', 'X', 'Y')$q$, 'B não gera relatório da aluna da A', 'PROGRESS_REPORT_STUDENT');
select pg_temp.expect_fail($q$insert into public.progress_reports (teacher_id, student_id, period_start, period_end, title, body)
  values ('00000000-0000-0000-0000-00000000000a', 'a1000000-0000-0000-0000-000000000001', '2026-11-01', '2026-12-31', 'X', 'Y')$q$,
  'B não grava em nome da A', 'row-level security');
insert into public.lesson_progress_records (event_id, student_id, effort) values ('e2000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 3);
select pg_temp.expect_fail($q$insert into public.progress_reports (student_id, period_start, period_end, title, body)
  values ('b1000000-0000-0000-0000-000000000001', '2026-11-01', '2026-12-31', 'X', 'Y')$q$,
  'B com 1 aula avaliada do próprio aluno também respeita a regra das 5 aulas', 'PROGRESS_REPORT_THRESHOLD');
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.expect((select count(*) = 1 and bool_and(body = 'Texto final') from public.progress_reports),
  'A continua com o próprio relatório, sem alteração ou exclusão feita por B');
delete from public.progress_reports;
select pg_temp.expect((select count(*) from public.progress_reports) = 0 and (select count(*) from public.lesson_progress_records) = 5,
  'A exclui o próprio relatório; as avaliações permanecem');

reset role; set role anon; reset request.jwt.claim.sub;
select pg_temp.expect_fail($q$select * from public.progress_reports$q$, 'anon não lê relatórios', 'permission denied');
reset role;

\echo '--- Estrutura'
select pg_temp.expect((select status = 'ok' from public.bloom_student_isolation_status() where table_name = 'progress_reports'),
  'Isolada do Bloom Student (política RESTRICTIVE e bloqueio de gravação)');
select pg_temp.expect(exists (select 1 from pg_trigger where tgrelid = 'public.progress_reports'::regclass and tgname like 'bloom_write_gate_%'),
  'Protegida pelo bloqueio por assinatura');
select pg_temp.expect(not exists (select 1 from public.bloom_write_gate_unclassified()), 'Nenhuma tabela sem classificação no bloqueio');
select pg_temp.expect(not has_function_privilege('authenticated', 'public.progress_reports_guard()', 'execute'),
  'Função do gatilho não é executável por authenticated');
