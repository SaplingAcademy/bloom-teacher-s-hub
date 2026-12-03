-- Verificação SOMENTE LEITURA de 20261205120000_abacatepay_finalize_manual.sql
-- Todas as linhas devem retornar ok = true.
select 'coluna cancel_requested_at em billing_subscriptions' as item,
       exists (select 1 from information_schema.columns where table_schema = 'public'
                 and table_name = 'billing_subscriptions' and column_name = 'cancel_requested_at') as ok
union all
select 'billing_set_cancel_request só para o servidor',
       has_function_privilege('service_role', 'public.billing_set_cancel_request(uuid, uuid, boolean)', 'execute')
       and not has_function_privilege('authenticated', 'public.billing_set_cancel_request(uuid, uuid, boolean)', 'execute')
       and not has_function_privilege('anon', 'public.billing_set_cancel_request(uuid, uuid, boolean)', 'execute')
union all
select 'cancelamento NOW sem pedido do professor encerra o acesso',
       pg_get_functiondef('public.billing_process_event(text)'::regprocedure) like '%cancel_requested_at is null%'
union all
select 'teacher_has_pro_access só para o servidor',
       not has_function_privilege('authenticated', 'public.teacher_has_pro_access(uuid)', 'execute')
       and not has_function_privilege('anon', 'public.teacher_has_pro_access(uuid)', 'execute')
union all
select 'Academy, Biblioteca e Placement usam o Pro efetivo',
       pg_get_functiondef('public.can_access_academy(uuid)'::regprocedure) like '%teacher_has_pro_access%'
       and pg_get_functiondef('public.assert_library_resource_access(text)'::regprocedure) like '%teacher_has_pro_access%'
       and pg_get_functiondef('public.placement_access_allowed()'::regprocedure) like '%teacher_has_pro_access%'
union all
select 'todo Pro manual continua com acesso Pro',
       not exists (select 1 from public.teacher_subscriptions s
                    where s.plan = 'pro' and s.access_source is distinct from 'paid'
                      and not public.teacher_has_pro_access(s.teacher_id))
union all
select 'sandbox continua sem efeito comercial',
       pg_get_functiondef('public.billing_teacher_access(uuid, timestamptz)'::regprocedure) like '%b.dev_mode = false%';
