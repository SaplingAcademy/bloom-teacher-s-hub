-- =========================================================================================
-- ROLLBACK de 20261227120000_workspace_board_elements_manual.sql
-- ATENÇÃO: apaga os elementos livres dos quadros (traços, formas, textos, imagens, recursos).
-- Os post-its (workspace_notes), conexões e imagens de notas NÃO são afetados.
-- Exporte antes, se precisar:  select * from public.workspace_board_elements;
-- Reexecutar é seguro.
-- =========================================================================================
begin;
drop table if exists public.workspace_board_elements;
drop function if exists public.workspace_board_elements_guard();
delete from public.bloom_write_gate_exemptions where table_name = 'workspace_board_elements';
commit;
