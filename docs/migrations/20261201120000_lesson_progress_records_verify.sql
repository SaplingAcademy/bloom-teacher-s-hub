-- Verificação SOMENTE LEITURA de 20261201120000_lesson_progress_records_manual.sql
-- Todas as linhas devem retornar ok = true.
select 'tabela lesson_progress_records existe' as item, to_regclass('public.lesson_progress_records') is not null as ok
union all
select 'RLS ativa', coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.lesson_progress_records')), false)
union all
select 'políticas select/insert/update/delete (4), só authenticated e por professor',
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'lesson_progress_records'
           and roles = '{authenticated}' and coalesce(qual, with_check) like '%teacher_id = ( SELECT auth.uid()%') = 4
union all
select 'criar exige aula do professor e aluno participante da aula',
       (select with_check from pg_policies where tablename = 'lesson_progress_records' and policyname = 'lesson_progress_records_insert')
         like '%bloom_event_belongs_to_teacher%bloom_student_in_event%'
union all
select 'anon sem privilégios',
       not exists (select 1 from information_schema.role_table_grants
          where grantee in ('anon', 'PUBLIC') and table_schema = 'public' and table_name = 'lesson_progress_records')
union all
select 'uma avaliação por aluno e aula',
       exists (select 1 from pg_constraint where conname = 'lesson_progress_records_event_student_key' and contype = 'u')
union all
select 'critérios 1–5 opcionais e pelo menos um avaliado',
       exists (select 1 from pg_constraint where conname = 'lesson_progress_records_scale_check')
       and exists (select 1 from pg_constraint where conname = 'lesson_progress_records_rated_check')
union all
select 'trigger de data/aula cancelada/vínculos imutáveis',
       exists (select 1 from pg_trigger where tgname = 'lesson_progress_records_guard' and not tgisinternal);
