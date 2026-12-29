-- Verificação SOMENTE LEITURA de 20261229120000_package_methods_optional_lessons_manual.sql
-- Nome sugerido para salvar a consulta: "Bloom — Pacotes: formas de pagamento e aulas opcionais (verificação)"
-- Todas as linhas devem retornar ok = true. Não grava nada.
select 'packages.lessons aceita vazio (NULL)' as item,
       exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'packages'
                  and column_name = 'lessons' and is_nullable = 'YES') as ok
union all
select 'RPC do onboarding grava o method enviado (sem fixar Pix)',
       position('v_method' in pg_get_functiondef('public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)'::regprocedure)) > 0
       and position('%L%s' in pg_get_functiondef('public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)'::regprocedure)) = 0
union all
select 'RPC continua SECURITY DEFINER com search_path vazio',
       (select prosecdef and coalesce(array_to_string(proconfig, ','), '') like '%search_path=""%'
          from pg_proc where oid = 'public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)'::regprocedure)
union all
select 'RPC executável só pelo professor autenticado (nunca anon/PUBLIC)',
       has_function_privilege('authenticated', 'public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)', 'execute')
       and not has_function_privilege('anon', 'public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)', 'execute')
       and not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                        where p.oid = 'public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)'::regprocedure
                          and a.grantee = 0 and a.privilege_type = 'EXECUTE')
       and (to_regrole('bloom_student') is null
            or not has_function_privilege('bloom_student', 'public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)', 'execute'))
union all
select 'regras do bloqueio mantidas (primeira configuração para contas sem assinatura)',
       position('v_initial_only' in pg_get_functiondef('public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)'::regprocedure)) > 0
       and position('bloom_onboarding_setup_passes' in pg_get_functiondef('public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)'::regprocedure)) > 0;
