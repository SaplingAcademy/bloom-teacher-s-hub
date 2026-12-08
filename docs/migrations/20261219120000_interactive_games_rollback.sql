-- =========================================================================================
-- ROLLBACK de 20261219120000_interactive_games_manual.sql (MANUAL, só com aprovação da dona)
-- ATENÇÃO: remove a tabela public.interactive_games e TODOS os jogos interativos criados; os
-- links compartilhados deixam de abrir. Não toca no Bloom Student nem em outras tabelas.
-- Reexecutar é seguro.
-- =========================================================================================
begin;
drop function if exists public.interactive_game_check(text, jsonb);
drop function if exists public.interactive_game_public(text);
drop function if exists public.interactive_game_play_data(uuid, text, jsonb);
drop function if exists public.interactive_game_oid(uuid, text);
drop function if exists public.interactive_game_letters(text);
drop function if exists public.interactive_game_norm(text);
drop table if exists public.interactive_games;
drop function if exists public.interactive_games_touch();
delete from public.bloom_write_gate_exemptions where table_name = 'interactive_games';
commit;
