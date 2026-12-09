-- Verificação SOMENTE LEITURA de 20261218120000_new_account_paywall_manual.sql
-- Todas as linhas devem retornar ok = true. Não grava nada.
select 'coluna billing_settings.require_subscription_since' as item,
       exists (select 1 from information_schema.columns where table_schema = 'public'
                and table_name = 'billing_settings' and column_name = 'require_subscription_since') as ok
union all
select 'coluna teacher_subscriptions.subscription_exempt (professor não escreve na tabela)',
       exists (select 1 from information_schema.columns where table_schema = 'public'
                and table_name = 'teacher_subscriptions' and column_name = 'subscription_exempt')
       and not has_table_privilege('authenticated', 'public.teacher_subscriptions', 'insert,update,delete')
union all
select 'regra única da conta nova (sem EXECUTE para clientes)',
       to_regprocedure('public.billing_account_requires_subscription(uuid)') is not null
       and not has_function_privilege('authenticated', 'public.billing_account_requires_subscription(uuid)', 'execute')
       and not has_function_privilege('anon', 'public.billing_account_requires_subscription(uuid)', 'execute')
       and to_regprocedure('public.billing_unpaid_account_blocked(uuid)') is not null
       and not has_function_privilege('authenticated', 'public.billing_unpaid_account_blocked(uuid)', 'execute')
       and not has_function_privilege('anon', 'public.billing_unpaid_account_blocked(uuid)', 'execute')
union all
select 'portão de acesso usa a regra única',
       position('billing_account_requires_subscription' in
         pg_get_functiondef('public.billing_access_gate(uuid, timestamp with time zone)'::regprocedure)) > 0
union all
select 'gravações: conta nova sem pagamento bloqueada mesmo com o interruptor desligado',
       position('billing_unpaid_account_blocked' in pg_get_functiondef('public.app_write_allowed()'::regprocedure)) > 0
       and not has_function_privilege('anon', 'public.app_write_allowed()', 'execute')
union all
select 'cadastro marca requires_subscription também pelo corte',
       position('require_subscription_since' in pg_get_functiondef('public.billing_mark_new_account()'::regprocedure)) > 0
union all
select 'classificação do bloqueio completa',
       to_regprocedure('public.bloom_write_gate_unclassified()') is null
       or not exists (select 1 from public.bloom_write_gate_unclassified());

-- ---------------------------------------------------------------------------------------
-- PRÉVIA (somente leitura, rodar à parte antes de definir o corte):
-- quem ficaria bloqueado com um corte em <data>. Troque a data e rode no SQL Editor.
-- ---------------------------------------------------------------------------------------
-- Colunas de auth.users ajudam a reconhecer convidadas (convidado_em preenchido = convite enviado
-- pelo painel do Supabase) e o provedor (google/email); marque as legítimas com subscription_exempt.
-- select s.teacher_id, u.email, u.raw_app_meta_data ->> 'provider' as provedor, u.invited_at as convidado_em,
--        s.created_at, s.plan, s.access_source, s.requires_subscription, s.subscription_exempt,
--        (select g.gate from public.billing_access_gate(s.teacher_id) g) as portao_hoje
--   from public.teacher_subscriptions s
--   left join auth.users u on u.id = s.teacher_id
--  where not s.subscription_exempt
--    and (s.requires_subscription or s.created_at >= timestamptz '2026-12-01 00:00:00-03')
--    and not public.has_role(s.teacher_id, 'super_admin'::public.app_role)
--    and not (s.plan = 'pro' and s.access_source is distinct from 'paid')
--    and not exists (select 1 from public.billing_subscriptions b
--                     where b.teacher_id = s.teacher_id and b.dev_mode = false
--                       and (b.activated_at is not null or b.status in ('trialing', 'active', 'grace')))
--  order by s.created_at;
