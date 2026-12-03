-- Verificação SOMENTE LEITURA de 20261203120000_abacatepay_billing_manual.sql
-- Todas as linhas devem retornar ok = true.
select 'coluna teacher_subscriptions.access_source' as item,
       exists (select 1 from information_schema.columns where table_schema = 'public'
                 and table_name = 'teacher_subscriptions' and column_name = 'access_source') as ok
union all
select 'todo Pro existente tem origem (manual ou paga)',
       not exists (select 1 from public.teacher_subscriptions where plan = 'pro' and access_source is null)
union all
select 'tabelas billing_subscriptions e billing_events existem',
       to_regclass('public.billing_subscriptions') is not null and to_regclass('public.billing_events') is not null
union all
select 'RLS ativa nas duas tabelas',
       (select bool_and(relrowsecurity) from pg_class
         where oid in (to_regclass('public.billing_subscriptions'), to_regclass('public.billing_events')))
union all
select 'professor só lê as próprias assinaturas (1 política de select)',
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'billing_subscriptions') = 1
       and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'billing_subscriptions'
                     and cmd = 'SELECT' and roles = '{authenticated}' and qual like '%auth.uid() = teacher_id%')
union all
select 'authenticated sem INSERT/UPDATE/DELETE nas assinaturas',
       not exists (select 1 from information_schema.role_table_grants
          where grantee in ('authenticated', 'anon', 'PUBLIC') and table_schema = 'public'
            and table_name = 'billing_subscriptions' and privilege_type <> 'SELECT')
       and not exists (select 1 from information_schema.role_table_grants
          where grantee in ('anon', 'PUBLIC') and table_schema = 'public' and table_name = 'billing_subscriptions')
union all
select 'billing_events sem acesso para anon/authenticated',
       not exists (select 1 from information_schema.role_table_grants
          where grantee in ('authenticated', 'anon', 'PUBLIC') and table_schema = 'public' and table_name = 'billing_events')
union all
select 'funções de escrita só para service_role',
       not has_function_privilege('authenticated', 'public.billing_apply_event(jsonb)', 'execute')
       and not has_function_privilege('anon', 'public.billing_apply_event(jsonb)', 'execute')
       and not has_function_privilege('authenticated', 'public.billing_register_checkout(uuid, text, text, text, integer, boolean)', 'execute')
       and not has_function_privilege('authenticated', 'public.billing_teacher_access(uuid, timestamptz)', 'execute')
       and not has_function_privilege('authenticated', 'public.billing_process_event(text)', 'execute')
       and not has_function_privilege('anon', 'public.billing_process_event(text)', 'execute')
       and has_function_privilege('service_role', 'public.billing_apply_event(jsonb)', 'execute')
union all
select 'my_billing_access só para authenticated',
       has_function_privilege('authenticated', 'public.my_billing_access()', 'execute')
       and not has_function_privilege('anon', 'public.my_billing_access()', 'execute')
union all
select 'checkout e assinatura únicos (idempotência)',
       exists (select 1 from pg_constraint where conname = 'billing_subscriptions_provider_checkout_id_key')
       and exists (select 1 from pg_constraint where conname = 'billing_subscriptions_provider_subscription_id_key')
       and exists (select 1 from pg_constraint where conname = 'billing_events_pkey');
-- (continuação) as linhas abaixo também devem retornar ok = true
select 'eventos guardam parâmetros para reprocessar' as item,
       exists (select 1 from information_schema.columns where table_schema = 'public'
                 and table_name = 'billing_events' and column_name = 'params') as ok
union all
select 'carência só no Pix (5 dias) e nenhuma no cartão',
       public.billing_grace_days('PIX') = 5 and public.billing_grace_days('CARD') = 0;
