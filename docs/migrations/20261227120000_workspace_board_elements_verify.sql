-- Verificação SOMENTE LEITURA de 20261227120000_workspace_board_elements_manual.sql
-- Todas as linhas devem retornar ok = true. Não grava nada.
-- Cobre RLS, bloqueio de gravação, bloqueio de LEITURA por assinatura e isolamento do Bloom Student.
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
       coalesce((select status = 'ok' from public.bloom_student_isolation_status() where table_name = 'workspace_board_elements'), false)
union all
select 'bloqueio de leitura por assinatura: política RESTRICTIVE bloom_read_gate (SELECT) com bloom_read_allowed()',
       exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = 'workspace_board_elements'
                 and p.policyname = 'bloom_read_gate' and p.permissive = 'RESTRICTIVE' and p.cmd = 'SELECT'
                 and 'authenticated' = any (p.roles) and p.qual like '%bloom_read_allowed()%')
union all
select 'bloqueio de leitura: tabela aparece como bloqueada (bloom_read_gate_status)',
       coalesce((select status = 'bloqueada' from public.bloom_read_gate_status() where table_name = 'workspace_board_elements'), false)
union all
select 'bloqueio de leitura: nenhuma tabela pendente de classificação (bloom_read_gate_unclassified vazia para o quadro)',
       not exists (select 1 from public.bloom_read_gate_unclassified() u where u.table_name = 'workspace_board_elements')
union all
select 'bloqueio de gravação: gatilhos de inserir/editar/apagar instalados',
       (select count(*) = 3 from pg_trigger t where t.tgrelid = 'public.workspace_board_elements'::regclass
          and t.tgname in ('bloom_write_gate_ins', 'bloom_write_gate_upd', 'bloom_write_gate_del') and not t.tgisinternal)
union all
select 'interruptor do bloqueio de leitura ligado (billing_settings.enforce_read_block)',
       coalesce((select s.enforce_read_block from public.billing_settings s limit 1), true);
