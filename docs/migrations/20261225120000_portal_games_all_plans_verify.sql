-- Verificação SOMENTE LEITURA de 20261225120000. Cada linha: check | ok (t/f).
select 'portal ligado para todos (student_portal_settings.enabled)' as check,
       coalesce((select enabled from public.student_portal_settings where id), false) as ok
union all
select 'bloqueio de leitura ativo (billing_settings.enforce_read_block)',
       coalesce((select enforce_read_block from public.billing_settings limit 1), false)
union all
select 'RPCs do professor no portal passam pelo bloqueio de leitura',
       not exists (
         select 1 from unnest(array[
           'public.student_portal_issue_code(uuid,text)',
           'public.student_portal_set_access(uuid,boolean)',
           'public.student_portal_grade_submission(uuid,jsonb,text,boolean)',
           'public.student_portal_teacher_progress(uuid)']) f
          where to_regprocedure(f) is null
             or coalesce(obj_description(to_regprocedure(f), 'pg_proc'), '') not like 'bloom_read_gate_wrapper:%')
union all
select 'tabelas do portal e dos jogos sob o bloqueio de leitura e gravação',
       not exists (
         select 1 from unnest(array['student_portal_accounts', 'student_activities', 'interactive_games']) t
          where to_regclass('public.' || t) is null
             or not exists (select 1 from pg_policy where polrelid = to_regclass('public.' || t) and polname = 'bloom_read_gate')
             or not exists (select 1 from pg_trigger where tgrelid = to_regclass('public.' || t) and tgname = 'bloom_write_gate_ins'))
union all
select 'isolamento do aluno intacto (bloom_student_isolation_status só ok)',
       not exists (select 1 from public.bloom_student_isolation_status() s where s.status <> 'ok')
union all
select 'nenhuma função SECURITY DEFINER exposta ao aluno além das previstas (bloom_student_exposure vazio)',
       not exists (select 1 from public.bloom_student_exposure());
