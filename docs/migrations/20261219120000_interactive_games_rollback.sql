-- =========================================================================================
-- ROLLBACK de 20261219120000_interactive_games_manual.sql (MANUAL, só com aprovação da dona)
-- ATENÇÃO: remove as tabelas public.interactive_games e interactive_game_sessions (TODOS os jogos e partidas); os
-- links compartilhados deixam de abrir. Não toca no Bloom Student nem em outras tabelas.
-- Reexecutar é seguro.
-- =========================================================================================
begin;
drop function if exists public.interactive_game_check(text, uuid, jsonb);
drop function if exists public.interactive_game_check(text, jsonb);
drop function if exists public.interactive_game_start(text);
drop function if exists public.interactive_game_client_hash(uuid);
drop function if exists public.interactive_game_grade(uuid, text, jsonb, jsonb, jsonb);
drop table if exists public.interactive_game_sessions;
drop trigger if exists interactive_games_validate on public.interactive_games;
drop function if exists public.interactive_games_validate();
drop function if exists public.interactive_game_ready_error(text, jsonb, jsonb);
drop function if exists public.interactive_game_wordsearch_ok(jsonb, jsonb, jsonb);
drop function if exists public.interactive_game_crossword_ok(jsonb, jsonb);
drop function if exists public.interactive_game_alpha(jsonb);
drop function if exists public.interactive_game_word_ok(jsonb, int, int);
drop function if exists public.interactive_game_ids_ok(jsonb);
drop function if exists public.interactive_game_int_ok(jsonb, int, int);
drop function if exists public.interactive_game_opt_text_ok(jsonb, int);
drop function if exists public.interactive_game_text_ok(jsonb, int);
drop function if exists public.interactive_game_trim(text);
drop function if exists public.interactive_game_public(text);
drop function if exists public.interactive_game_play_data(uuid, text, jsonb);
drop function if exists public.interactive_game_oid(uuid, text);
drop function if exists public.interactive_game_letters(text);
drop function if exists public.interactive_game_norm(text);
drop table if exists public.interactive_games;
drop function if exists public.interactive_games_touch();
delete from public.bloom_write_gate_exemptions where table_name in ('interactive_games', 'interactive_game_sessions');
commit;
