-- Verificação SOMENTE LEITURA de 20261213120000_onboarding_write_gate_manual.sql
-- Todas as linhas devem retornar ok = true. Não grava nada.
select 'RPC da configuração inicial do onboarding' as item,
       to_regprocedure('public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)') is not null as ok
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
select 'permissão de onboarding interna (sem EXECUTE para clientes)',
       to_regprocedure('public.bloom_write_gate_onboarding_pass(text)') is not null
       and not has_function_privilege('authenticated', 'public.bloom_write_gate_onboarding_pass(text)', 'execute')
       and not has_function_privilege('anon', 'public.bloom_write_gate_onboarding_pass(text)', 'execute')
union all
select 'tabela de permissões interna: RLS ativa, sem acesso para clientes, isenta com motivo',
       to_regclass('public.bloom_onboarding_setup_passes') is not null
       and (select relrowsecurity from pg_class where oid = 'public.bloom_onboarding_setup_passes'::regclass)
       and not has_table_privilege('authenticated', 'public.bloom_onboarding_setup_passes', 'select,insert,update,delete')
       and not has_table_privilege('anon', 'public.bloom_onboarding_setup_passes', 'select,insert,update,delete')
       and exists (select 1 from public.bloom_write_gate_exemptions where table_name = 'bloom_onboarding_setup_passes')
union all
select 'nenhuma permissão de onboarding pendente (o RPC apaga a sua)',
       not exists (select 1 from public.bloom_onboarding_setup_passes)
union all
select 'permissão limitada a packages, business_goals e teacher_time_off',
       position('array[''packages'', ''business_goals'', ''teacher_time_off'']' in
         pg_get_functiondef('public.bloom_write_gate_onboarding_pass(text)'::regprocedure)) > 0
union all
select 'gatilho do bloqueio aceita a permissão só em INSERT de linhas próprias',
       position('bloom_write_gate_onboarding_pass' in pg_get_functiondef('public.bloom_write_gate_guard()'::regprocedure)) > 0
       and position('tg_op = ''INSERT''' in pg_get_functiondef('public.bloom_write_gate_guard()'::regprocedure)) > 0
union all
select 'regra central inalterada (app_write_allowed sem exceção de onboarding)',
       position('onboarding' in pg_get_functiondef('public.app_write_allowed()'::regprocedure)) = 0
union all
select 'tabelas do onboarding continuam protegidas (3 gatilhos cada)',
       (select count(*) from pg_trigger t
         where t.tgname like 'bloom_write_gate%' and not t.tgisinternal
           and t.tgrelid in ('public.packages'::regclass, 'public.business_goals'::regclass, 'public.teacher_time_off'::regclass)) = 9
union all
select 'tabelas do onboarding não foram isentas',
       not exists (select 1 from public.bloom_write_gate_exemptions
                    where table_name in ('packages', 'business_goals', 'teacher_time_off'))
union all
select 'RLS continua ativa nas tabelas do onboarding',
       (select bool_and(c.relrowsecurity) from pg_class c
         where c.oid in ('public.packages'::regclass, 'public.business_goals'::regclass, 'public.teacher_time_off'::regclass))
union all
select 'classificação do bloqueio completa',
       not exists (select 1 from public.bloom_write_gate_unclassified());
