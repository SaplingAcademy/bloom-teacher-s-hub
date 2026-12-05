-- =========================================================================================
-- VERIFICAÇÃO (somente leitura) — BLOOM STUDENT: ECOSSISTEMA                20261209120000
-- Pode rodar no SQL Editor a qualquer momento; não altera nada. Esperado depois da aplicação:
-- todas as linhas com resultado "ok".
-- =========================================================================================
with tabelas(t) as (values ('student_learning_plans'), ('student_lesson_links'), ('student_game_sets'), ('student_games'),
  ('student_game_assignments'), ('student_game_attempts'), ('student_library_saves'), ('student_library_folders'),
  ('student_library_folder_items'), ('student_library_views'))
select 'tabela' as item, t as detalhe,
       case when to_regclass('public.' || t) is null then 'AUSENTE'
            when not (select relrowsecurity from pg_class where oid = to_regclass('public.' || t)) then 'RLS_DESLIGADA'
            when to_regprocedure('public.bloom_student_isolation_status()') is not null
                 and exists (select 1 from public.bloom_student_isolation_status() s where s.table_name = t and s.status <> 'ok') then 'ISOLAMENTO_INCOMPLETO'
            when to_regprocedure('public.bloom_write_gate_unclassified()') is not null
                 and exists (select 1 from public.bloom_write_gate_unclassified() u where u.table_name = t) then 'SEM_CLASSIFICACAO'
            when has_table_privilege('bloom_student', 'public.' || t, 'SELECT,INSERT,UPDATE,DELETE') then 'ALUNO_COM_ACESSO_DIRETO'
            when has_table_privilege('anon', 'public.' || t, 'SELECT,INSERT,UPDATE,DELETE') then 'ANON_COM_ACESSO'
            else 'ok' end as resultado
  from tabelas
union all
select 'gabarito_protegido', 'student_game_attempts.state',
       case when to_regclass('public.student_game_attempts') is null then 'AUSENTE'
            when has_column_privilege('authenticated', 'public.student_game_attempts', 'state', 'SELECT') then 'PROFESSOR_LE_GABARITO'
            else 'ok' end
union all
select 'rpcs_aluno', (select count(*)::text from public.bloom_student_rpcs()),
       case when (select count(*) from public.bloom_student_rpcs()) <> 24 then 'ESPERADO_24'
            when exists (select 1 from public.bloom_student_rpcs() f where has_function_privilege('authenticated', f, 'EXECUTE')
                           or has_function_privilege('anon', f, 'EXECUTE')) then 'EXECUTAVEL_POR_OUTROS'
            else 'ok' end
union all
select 'exposicao_aluno', coalesce((select string_agg(kind || ' ' || object_name, ', ') from public.bloom_student_exposure()), '-'),
       case when exists (select 1 from public.bloom_student_exposure()) then 'EXPOSTO' else 'ok' end
union all
select 'portal_global', (select enabled::text from public.student_portal_settings limit 1),
       case when (select enabled from public.student_portal_settings limit 1) then 'LIGADO (conferir com o dono)' else 'ok' end;
