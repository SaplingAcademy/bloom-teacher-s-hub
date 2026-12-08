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
                            'public.account_deletion_storage_pending(uuid, integer)',
                            'public.account_deletion_storage_done(uuid, text, text[], text)',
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
select 'fila de arquivos com RLS e sem acesso de authenticated/anon',
       coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.account_deletion_storage_queue')), false)
       and not has_table_privilege('authenticated', 'public.account_deletion_storage_queue', 'select')
       and not has_table_privilege('anon', 'public.account_deletion_storage_queue', 'select')
union all
select 'listagem interna de arquivos sem EXECUTE para clientes',
       to_regprocedure('public.account_deletion_list_storage(uuid)') is not null
       and not has_function_privilege('authenticated', 'public.account_deletion_list_storage(uuid)', 'execute')
       and not has_function_privilege('anon', 'public.account_deletion_list_storage(uuid)', 'execute')
union all
select 'tabelas classificadas no bloqueio de gravações',
       (select count(*) = 2 from public.bloom_write_gate_exemptions
         where table_name in ('account_deletion_requests', 'account_deletion_storage_queue'))
union all
select 'nenhum pedido preso em andamento há mais de 1 dia',
       not exists (select 1 from public.account_deletion_requests
                    where status not in ('completed', 'failed', 'cleanup_pending') and updated_at < now() - interval '1 day')
union all
select 'nenhuma limpeza de arquivos pendente há mais de 1 dia (rodar /api/cron/account-deletion-cleanup)',
       not exists (select 1 from public.account_deletion_requests
                    where status = 'cleanup_pending' and updated_at < now() - interval '1 day');
