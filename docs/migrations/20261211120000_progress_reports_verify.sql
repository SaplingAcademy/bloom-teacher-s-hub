-- ============================================================================
-- VERIFICAÇÃO — Relatório de Progresso, Etapa 2 (20261211120000). Somente leitura.
-- Todas as linhas devem mostrar ok = true.
-- ============================================================================
select 'tabela' as item, to_regclass('public.progress_reports') is not null as ok
union all
select 'rls_ligada', coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.progress_reports')), false)
union all
select 'quatro_politicas_do_professor',
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'progress_reports'
     and policyname in ('progress_reports_select', 'progress_reports_insert', 'progress_reports_update', 'progress_reports_delete')) = 4
union all
select 'gatilho_guarda', exists (select 1 from pg_trigger where tgrelid = to_regclass('public.progress_reports')
  and tgname = 'progress_reports_guard' and not tgisinternal)
union all
select 'anon_sem_acesso', not has_table_privilege('anon', 'public.progress_reports', 'select')
union all
select 'guarda_sem_execute_publico', not has_function_privilege('authenticated', 'public.progress_reports_guard()', 'execute')
union all
select 'bloqueio_por_assinatura', exists (select 1 from pg_trigger where tgrelid = to_regclass('public.progress_reports')
  and tgname like 'bloom_write_gate_%' and not tgisinternal)
union all
select 'isolamento_bloom_student', coalesce((select status = 'ok' from public.bloom_student_isolation_status()
  where table_name = 'progress_reports'), false)
union all
select 'regra_cinco_aulas', exists (select 1 from pg_constraint where conname = 'progress_reports_threshold_check');
