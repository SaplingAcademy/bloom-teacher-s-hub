-- Verificação SOMENTE LEITURA de 20270102120000_onboarding_monthly_goal_limit_manual.sql
-- Nome sugerido para salvar a consulta: "Bloom — Meta mensal do onboarding: limite e precisão (verificação)"
-- Todas as linhas devem retornar ok = true. Não grava nada.
select 'função do onboarding valida o teto da meta (9.999.999,99)' as item,
       position('9999999.99' in pg_get_functiondef('public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)'::regprocedure)) > 0 as ok
union all
select 'função do onboarding recusa meta abaixo de 1,00 (sem arredondar para 1)',
       position('p_monthly_goal < 1 or' in pg_get_functiondef('public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)'::regprocedure)) > 0
       and position('greatest(1' in pg_get_functiondef('public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)'::regprocedure)) = 0
union all
select 'função do onboarding recusa mais de 2 casas decimais',
       position('p_monthly_goal <> round(p_monthly_goal, 2)' in pg_get_functiondef('public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)'::regprocedure)) > 0
union all
select 'formas de pagamento dos pacotes preservadas (20261230)',
       position('v_method' in pg_get_functiondef('public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)'::regprocedure)) > 0
union all
select 'somente authenticated executa (anon não)',
       has_function_privilege('authenticated', 'public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)', 'execute')
       and not has_function_privilege('anon', 'public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)', 'execute')
union all
select 'business_goals.target_value comporta 9.999.999,99',
       coalesce((select (c.numeric_precision is null or c.numeric_precision - coalesce(c.numeric_scale, 0) >= 7)
                        and (c.numeric_scale is null or c.numeric_scale >= 2)
                   from information_schema.columns c
                  where c.table_schema = 'public' and c.table_name = 'business_goals' and c.column_name = 'target_value'), false);
