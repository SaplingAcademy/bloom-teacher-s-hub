-- =========================================================================================
-- Verificação de 20261217120000 (exclusão de conta). Somente leitura.
-- Nome sugerido: "Bloom — Exclusão de conta (verificação)". Todas as linhas devem vir com ok = true.
-- =========================================================================================
select 'tabela account_deletion_requests com RLS' as check,
       coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.account_deletion_requests')), false) as ok
union all
select 'authenticated/anon sem acesso aos pedidos',
       to_regclass('public.account_deletion_requests') is not null
       and not has_table_privilege('authenticated', 'public.account_deletion_requests', 'select')
       and not has_table_privilege('anon', 'public.account_deletion_requests', 'select')
union all
select 'funções existem e só service_role executa',
       (select bool_and(to_regprocedure(f) is not null
                        and has_function_privilege('service_role', f, 'execute')
                        and not has_function_privilege('authenticated', f, 'execute')
                        and not has_function_privilege('anon', f, 'execute'))
          from unnest(array['public.account_deletion_begin(uuid)',
                            'public.account_deletion_mark(uuid, text, jsonb, text, integer)',
                            'public.account_deletion_storage_objects(uuid)',
                            'public.account_deletion_execute(uuid)']) f)
union all
select 'histórico de cobrança protegido pelo gatilho (FK RESTRICT substituída)',
       exists (select 1 from pg_trigger where tgname = 'account_deletion_profile_guard'
                 and tgrelid = 'public.profiles'::regclass and not tgisinternal)
       and not exists (select 1 from pg_constraint where conrelid = 'public.billing_subscriptions'::regclass
                         and contype = 'f' and confrelid = 'public.profiles'::regclass)
union all
select 'dono das funções pode apagar auth.users (exclusão atômica)',
       has_table_privilege((select proowner::regrole::text from pg_proc
                             where oid = to_regprocedure('public.account_deletion_execute(uuid)')),
                           'auth.users', 'delete')
union all
select 'tabela classificada no bloqueio de gravações',
       exists (select 1 from public.bloom_write_gate_exemptions where table_name = 'account_deletion_requests')
union all
select 'nenhum pedido preso em andamento há mais de 1 dia',
       not exists (select 1 from public.account_deletion_requests
                    where status not in ('completed', 'failed') and updated_at < now() - interval '1 day');
