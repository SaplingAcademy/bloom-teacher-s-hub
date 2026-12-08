-- Verificação SOMENTE LEITURA de 20261219120000_interactive_games_manual.sql
-- Todas as linhas devem retornar ok = true. Não grava nada.
select 'tabela interactive_games com RLS' as item,
       to_regclass('public.interactive_games') is not null
       and (select relrowsecurity from pg_class where oid = 'public.interactive_games'::regclass) as ok
union all
select 'quatro políticas, todas por teacher_id = auth.uid()',
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'interactive_games'
          and coalesce(qual, '') || coalesce(with_check, '') like '%teacher_id = ( SELECT auth.uid()%') = 4
union all
select 'anon sem acesso à tabela',
       not has_table_privilege('anon', 'public.interactive_games', 'select,insert,update,delete')
union all
select 'link público e correção executáveis por anon/authenticated (nunca PUBLIC)',
       has_function_privilege('anon', 'public.interactive_game_public(text)', 'execute')
       and has_function_privilege('anon', 'public.interactive_game_start(text)', 'execute')
       and has_function_privilege('anon', 'public.interactive_game_check(text, uuid, jsonb)', 'execute')
       and to_regprocedure('public.interactive_game_check(text, jsonb)') is null
       and not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                        where p.oid in ('public.interactive_game_public(text)'::regprocedure,
                                        'public.interactive_game_start(text)'::regprocedure,
                                        'public.interactive_game_check(text, uuid, jsonb)'::regprocedure)
                          and a.grantee = 0 and a.privilege_type = 'EXECUTE')
union all
select 'funções internas sem EXECUTE para clientes',
       not has_function_privilege('anon', 'public.interactive_game_play_data(uuid, text, jsonb)', 'execute')
       and not has_function_privilege('authenticated', 'public.interactive_game_play_data(uuid, text, jsonb)', 'execute')
       and not has_function_privilege('authenticated', 'public.interactive_game_oid(uuid, text)', 'execute')
       and not has_function_privilege('anon', 'public.interactive_game_grade(uuid, text, jsonb, jsonb, jsonb)', 'execute')
       and not has_function_privilege('anon', 'public.interactive_game_ready_error(text, jsonb, jsonb)', 'execute')
union all
select 'Bloom Student não executa as funções',
       to_regrole('bloom_student') is null
       or (not has_function_privilege('bloom_student', 'public.interactive_game_public(text)', 'execute')
           and not has_function_privilege('bloom_student', 'public.interactive_game_start(text)', 'execute')
           and not has_function_privilege('bloom_student', 'public.interactive_game_check(text, uuid, jsonb)', 'execute'))
union all
select 'tabela protegida pelo bloqueio de assinatura (3 gatilhos)',
       (select count(*) from pg_trigger t where t.tgname like 'bloom_write_gate%' and not t.tgisinternal
          and t.tgrelid = 'public.interactive_games'::regclass) = 3
union all
select 'validação de "pronto" no servidor (gatilho interactive_games_validate)',
       exists (select 1 from pg_trigger where tgname = 'interactive_games_validate' and not tgisinternal
                 and tgrelid = 'public.interactive_games'::regclass)
union all
select 'partidas: tabela interna com RLS, sem acesso de clientes, isenta do bloqueio com motivo',
       to_regclass('public.interactive_game_sessions') is not null
       and (select relrowsecurity from pg_class where oid = 'public.interactive_game_sessions'::regclass)
       and not has_table_privilege('anon', 'public.interactive_game_sessions', 'select,insert,update,delete')
       and not has_table_privilege('authenticated', 'public.interactive_game_sessions', 'select,insert,update,delete')
       and exists (select 1 from public.bloom_write_gate_exemptions where table_name = 'interactive_game_sessions' and length(reason) > 20)
union all
select 'classificação do bloqueio completa',
       not exists (select 1 from public.bloom_write_gate_unclassified())
union all
select 'isolamento do Bloom Student ok',
       not exists (select 1 from public.bloom_student_isolation_status() s where s.status <> 'ok');
