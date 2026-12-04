-- Verificação SOMENTE LEITURA de 20261206120000_abacatepay_card_trial_manual.sql
-- Todas as linhas devem retornar ok = true.
select 'colunas de teste grátis em billing_subscriptions' as item,
       (select count(*) = 2 from information_schema.columns where table_schema = 'public'
          and table_name = 'billing_subscriptions' and column_name in ('with_trial', 'trial_ends_at')) as ok
union all
select 'status trialing aceito',
       pg_get_constraintdef((select oid from pg_constraint where conname = 'billing_subscriptions_status_check')) like '%trialing%'
union all
select 'teste grátis de 4 dias',
       public.billing_trial_days() = 4
union all
select 'billing_register_checkout com p_with_trial (versão antiga removida)',
       to_regprocedure('public.billing_register_checkout(uuid, text, text, text, integer, boolean, boolean)') is not null
       and to_regprocedure('public.billing_register_checkout(uuid, text, text, text, integer, boolean)') is null
union all
select 'funções de escrita só para o servidor',
       not has_function_privilege('authenticated', 'public.billing_register_checkout(uuid, text, text, text, integer, boolean, boolean)', 'execute')
       and not has_function_privilege('authenticated', 'public.billing_trial_eligible(uuid, boolean)', 'execute')
       and not has_function_privilege('authenticated', 'public.billing_access_gate(uuid, timestamptz)', 'execute')
union all
select 'my_access_gate disponível para o professor',
       has_function_privilege('authenticated', 'public.my_access_gate()', 'execute')
       and not has_function_privilege('anon', 'public.my_access_gate()', 'execute')
union all
select 'contas existentes não exigem assinatura',
       not exists (select 1 from public.teacher_subscriptions where requires_subscription)
union all
select 'exigência para contas novas começa desligada',
       not (select require_subscription_for_new_accounts from public.billing_settings where id)
union all
select 'billing_settings sem acesso para anon/authenticated',
       not has_table_privilege('authenticated', 'public.billing_settings', 'select')
       and not has_table_privilege('anon', 'public.billing_settings', 'select');
