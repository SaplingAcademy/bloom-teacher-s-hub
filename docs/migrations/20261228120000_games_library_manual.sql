-- =========================================================================================
-- Bloom — Biblioteca de jogos educacionais (blueprints, idiomas, comunidade, favoritos) — MANUAL
-- Aplicar no SQL Editor do Supabase SOMENTE com aprovação da dona do projeto.
--
-- REQUER (o PRECHECK confere e aborta a transação inteira se faltar algo):
--   20261105040000 (has_role / app_role), 20261207120000 (bloom_write_gate_protect),
--   20261208120000 (bloom_student_isolate / bloom_student_lock_functions),
--   20261219120000 + 20261220120000 (public.interactive_games).
-- RECOMENDADO ANTES: 20261223120000 + 20261224120000 (bloqueio de LEITURA). Este arquivo funciona com
--   ou sem eles: as RPCs novas chamam bloom_read_gate_assert() quando ele existe, e as tabelas novas
--   entram no bloqueio de leitura por bloom_write_gate_protect (que, com 20261223, também sincroniza a
--   leitura). Se 20261223/20261224 forem (re)aplicados DEPOIS deste arquivo, reaplique este arquivo em
--   seguida (idempotente) para registrar as RPCs novas na lista revisada e manter
--   bloom_read_gate_rpc_review() vazia.
--
-- ARQUITETURA (blueprint = dados; motor = código; biblioteca = organização)
--   * O blueprint continua sendo a linha de public.interactive_games: kind (motor) + content (jsonb,
--     conteúdo da instância) + settings (jsonb). Nada de HTML, JS, imagens em base64 (já recusadas:
--     imagem só por URL https), estado de tela ou progresso de aluno. O motor (src/lib/games +
--     src/components/games) reconstrói o jogo deterministicamente ao abrir.
--   * Colunas novas: schema_version / engine_version (versionamento; jogos antigos = 1), language (código
--     ISO 639 do CONTEÚDO, independente do idioma da interface; NULL = jogos antigos sem idioma),
--     level (CEFR), audience, theme, tags, visibility (private|published), published_at, autoria de
--     cópias (source_game_id / source_teacher_id) e moderação mínima (moderation_removed_at/_reason),
--     mais search (tsvector gerado) para a busca.
--   * Estados: rascunho = status draft; privado = ready + private; publicado = ready + published.
--   * game_library_favorites: só uma referência (professor, jogo); nunca copia o blueprint.
--   * game_library_reports: denúncia mínima (uma por professor e jogo); só super_admin trata.
--   * RPCs (SECURITY DEFINER, só authenticated, portão de leitura primeiro):
--       game_library_list    — cards com metadados leves (sem content), paginação, filtros, busca;
--       game_library_get     — blueprint completo de um jogo próprio ou publicado (jogar / usar modelo);
--       game_library_copy    — "Usar como modelo": nova linha do professor, privada, com autoria;
--       game_library_admin_reports / game_library_admin_moderate — super_admin (retirar ou arquivar).
--     Auxiliares de política (true/false): game_library_visible, game_library_reportable.
--   * RLS de interactive_games NÃO muda (professor só lê/grava as próprias linhas). Outro professor
--     nunca lê a tabela: vê jogos publicados só pelas RPCs, sem teacher_id, share_token nem estado
--     do link. Publicar é um UPDATE do próprio jogo; o gatilho valida no servidor (pronto, idioma,
--     sem arquivo privado/assinado, não retirado pela moderação) — erro 23514 GAME_PUBLISH_INVALID.
--
-- O QUE NÃO MUDA: jogos existentes (linhas e links públicos), RPCs públicas dos links, Bloom Student
-- (student_game_*), cobrança, autenticação, onboarding.
-- ROLLBACK: 20261228120000_games_library_rollback.sql. Reexecutar este arquivo é seguro.
-- =========================================================================================
begin;
set local client_min_messages = warning;

do $$
begin
  if to_regclass('public.interactive_games') is null then
    raise exception 'PRECHECK: aplique antes 20261219120000_interactive_games_manual.sql';
  end if;
  if to_regprocedure('public.bloom_write_gate_protect(regclass)') is null then
    raise exception 'PRECHECK: aplique antes 20261207120000_subscription_write_gate_manual.sql';
  end if;
  if to_regprocedure('public.bloom_student_isolate(regclass)') is null
     or to_regprocedure('public.bloom_student_lock_functions()') is null then
    raise exception 'PRECHECK: aplique antes 20261208120000_bloom_student_portal_manual.sql';
  end if;
  if to_regprocedure('public.has_role(uuid, public.app_role)') is null then
    raise exception 'PRECHECK: aplique antes 20261105040000_roles_plans_manual.sql (has_role)';
  end if;
end $$;

-- ----------------------------------------------------------------------------------------
-- 1. Blueprint: metadados de biblioteca em interactive_games
-- ----------------------------------------------------------------------------------------
create or replace function public.game_library_tags_ok(p text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(cardinality(p), 0) <= 8
     and coalesce((select bool_and(char_length(t) between 1 and 30 and t = btrim(t)) from unnest(p) t), true)
$$;
revoke all on function public.game_library_tags_ok(text[]) from public, anon, authenticated;
-- usada na CHECK da tabela, avaliada com os privilégios de quem grava (função pura, sem dados)
grant execute on function public.game_library_tags_ok(text[]) to authenticated, service_role;

alter table public.interactive_games
  add column if not exists schema_version     integer not null default 1,
  add column if not exists engine_version     integer not null default 1,
  add column if not exists language           text,
  add column if not exists level              text,
  add column if not exists audience           text,
  add column if not exists theme              text not null default '',
  add column if not exists tags               text[] not null default '{}',
  add column if not exists visibility         text not null default 'private',
  add column if not exists published_at       timestamptz,
  add column if not exists source_game_id     uuid,
  add column if not exists source_teacher_id  uuid,
  add column if not exists moderation_removed_at timestamptz,
  add column if not exists moderation_reason  text;

alter table public.interactive_games
  add column if not exists search tsvector generated always as (
    to_tsvector('simple'::regconfig, coalesce(title, '') || ' ' || coalesce(theme, '') || ' ' || coalesce(description, ''))
  ) stored;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'interactive_games_source_game_fk') then
    alter table public.interactive_games add constraint interactive_games_source_game_fk
      foreign key (source_game_id) references public.interactive_games(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'interactive_games_source_teacher_fk') then
    alter table public.interactive_games add constraint interactive_games_source_teacher_fk
      foreign key (source_teacher_id) references auth.users(id) on delete set null;
  end if;
end $$;

alter table public.interactive_games drop constraint if exists interactive_games_library_check;
alter table public.interactive_games add constraint interactive_games_library_check check (
  schema_version between 1 and 1000 and engine_version between 1 and 1000
  and (language is null or language ~ '^[a-z]{2,3}$')
  and (level is null or level in ('A1', 'A2', 'B1', 'B2', 'C1', 'C2'))
  and (audience is null or audience in ('kids', 'teens', 'adults', 'all'))
  and char_length(theme) <= 60
  and public.game_library_tags_ok(tags)
  and visibility in ('private', 'published')
  and (moderation_reason is null or char_length(moderation_reason) <= 300)
  -- publicado = pronto, com idioma, data de publicação e sem retirada pela moderação
  and (visibility = 'private'
       or (status = 'ready' and language is not null and published_at is not null and moderation_removed_at is null))
);

create index if not exists interactive_games_teacher_lang_idx
  on public.interactive_games (teacher_id, language, updated_at desc);
create index if not exists interactive_games_published_idx
  on public.interactive_games (published_at desc, id) where visibility = 'published';
create index if not exists interactive_games_published_lang_kind_idx
  on public.interactive_games (language, kind, published_at desc) where visibility = 'published';
create index if not exists interactive_games_search_idx on public.interactive_games using gin (search);
create index if not exists interactive_games_source_idx on public.interactive_games (source_game_id)
  where source_game_id is not null;

-- Contagem e prévia leves derivadas do blueprint (cards sem carregar o content no navegador).
-- A prévia nunca traz respostas: termos/frentes/perguntas/pistas/grupos; lacunas viram "___".
create or replace function public.interactive_game_main_list(p_kind text, c jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case p_kind
    when 'crossword' then c -> 'entries'   when 'wordsearch' then c -> 'words'
    when 'matching' then c -> 'pairs'      when 'memory' then c -> 'pairs'
    when 'quiz' then c -> 'questions'      when 'flashcards' then c -> 'cards'
    when 'wheel' then c -> 'items'         when 'anagram' then c -> 'words'
    when 'word_order' then c -> 'sentences' when 'cloze' then c -> 'sentences'
    when 'groups' then c -> 'items'        when 'true_false' then c -> 'statements'
  end
$$;

create or replace function public.interactive_game_item_count(p_kind text, c jsonb)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case when jsonb_typeof(public.interactive_game_main_list(p_kind, c)) = 'array'
              then jsonb_array_length(public.interactive_game_main_list(p_kind, c)) else 0 end
$$;

create or replace function public.interactive_game_preview(p_kind text, c jsonb)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(left(s, 40) order by n), '{}'::text[])
    from (
      select btrim(case p_kind
               when 'crossword' then e ->> 'clue'
               when 'wordsearch' then e ->> 'text'
               when 'matching' then e ->> 'term'
               when 'memory' then e ->> 'term'
               when 'quiz' then e ->> 'prompt'
               when 'flashcards' then e ->> 'front'
               when 'wheel' then e ->> 'text'
               when 'anagram' then e ->> 'hint'
               when 'word_order' then e ->> 'hint'
               when 'cloze' then regexp_replace(coalesce(e ->> 'text', ''), '\[[^\]]*\]', '___', 'g')
               when 'true_false' then e ->> 'text'
             end) as s, n
        from jsonb_array_elements(
               case when jsonb_typeof(public.interactive_game_main_list(p_kind, c)) = 'array'
                    then public.interactive_game_main_list(p_kind, c) else '[]'::jsonb end)
             with ordinality as x(e, n)
       where n <= 6
    ) t
   where coalesce(s, '') <> ''
$$;

-- grupos: a prévia são os nomes dos grupos (os itens revelariam a classificação)
create or replace function public.interactive_game_preview_safe(p_kind text, c jsonb)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case when p_kind = 'groups'
              then coalesce((select array_agg(left(btrim(g ->> 'name'), 40) order by n)
                               from jsonb_array_elements(case when jsonb_typeof(c -> 'groups') = 'array'
                                                              then c -> 'groups' else '[]'::jsonb end)
                                    with ordinality as x(g, n)
                              where n <= 4 and coalesce(btrim(g ->> 'name'), '') <> ''), '{}'::text[])
              else (public.interactive_game_preview(p_kind, c))[1:4] end
$$;

revoke all on function public.interactive_game_main_list(text, jsonb) from public, anon, authenticated;
revoke all on function public.interactive_game_item_count(text, jsonb) from public, anon, authenticated;
revoke all on function public.interactive_game_preview(text, jsonb) from public, anon, authenticated;
revoke all on function public.interactive_game_preview_safe(text, jsonb) from public, anon, authenticated;

-- Motivo que impede publicar (NULL = publicável). Mesmo código que o navegador mostra.
create or replace function public.game_library_publish_error(
  p_status text, p_language text, p_removed timestamptz, p_content jsonb, p_settings jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_removed is not null then 'removedByModeration'
    when p_status is distinct from 'ready' then 'notReady'
    when p_language is null then 'languageRequired'
    -- arquivos privados/assinados (Storage do Bloom ou qualquer link com token) não vão para a comunidade
    when (coalesce(p_content, '{}'::jsonb)::text || coalesce(p_settings, '{}'::jsonb)::text)
           ~* '(/storage/v1/object/(sign|authenticated)/|[?&](token|signature|x-amz-signature)=)' then 'privateFile'
  end
$$;
revoke all on function public.game_library_publish_error(text, text, timestamptz, jsonb, jsonb) from public, anon, authenticated;

-- Chamada de cliente da API (PostgREST): o JWT diz o papel. SQL Editor / service_role / pg_cron não.
create or replace function public.game_library_is_api_client()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '')
         in ('authenticated', 'anon', 'bloom_student')
$$;
revoke all on function public.game_library_is_api_client() from public, anon, authenticated;

-- Guarda: autoria e moderação só mudam pelas RPCs; rascunho nunca fica publicado; publicar é validado.
create or replace function public.interactive_games_library_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client boolean := public.game_library_is_api_client();
  v_error text;
begin
  if v_client then
    if tg_op = 'INSERT' then
      if coalesce(current_setting('bloom.game_library_copy', true), '') is distinct from coalesce(new.source_game_id::text, '') then
        new.source_game_id := null;
        new.source_teacher_id := null;
      end if;
      new.moderation_removed_at := null;
      new.moderation_reason := null;
    elsif coalesce(current_setting('bloom.game_library_moderation', true), '') <> new.id::text then
      new.source_game_id := old.source_game_id;
      new.source_teacher_id := old.source_teacher_id;
      new.moderation_removed_at := old.moderation_removed_at;
      new.moderation_reason := old.moderation_reason;
    end if;
  end if;

  if new.status = 'draft' then
    new.visibility := 'private';
  end if;

  if new.visibility = 'published' then
    v_error := public.game_library_publish_error(new.status, new.language, new.moderation_removed_at,
                                                 new.content, new.settings);
    if v_error is not null then
      raise exception using errcode = '23514', message = 'GAME_PUBLISH_INVALID', detail = v_error,
        hint = 'O jogo continua salvo como privado.';
    end if;
    if tg_op = 'INSERT' or old.visibility is distinct from 'published' or new.published_at is null then
      new.published_at := now();
    elsif tg_op = 'UPDATE' then
      new.published_at := old.published_at;
    end if;
  else
    new.published_at := null;
  end if;
  return new;
end;
$$;
revoke all on function public.interactive_games_library_guard() from public, anon, authenticated;

drop trigger if exists interactive_games_library_guard on public.interactive_games;
create trigger interactive_games_library_guard before insert or update on public.interactive_games
  for each row execute function public.interactive_games_library_guard();

-- ----------------------------------------------------------------------------------------
-- 2. Auxiliares de política (só true/false para o próprio usuário)
-- ----------------------------------------------------------------------------------------
create or replace function public.game_library_visible(p_game uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.interactive_games g
                  where g.id = p_game and (g.teacher_id = (select auth.uid()) or g.visibility = 'published'))
$$;

create or replace function public.game_library_reportable(p_game uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.interactive_games g
                  where g.id = p_game and g.visibility = 'published' and g.teacher_id <> (select auth.uid()))
$$;

revoke all on function public.game_library_visible(uuid) from public, anon;
revoke all on function public.game_library_reportable(uuid) from public, anon;
grant execute on function public.game_library_visible(uuid) to authenticated;
grant execute on function public.game_library_reportable(uuid) to authenticated;

-- ----------------------------------------------------------------------------------------
-- 3. Favoritos (referência) e denúncias (moderação mínima)
-- ----------------------------------------------------------------------------------------
create table if not exists public.game_library_favorites (
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  game_id    uuid not null references public.interactive_games(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (teacher_id, game_id)
);
create index if not exists game_library_favorites_game_idx on public.game_library_favorites (game_id);
create index if not exists game_library_favorites_recent_idx on public.game_library_favorites (teacher_id, created_at desc);

alter table public.game_library_favorites enable row level security;
revoke all on public.game_library_favorites from public, anon, authenticated;
grant select, insert, delete on public.game_library_favorites to authenticated;
grant all on public.game_library_favorites to service_role;

drop policy if exists game_library_favorites_select on public.game_library_favorites;
create policy game_library_favorites_select on public.game_library_favorites
  for select to authenticated using (teacher_id = (select auth.uid()));
drop policy if exists game_library_favorites_insert on public.game_library_favorites;
create policy game_library_favorites_insert on public.game_library_favorites
  for insert to authenticated
  with check (teacher_id = (select auth.uid()) and public.game_library_visible(game_id));
drop policy if exists game_library_favorites_delete on public.game_library_favorites;
create policy game_library_favorites_delete on public.game_library_favorites
  for delete to authenticated using (teacher_id = (select auth.uid()));

create table if not exists public.game_library_reports (
  id          uuid primary key default gen_random_uuid(),
  game_id     uuid not null references public.interactive_games(id) on delete cascade,
  reporter_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  reason      text not null check (reason in ('inappropriate', 'personal_data', 'copyright', 'spam', 'other')),
  details     text not null default '' check (char_length(details) <= 500),
  created_at  timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null,
  resolution  text check (resolution is null or resolution in ('removed', 'dismissed')),
  constraint game_library_reports_once unique (game_id, reporter_id)
);
create index if not exists game_library_reports_open_idx on public.game_library_reports (created_at desc)
  where resolved_at is null;

alter table public.game_library_reports enable row level security;
revoke all on public.game_library_reports from public, anon, authenticated;
grant select, insert on public.game_library_reports to authenticated;
grant all on public.game_library_reports to service_role;

drop policy if exists game_library_reports_select on public.game_library_reports;
create policy game_library_reports_select on public.game_library_reports
  for select to authenticated using (reporter_id = (select auth.uid()));
drop policy if exists game_library_reports_insert on public.game_library_reports;
create policy game_library_reports_insert on public.game_library_reports
  for insert to authenticated
  with check (reporter_id = (select auth.uid()) and resolved_at is null and resolved_by is null
              and resolution is null and public.game_library_reportable(game_id));

-- Tabelas do professor: bloqueio por assinatura (gravação e, com 20261223, leitura) e isolamento do aluno.
select public.bloom_write_gate_protect('public.game_library_favorites');
select public.bloom_write_gate_protect('public.game_library_reports');
select public.bloom_student_isolate('public.game_library_favorites');
select public.bloom_student_isolate('public.game_library_reports');

-- ----------------------------------------------------------------------------------------
-- 4. RPCs da biblioteca
-- ----------------------------------------------------------------------------------------
-- Portão de leitura (fail closed quando instalado; sem 20261223 nenhuma leitura é bloqueada no banco).
create or replace function public.game_library_assert_read()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'GAME_LIBRARY_AUTH_REQUIRED';
  end if;
  if to_regprocedure('public.bloom_read_gate_assert()') is not null then
    execute 'select public.bloom_read_gate_assert()';
  end if;
end;
$$;
revoke all on function public.game_library_assert_read() from public, anon, authenticated;

create or replace function public.game_library_list(
  p_scope    text default 'explore',
  p_language text default null,
  p_kind     text default null,
  p_level    text default null,
  p_query    text default null,
  p_limit    integer default 24,
  p_offset   integer default 0)
returns table (
  id uuid, kind text, title text, description text, theme text, language text, level text,
  audience text, tags text[], status text, visibility text, published_at timestamptz,
  updated_at timestamptz, is_owner boolean, is_favorite boolean, author_name text,
  item_count integer, preview text[], removed boolean, total bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_me uuid := (select auth.uid());
  v_scope text := coalesce(nullif(p_scope, ''), 'explore');
  v_tsq text;
  v_q tsquery;
  v_needle text := lower(left(btrim(coalesce(p_query, '')), 60));
begin
  perform public.game_library_assert_read();
  if v_scope not in ('explore', 'mine', 'favorites', 'community') then
    raise exception using errcode = '22023', message = 'GAME_LIBRARY_SCOPE';
  end if;
  select string_agg(m[1] || ':*', ' & ') into v_tsq
    from (select m from regexp_matches(v_needle, '([[:alnum:]]+)', 'g') m limit 6) s;
  if v_tsq is not null then v_q := to_tsquery('simple', v_tsq); end if;

  return query
  with base as (
    select g.*, (g.teacher_id = v_me) as own, f.created_at as fav_at
      from public.interactive_games g
      left join public.game_library_favorites f on f.game_id = g.id and f.teacher_id = v_me
     where (g.teacher_id = v_me or g.visibility = 'published')
       and case v_scope
             when 'mine' then g.teacher_id = v_me
             when 'favorites' then f.game_id is not null
             when 'community' then g.visibility = 'published'
             else true end
       and (p_language is null or p_language = ''
            or (p_language = 'other' and (g.language is null or g.language not in ('en', 'es', 'fr', 'pt')))
            or g.language = p_language)
       and (p_kind is null or p_kind = '' or g.kind = p_kind)
       and (p_level is null or p_level = '' or g.level = p_level)
       and (v_needle = '' or (v_q is not null and g.search @@ v_q)
            or exists (select 1 from unnest(g.tags) t where lower(t) like v_needle || '%'))
  )
  select b.id, b.kind, b.title, left(b.description, 160), b.theme, b.language, b.level, b.audience, b.tags,
         b.status, b.visibility, b.published_at, b.updated_at, b.own, b.fav_at is not null,
         case when b.visibility = 'published' then nullif(btrim(p.full_name), '') end,
         public.interactive_game_item_count(b.kind, b.content),
         public.interactive_game_preview_safe(b.kind, b.content),
         b.own and b.moderation_removed_at is not null,
         count(*) over ()
    from base b
    left join public.profiles p on p.id = b.teacher_id and b.visibility = 'published'
   order by case v_scope when 'community' then b.published_at
                         when 'favorites' then b.fav_at
                         else b.updated_at end desc nulls last, b.id
   limit least(greatest(coalesce(p_limit, 24), 1), 48)
  offset least(greatest(coalesce(p_offset, 0), 0), 5000);
end;
$$;

-- Blueprint completo (para jogar ou usar como modelo). Próprio ou publicado; nunca teacher_id,
-- share_token, link nem dados de moderação de outro professor.
create or replace function public.game_library_get(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v jsonb;
begin
  perform public.game_library_assert_read();
  select jsonb_build_object(
           'id', g.id, 'kind', g.kind, 'title', g.title, 'description', g.description,
           'content', g.content, 'settings', g.settings, 'status', g.status, 'visibility', g.visibility,
           'schema_version', g.schema_version, 'engine_version', g.engine_version,
           'language', g.language, 'level', g.level, 'audience', g.audience, 'theme', g.theme, 'tags', g.tags,
           'published_at', g.published_at, 'updated_at', g.updated_at,
           'is_owner', g.teacher_id = v_me,
           'is_favorite', exists (select 1 from public.game_library_favorites f where f.game_id = g.id and f.teacher_id = v_me),
           'author_name', case when g.visibility = 'published' then nullif(btrim(p.full_name), '') end,
           'source_title', case when s.visibility = 'published' or s.teacher_id = v_me then s.title end,
           'removed', g.teacher_id = v_me and g.moderation_removed_at is not null)
    into v
    from public.interactive_games g
    left join public.profiles p on p.id = g.teacher_id
    left join public.interactive_games s on s.id = g.source_game_id
   where g.id = p_id and (g.teacher_id = v_me or g.visibility = 'published');
  return v;
end;
$$;

-- "Usar como modelo": copia o blueprint (nunca o motor) para o professor, privado, com autoria.
create or replace function public.game_library_copy(p_id uuid, p_title text default null)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  s public.interactive_games%rowtype;
  v_id uuid;
begin
  perform public.game_library_assert_read();
  select * into s from public.interactive_games g
   where g.id = p_id and (g.teacher_id = v_me or g.visibility = 'published');
  if not found then
    raise exception using errcode = 'P0002', message = 'GAME_NOT_FOUND';
  end if;
  perform set_config('bloom.game_library_copy', s.id::text, true);
  insert into public.interactive_games
    (teacher_id, kind, title, description, content, settings, status, schema_version, engine_version,
     language, level, audience, theme, tags, visibility, source_game_id, source_teacher_id)
  values
    (v_me, s.kind, left(coalesce(nullif(btrim(p_title), ''), s.title), 120), s.description, s.content, s.settings,
     s.status, s.schema_version, s.engine_version, s.language, s.level, s.audience, s.theme, s.tags,
     'private', s.id, s.teacher_id)
  returning id into v_id;
  perform set_config('bloom.game_library_copy', '', true);
  return v_id;
end;
$$;

-- Moderação mínima (super_admin): denúncias abertas e retirada da comunidade.
create or replace function public.game_library_admin_reports()
returns table (game_id uuid, title text, kind text, language text, published boolean,
               removed boolean, reports bigint, reasons text[], details text[], last_report_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform public.game_library_assert_read();
  if not public.has_role((select auth.uid()), 'super_admin'::public.app_role) then
    raise exception using errcode = '42501', message = 'GAME_LIBRARY_ADMIN_ONLY';
  end if;
  return query
  select g.id, g.title, g.kind, g.language, g.visibility = 'published', g.moderation_removed_at is not null,
         count(*), array_agg(distinct r.reason), array_agg(r.details) filter (where r.details <> ''), max(r.created_at)
    from public.game_library_reports r
    join public.interactive_games g on g.id = r.game_id
   where r.resolved_at is null
   group by g.id
   order by max(r.created_at) desc
   limit 100;
end;
$$;

create or replace function public.game_library_admin_moderate(p_game uuid, p_action text, p_reason text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
begin
  perform public.game_library_assert_read();
  if not public.has_role(v_me, 'super_admin'::public.app_role) then
    raise exception using errcode = '42501', message = 'GAME_LIBRARY_ADMIN_ONLY';
  end if;
  if p_action not in ('remove', 'dismiss') then
    raise exception using errcode = '22023', message = 'GAME_LIBRARY_ACTION';
  end if;
  if p_action = 'remove' then
    perform set_config('bloom.game_library_moderation', p_game::text, true);
    update public.interactive_games
       set visibility = 'private', moderation_removed_at = now(),
           moderation_reason = left(coalesce(nullif(btrim(p_reason), ''), 'Retirado pela moderação'), 300)
     where id = p_game;
    perform set_config('bloom.game_library_moderation', '', true);
    if not found then
      raise exception using errcode = 'P0002', message = 'GAME_NOT_FOUND';
    end if;
  end if;
  update public.game_library_reports
     set resolved_at = now(), resolved_by = v_me, resolution = case p_action when 'remove' then 'removed' else 'dismissed' end
   where game_id = p_game and resolved_at is null;
end;
$$;

revoke all on function public.game_library_list(text, text, text, text, text, integer, integer) from public, anon;
revoke all on function public.game_library_get(uuid) from public, anon;
revoke all on function public.game_library_copy(uuid, text) from public, anon;
revoke all on function public.game_library_admin_reports() from public, anon;
revoke all on function public.game_library_admin_moderate(uuid, text, text) from public, anon;
grant execute on function public.game_library_list(text, text, text, text, text, integer, integer) to authenticated;
grant execute on function public.game_library_get(uuid) to authenticated;
grant execute on function public.game_library_copy(uuid, text) to authenticated;
grant execute on function public.game_library_admin_reports() to authenticated;
grant execute on function public.game_library_admin_moderate(uuid, text, text) to authenticated;

-- ----------------------------------------------------------------------------------------
-- 5. Bloqueio de leitura (20261223/20261224) e Bloom Student
-- ----------------------------------------------------------------------------------------
-- As RPCs acima chamam o portão por conta própria (game_library_assert_read) e as auxiliares só
-- respondem true/false: entram na lista REVISADA (sem invólucro), preservando os nomes já listados.
do $$
declare
  v_names text[] := array['game_library_list', 'game_library_get', 'game_library_copy',
                          'game_library_admin_reports', 'game_library_admin_moderate',
                          'game_library_visible', 'game_library_reportable'];
  v_current text[];
begin
  if to_regprocedure('bloom_gated.reviewed_open_names()') is null then
    return;
  end if;
  execute 'select bloom_gated.reviewed_open_names()' into v_current;
  if v_current @> v_names then
    return;
  end if;
  execute format($f$
    create or replace function bloom_gated.reviewed_open_names()
    returns text[] language sql immutable set search_path = '' as $b$ select %L::text[] $b$ $f$,
    (select array_agg(distinct x order by x) from unnest(v_current || v_names) x));
  revoke all on function bloom_gated.reviewed_open_names() from public, anon, authenticated;
  grant execute on function bloom_gated.reviewed_open_names() to service_role;
end $$;

-- Nenhuma SECURITY DEFINER nova executável pelo papel do aluno.
select public.bloom_student_lock_functions();

commit;
