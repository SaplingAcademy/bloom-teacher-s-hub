-- =========================================================================================
-- Bloom — Biblioteca de jogos (20261228120000) — ROLLBACK MANUAL
-- Remove favoritos, denúncias, RPCs, gatilho e colunas de biblioteca. Os jogos (blueprints) e os
-- links públicos continuam intactos; metadados de idioma/publicação/autoria são perdidos.
-- Idempotente. Aplicar no SQL Editor somente com aprovação da dona do projeto.
-- =========================================================================================
begin;
set local client_min_messages = warning;

drop function if exists public.game_library_list(text, text, text, text, text, integer, integer);
drop function if exists public.game_library_get(uuid);
drop function if exists public.game_library_copy(uuid, text);
drop function if exists public.game_library_admin_reports();
drop function if exists public.game_library_admin_moderate(uuid, text, text);
drop function if exists public.game_library_assert_read();

drop table if exists public.game_library_reports;
drop table if exists public.game_library_favorites;
drop function if exists public.game_library_visible(uuid);
drop function if exists public.game_library_reportable(uuid);

do $$
begin
  if to_regclass('public.interactive_games') is not null then
    drop trigger if exists interactive_games_library_guard on public.interactive_games;
    alter table public.interactive_games drop constraint if exists interactive_games_library_check;
    alter table public.interactive_games drop constraint if exists interactive_games_source_game_fk;
    alter table public.interactive_games drop constraint if exists interactive_games_source_teacher_fk;
    drop index if exists public.interactive_games_teacher_lang_idx;
    drop index if exists public.interactive_games_published_idx;
    drop index if exists public.interactive_games_published_lang_kind_idx;
    drop index if exists public.interactive_games_search_idx;
    drop index if exists public.interactive_games_source_idx;
    alter table public.interactive_games
      drop column if exists search, drop column if exists schema_version, drop column if exists engine_version,
      drop column if exists language, drop column if exists level, drop column if exists audience,
      drop column if exists theme, drop column if exists tags, drop column if exists visibility,
      drop column if exists published_at, drop column if exists source_game_id,
      drop column if exists source_teacher_id, drop column if exists moderation_removed_at,
      drop column if exists moderation_reason;
  end if;
end $$;

drop function if exists public.interactive_games_library_guard();
drop function if exists public.game_library_is_api_client();
drop function if exists public.game_library_publish_error(text, text, timestamptz, jsonb, jsonb);
drop function if exists public.interactive_game_preview_safe(text, jsonb);
drop function if exists public.interactive_game_preview(text, jsonb);
drop function if exists public.interactive_game_item_count(text, jsonb);
drop function if exists public.interactive_game_main_list(text, jsonb);
drop function if exists public.game_library_tags_ok(text[]);

-- Tira os nomes da lista revisada do bloqueio de leitura (se instalado).
do $$
declare
  v_current text[];
begin
  if to_regprocedure('bloom_gated.reviewed_open_names()') is null then return; end if;
  execute 'select bloom_gated.reviewed_open_names()' into v_current;
  execute format($f$
    create or replace function bloom_gated.reviewed_open_names()
    returns text[] language sql immutable set search_path = '' as $b$ select %L::text[] $b$ $f$,
    (select coalesce(array_agg(x order by x), '{}') from unnest(v_current) x where x not like 'game\_library\_%'));
  revoke all on function bloom_gated.reviewed_open_names() from public, anon, authenticated;
  grant execute on function bloom_gated.reviewed_open_names() to service_role;
end $$;

commit;
