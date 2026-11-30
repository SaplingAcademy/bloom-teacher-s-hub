-- Verificação SOMENTE LEITURA de 20261130120000_placement_guided_applications_manual.sql
-- Todas as linhas devem retornar ok = true.
select 'tabelas de aplicação existem (3)' as item,
       (select count(*) from unnest(array['public.placement_applications', 'public.placement_application_responses',
          'public.placement_response_errors']) t where to_regclass(t) is not null) = 3 as ok
union all
select 'RLS ativa nas 3 tabelas',
       (select count(*) from pg_class where oid in (to_regclass('public.placement_applications'),
          to_regclass('public.placement_application_responses'), to_regclass('public.placement_response_errors')) and relrowsecurity) = 3
union all
select 'só políticas de leitura (3), para authenticated, por professor responsável e com acesso Pro',
       (select count(*) from pg_policies where schemaname = 'public'
          and tablename in ('placement_applications', 'placement_application_responses', 'placement_response_errors')) = 3
       and not exists (select 1 from pg_policies where schemaname = 'public'
          and tablename in ('placement_applications', 'placement_application_responses', 'placement_response_errors')
          and (cmd <> 'SELECT' or roles <> '{authenticated}' or qual not like '%teacher_id = ( SELECT auth.uid()%' or qual not like '%placement_access_allowed%'))
union all
select 'authenticated só lê (sem INSERT/UPDATE/DELETE); anon sem nenhum privilégio',
       not exists (select 1 from information_schema.role_table_grants where table_schema = 'public'
          and table_name in ('placement_applications', 'placement_application_responses', 'placement_response_errors')
          and ((grantee = 'authenticated' and privilege_type <> 'SELECT') or grantee in ('anon', 'PUBLIC')))
union all
select 'funções de escrita: SECURITY DEFINER, search_path fixo, EXECUTE só para authenticated',
       (select count(*) from pg_proc p where p.oid in (
           to_regprocedure('public.placement_start_guided_application(uuid, uuid, text[])'),
           to_regprocedure('public.placement_record_guided_response(uuid, uuid, text, jsonb, text, text, text)'),
           to_regprocedure('public.placement_finish_guided_application(uuid, text)'))
          and p.prosecdef and array_to_string(p.proconfig, ',') like '%search_path=%'
          and has_function_privilege('authenticated', p.oid, 'execute')
          and not has_function_privilege('anon', p.oid, 'execute')) = 3
union all
select 'triggers: aplicação imutável/fechada e respostas/erros nunca sobrescritos (3)',
       (select count(*) from pg_trigger where not tgisinternal and tgname in ('placement_applications_guard',
          'placement_application_responses_guard', 'placement_response_errors_guard')) = 3
union all
select 'sem duplicação: uma resposta por questão e por posição; uma aplicação aberta por aluno e modelo',
       exists (select 1 from pg_constraint where conname = 'placement_application_responses_item_key' and contype = 'u')
       and exists (select 1 from pg_constraint where conname = 'placement_application_responses_sequence_key' and contype = 'u')
       and exists (select 1 from pg_indexes where indexname = 'placement_applications_one_open_key' and indexdef like '%UNIQUE%WHERE%in_progress%')
union all
select 'erros guardam posição exata (início/fim) e texto esperado coerente',
       exists (select 1 from pg_constraint where conname = 'placement_response_errors_offsets_check')
       and exists (select 1 from pg_constraint where conname = 'placement_response_errors_expected_len')
union all
select 'aluno do professor: FK para students',
       exists (select 1 from pg_constraint where conrelid = to_regclass('public.placement_applications') and contype = 'f'
          and confrelid = to_regclass('public.students'))
union all
select 'tipo translation_drill aceito em questões e no banco, com regra própria',
       (select count(*) from pg_constraint where conname in ('placement_items_drill_rule', 'placement_bank_items_drill_rule')) = 2
       and pg_get_constraintdef((select oid from pg_constraint where conname = 'placement_items_type_check')) like '%translation_drill%'
       and pg_get_constraintdef((select oid from pg_constraint where conname = 'placement_bank_items_type_check')) like '%translation_drill%'
union all
select 'drill só em Grammar, Vocabulary e Speaking; fora da triagem',
       pg_get_constraintdef((select oid from pg_constraint where conname = 'placement_items_skill_type_check')) like '%speaking%translation_drill%'
       and pg_get_constraintdef((select oid from pg_constraint where conname = 'placement_items_screening_rule')) like '%translation_drill%'
union all
select 'scoring_mode: drill = manual (questões e banco)',
       (select count(*) from pg_attribute a where a.attrelid in (to_regclass('public.placement_items'), to_regclass('public.placement_bank_items'))
          and a.attname = 'scoring_mode' and a.attgenerated = 's'
          and pg_get_expr((select d.adbin from pg_attrdef d where d.adrelid = a.attrelid and d.adnum = a.attnum), a.attrelid) like '%translation_drill%') = 2
union all
select 'Etapa 1 e Banco intactos: 16 políticas e 7 triggers',
       (select count(*) from pg_policies where schemaname = 'public'
          and tablename in ('placement_templates', 'placement_sections', 'placement_items', 'placement_bank_items')) = 16
       and (select count(*) from pg_trigger t where not t.tgisinternal and t.tgrelid in (to_regclass('public.placement_templates'),
          to_regclass('public.placement_sections'), to_regclass('public.placement_items'), to_regclass('public.placement_bank_items'))) = 7;
