-- Verificação SOMENTE LEITURA de 20261227120000_workspace_board_elements_manual.sql
-- Todas as linhas devem retornar ok = true. Não grava nada.
select 'tabela criada com RLS' as item,
       coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.workspace_board_elements')), false) as ok
union all
select 'cliente lê/grava só por RLS; anônimo sem acesso',
       has_table_privilege('authenticated', 'public.workspace_board_elements', 'select,insert,update,delete')
       and not has_table_privilege('anon', 'public.workspace_board_elements', 'select,insert,update,delete')
union all
select 'quatro políticas (ler, criar, editar, apagar)',
       (select count(*) = 4 from pg_policies where schemaname = 'public' and tablename = 'workspace_board_elements'
          and policyname like 'workspace_board_elements_%')
union all
select 'autor e quadro imutáveis (trigger)',
       exists (select 1 from pg_trigger where tgname = 'workspace_board_elements_guard' and not tgisinternal)
union all
select 'tabela classificada no bloqueio de gravações (bloom_write_gate_unclassified() deve continuar vazia)',
       not exists (select 1 from public.bloom_write_gate_unclassified() u where u::text like '(workspace_board_elements,%')
union all
select 'isolamento do Bloom Student ok',
       coalesce((select status = 'ok' from public.bloom_student_isolation_status() where table_name = 'workspace_board_elements'), false);
