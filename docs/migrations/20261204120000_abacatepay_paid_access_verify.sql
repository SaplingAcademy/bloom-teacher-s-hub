-- Verificação SOMENTE LEITURA de 20261204120000_abacatepay_paid_access_manual.sql
-- Todas as linhas devem retornar ok = true.
select 'trigger de acesso pago em billing_subscriptions' as item,
       exists (select 1 from pg_trigger where tgname = 'billing_subscriptions_grant_paid_access' and not tgisinternal) as ok
union all
select 'função do trigger não executável por anon/authenticated',
       not has_function_privilege('authenticated', 'public.billing_grant_paid_access()', 'execute')
       and not has_function_privilege('anon', 'public.billing_grant_paid_access()', 'execute')
union all
select 'Etapa 2 na versão final (billing_process_event)',
       to_regprocedure('public.billing_process_event(text)') is not null
union all
select 'sandbox não concede Pro (trigger só para dev_mode = false)',
       (select pg_get_triggerdef(oid) from pg_trigger where tgname = 'billing_subscriptions_grant_paid_access') like '%dev_mode = false%'
       and pg_get_functiondef('public.billing_grant_paid_access()'::regprocedure) like '%if new.dev_mode then%'
union all
select 'acesso comercial ignora assinaturas de sandbox',
       pg_get_functiondef('public.billing_teacher_access(uuid, timestamptz)'::regprocedure) like '%b.dev_mode = false%'
union all
select 'Pro manual existente continua manual',
       not exists (select 1 from public.teacher_subscriptions where plan = 'pro' and access_source is null);
