-- =========================================================================================
-- Bloom — Jogos interativos do professor (MANUAL)
-- Aplicar no SQL Editor do Supabase SOMENTE com aprovação da dona do projeto.
-- Requer: 20261207120000_subscription_write_gate_manual.sql (bloom_write_gate_protect) e
--         20261208120000_bloom_student_portal_manual.sql (bloom_student_isolate).
--
-- O QUE CRIA
--   1. public.interactive_games: um jogo por linha (12 tipos), conteúdo do professor em jsonb,
--      status draft|ready, compartilhamento por link (shared + share_token aleatório).
--      RLS: o professor lê/cria/edita/exclui só as próprias linhas (teacher_id = auth.uid()).
--      Bloqueio por assinatura (protegida) e isolamento do Bloom Student.
--   2. interactive_game_public(token): para o link público (anon ou logado). Devolve SOMENTE jogos
--      com shared = true e status = 'ready', e só a projeção jogável: sem teacher_id, id, token,
--      datas nem gabaritos (quiz sem alternativa correta, V/F sem valor, pares com ids opacos,
--      anagramas com letras ordenadas, frases com palavras fora de ordem, lacunas sem respostas,
--      grupos sem a classificação dos itens, cruzadinha só com posições e pistas).
--   3. Validação do status "pronto" no servidor (gatilho interactive_games_validate): mesmo que o
--      navegador seja contornado, jogo inválido só fica como rascunho (erro 23514 GAME_INVALID, detalhe
--      = código do problema, igual ao da interface). Rascunhos continuam livres.
--   4. Partidas do link (interactive_game_sessions, interna) + interactive_game_start(token) e
--      interactive_game_check(token, partida, resposta): correção no servidor dentro de uma partida,
--      resposta única por item, orçamento de correções por partida, limite de partidas por cliente
--      (hash do IP) e por jogo, cruzadinha só revela ao desistir. Gabarito nunca vai antes da resposta.
--   Os mesmos algoritmos existem em TypeScript (src/lib/games/play.ts) para a pré-visualização.
--
-- O QUE NÃO MUDA
--   Bloom Student (student_games/student_game_sets), autenticação, cobrança, outras tabelas.
--
-- ROLLBACK: docs/migrations/20261219120000_interactive_games_rollback.sql (remove a tabela e os
-- jogos criados). Reexecutar este arquivo é seguro (idempotente). Tudo roda em uma transação.
-- =========================================================================================
begin;

do $$
begin
  if to_regprocedure('public.bloom_write_gate_protect(regclass)') is null then
    raise exception 'PRECHECK: aplique antes 20261207120000_subscription_write_gate_manual.sql (bloom_write_gate_protect).';
  end if;
  if to_regprocedure('public.bloom_student_isolate(regclass)') is null then
    raise exception 'PRECHECK: aplique antes 20261208120000_bloom_student_portal_manual.sql (bloom_student_isolate).';
  end if;
end $$;

-- ----------------------------------------------------------------------------------------
-- 1. Tabela
-- ----------------------------------------------------------------------------------------
create table if not exists public.interactive_games (
  id          uuid primary key default gen_random_uuid(),
  teacher_id  uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind        text not null check (kind in ('crossword', 'wordsearch', 'matching', 'quiz', 'flashcards', 'wheel',
                                            'anagram', 'word_order', 'cloze', 'groups', 'memory', 'true_false')),
  title       text not null check (char_length(btrim(title)) between 1 and 120),
  description text not null default '' check (char_length(description) <= 500),
  content     jsonb not null default '{}'::jsonb
              check (jsonb_typeof(content) = 'object' and octet_length(content::text) <= 200000),
  settings    jsonb not null default '{}'::jsonb
              check (jsonb_typeof(settings) = 'object' and octet_length(settings::text) <= 2000),
  status      text not null default 'draft' check (status in ('draft', 'ready')),
  shared      boolean not null default false,
  share_token text not null
              default replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
              check (share_token ~ '^[A-Za-z0-9_-]{32,128}$'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint interactive_games_share_token_key unique (share_token),
  -- só jogo pronto pode ficar compartilhado
  constraint interactive_games_shared_ready check (not shared or status = 'ready')
);

create index if not exists interactive_games_teacher_idx on public.interactive_games (teacher_id, updated_at desc);

create or replace function public.interactive_games_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  new.created_at := old.created_at;
  return new;
end;
$$;
revoke all on function public.interactive_games_touch() from public, anon, authenticated;

drop trigger if exists interactive_games_touch on public.interactive_games;
create trigger interactive_games_touch before update on public.interactive_games
  for each row execute function public.interactive_games_touch();

alter table public.interactive_games enable row level security;
revoke all on public.interactive_games from public, anon, authenticated;
grant select, insert, update, delete on public.interactive_games to authenticated;
grant all on public.interactive_games to service_role;

drop policy if exists interactive_games_select on public.interactive_games;
create policy interactive_games_select on public.interactive_games
  for select to authenticated using (teacher_id = (select auth.uid()));
drop policy if exists interactive_games_insert on public.interactive_games;
create policy interactive_games_insert on public.interactive_games
  for insert to authenticated with check (teacher_id = (select auth.uid()));
drop policy if exists interactive_games_update on public.interactive_games;
create policy interactive_games_update on public.interactive_games
  for update to authenticated
  using (teacher_id = (select auth.uid()))
  with check (teacher_id = (select auth.uid()));
drop policy if exists interactive_games_delete on public.interactive_games;
create policy interactive_games_delete on public.interactive_games
  for delete to authenticated using (teacher_id = (select auth.uid()));

-- Bloqueio por assinatura (tabela do professor: protegida) e isolamento do Bloom Student.
select public.bloom_write_gate_protect('public.interactive_games');
select public.bloom_student_isolate('public.interactive_games');

-- ----------------------------------------------------------------------------------------
-- 2. Regras de texto (iguais a src/lib/games/text.ts) e ids opacos
-- ----------------------------------------------------------------------------------------
create or replace function public.interactive_game_norm(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select lower(btrim(regexp_replace(normalize(coalesce(p, ''), NFC), '\s+', ' ', 'g')))
$$;

create or replace function public.interactive_game_letters(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select upper(regexp_replace(normalize(coalesce(p, ''), NFC), '[[:space:]''’-]', '', 'g'))
$$;

create or replace function public.interactive_game_oid(p_game uuid, p_suffix text)
returns text
language sql
immutable
set search_path = ''
as $$
  select left(md5(p_game::text || ':' || p_suffix), 16)
$$;

revoke all on function public.interactive_game_norm(text) from public, anon, authenticated;
revoke all on function public.interactive_game_letters(text) from public, anon, authenticated;
revoke all on function public.interactive_game_oid(uuid, text) from public, anon, authenticated;

-- ----------------------------------------------------------------------------------------
-- 3. Projeção jogável (sem gabarito) — interna
-- ----------------------------------------------------------------------------------------
create or replace function public.interactive_game_play_data(p_game uuid, p_kind text, c jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_list jsonb;
begin
  case p_kind
  when 'crossword' then
    return jsonb_build_object(
      'rows', coalesce((c -> 'layout' ->> 'rows')::int, 0),
      'cols', coalesce((c -> 'layout' ->> 'cols')::int, 0),
      'words', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', p ->> 'id', 'row', (p ->> 'row')::int, 'col', (p ->> 'col')::int, 'dir', p ->> 'dir',
                 'number', (p ->> 'number')::int,
                 'length', char_length(public.interactive_game_letters(e ->> 'answer')),
                 'clue', e ->> 'clue')
               order by (p ->> 'number')::int, p ->> 'dir')
          from jsonb_array_elements(coalesce(c -> 'layout' -> 'placements', '[]'::jsonb)) p
          join jsonb_array_elements(coalesce(c -> 'entries', '[]'::jsonb)) e on e ->> 'id' = p ->> 'id'), '[]'::jsonb));
  when 'wordsearch' then
    return jsonb_build_object(
      'rows', coalesce(c -> 'layout' -> 'rows', '[]'::jsonb),
      'words', coalesce((select jsonb_agg(btrim(w ->> 'text') order by o)
                           from jsonb_array_elements(coalesce(c -> 'words', '[]'::jsonb)) with ordinality t(w, o)), '[]'::jsonb));
  when 'matching' then
    return jsonb_build_object(
      'left', coalesce((select jsonb_agg(jsonb_build_object('id', p ->> 'id', 'text', p ->> 'term') order by o)
                          from jsonb_array_elements(coalesce(c -> 'pairs', '[]'::jsonb)) with ordinality t(p, o)), '[]'::jsonb),
      'right', coalesce((select jsonb_agg(jsonb_build_object(
                                  'id', public.interactive_game_oid(p_game, 'm:' || (p ->> 'id')),
                                  'text', coalesce(p ->> 'match', ''), 'image_url', p -> 'image_url')
                                order by public.interactive_game_oid(p_game, 'm:' || (p ->> 'id')))
                           from jsonb_array_elements(coalesce(c -> 'pairs', '[]'::jsonb)) p), '[]'::jsonb));
  when 'memory' then
    return jsonb_build_object('cards', coalesce((
      select jsonb_agg(card order by card ->> 'id')
        from (select jsonb_build_object('id', public.interactive_game_oid(p_game, 't:' || (p ->> 'id')),
                                        'text', p ->> 'term', 'image_url', null) as card
                from jsonb_array_elements(coalesce(c -> 'pairs', '[]'::jsonb)) p
              union all
              select jsonb_build_object('id', public.interactive_game_oid(p_game, 'm:' || (p ->> 'id')),
                                        'text', coalesce(p ->> 'match', ''), 'image_url', p -> 'image_url')
                from jsonb_array_elements(coalesce(c -> 'pairs', '[]'::jsonb)) p) cards), '[]'::jsonb));
  when 'quiz' then
    return jsonb_build_object('questions', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', q ->> 'id', 'prompt', q ->> 'prompt',
               'options', (select coalesce(jsonb_agg(jsonb_build_object('id', oo - 1, 'text', opt #>> '{}') order by oo), '[]'::jsonb)
                             from jsonb_array_elements(coalesce(q -> 'options', '[]'::jsonb)) with ordinality x(opt, oo)))
             order by o)
        from jsonb_array_elements(coalesce(c -> 'questions', '[]'::jsonb)) with ordinality t(q, o)), '[]'::jsonb));
  when 'flashcards' then
    return jsonb_build_object('cards', coalesce((
      select jsonb_agg(jsonb_build_object('id', k ->> 'id', 'front', k ->> 'front', 'back', k ->> 'back') order by o)
        from jsonb_array_elements(coalesce(c -> 'cards', '[]'::jsonb)) with ordinality t(k, o)), '[]'::jsonb));
  when 'wheel' then
    return jsonb_build_object('items', coalesce((
      select jsonb_agg(jsonb_build_object('id', k ->> 'id', 'text', k ->> 'text') order by o)
        from jsonb_array_elements(coalesce(c -> 'items', '[]'::jsonb)) with ordinality t(k, o)), '[]'::jsonb));
  when 'anagram' then
    return jsonb_build_object('words', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', w ->> 'id', 'hint', nullif(btrim(coalesce(w ->> 'hint', '')), ''),
               'letters', (select coalesce(jsonb_agg(ch order by ch), '[]'::jsonb)
                             from regexp_split_to_table(public.interactive_game_letters(w ->> 'word'), '') ch
                            where ch <> ''))
             order by o)
        from jsonb_array_elements(coalesce(c -> 'words', '[]'::jsonb)) with ordinality t(w, o)), '[]'::jsonb));
  when 'word_order' then
    return jsonb_build_object('sentences', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s ->> 'id', 'hint', nullif(btrim(coalesce(s ->> 'hint', '')), ''),
               'tokens', (select coalesce(jsonb_agg(tok order by md5(p_game::text || (s ->> 'id') || ':' || tok_o || ':' || tok)), '[]'::jsonb)
                            from regexp_split_to_table(btrim(regexp_replace(normalize(coalesce(s ->> 'text', ''), NFC), '\s+', ' ', 'g')), ' ')
                                 with ordinality x(tok, tok_o)
                           where tok <> ''))
             order by o)
        from jsonb_array_elements(coalesce(c -> 'sentences', '[]'::jsonb)) with ordinality t(s, o)), '[]'::jsonb));
  when 'cloze' then
    return jsonb_build_object('sentences', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s ->> 'id',
               'texts', to_jsonb(regexp_split_to_array(coalesce(s ->> 'text', ''), '\[[^\[\]]*\]')),
               'blanks', (select count(*) from regexp_matches(coalesce(s ->> 'text', ''), '\[[^\[\]]*\]', 'g')))
             order by o)
        from jsonb_array_elements(coalesce(c -> 'sentences', '[]'::jsonb)) with ordinality t(s, o)), '[]'::jsonb));
  when 'groups' then
    return jsonb_build_object(
      'groups', coalesce((select jsonb_agg(jsonb_build_object('id', g ->> 'id', 'name', g ->> 'name') order by o)
                            from jsonb_array_elements(coalesce(c -> 'groups', '[]'::jsonb)) with ordinality t(g, o)), '[]'::jsonb),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', i ->> 'id', 'text', i ->> 'text')
                                order by public.interactive_game_oid(p_game, 'i:' || (i ->> 'id')))
                           from jsonb_array_elements(coalesce(c -> 'items', '[]'::jsonb)) i), '[]'::jsonb));
  when 'true_false' then
    return jsonb_build_object('statements', coalesce((
      select jsonb_agg(jsonb_build_object('id', s ->> 'id', 'text', s ->> 'text') order by o)
        from jsonb_array_elements(coalesce(c -> 'statements', '[]'::jsonb)) with ordinality t(s, o)), '[]'::jsonb));
  else
    return null;
  end case;
end;
$$;
revoke all on function public.interactive_game_play_data(uuid, text, jsonb) from public, anon, authenticated;

-- ----------------------------------------------------------------------------------------
-- 4. Validação no servidor do status "pronto" (espelha validateGame em src/lib/games/validate.ts)
--    Rascunho aceita conteúdo incompleto; "pronto" (jogável e compartilhável) só com conteúdo válido,
--    mesmo que o navegador seja contornado. Devolve o mesmo código de problema que a interface usa.
-- ----------------------------------------------------------------------------------------
create or replace function public.interactive_game_trim(p text)
returns text language sql immutable set search_path = '' as $$
  select regexp_replace(coalesce(p, ''), '^\s+|\s+$', '', 'g')
$$;

create or replace function public.interactive_game_text_ok(v jsonb, p_max int)
returns boolean language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(v) = 'string'
              then char_length(public.interactive_game_trim(v #>> '{}')) between 1 and p_max
              else false end
$$;

create or replace function public.interactive_game_opt_text_ok(v jsonb, p_max int)
returns boolean language sql immutable set search_path = '' as $$
  select case when v is null or jsonb_typeof(v) = 'null' then true
              when jsonb_typeof(v) = 'string' then char_length(public.interactive_game_trim(v #>> '{}')) <= p_max
              else false end
$$;

create or replace function public.interactive_game_int_ok(v jsonb, p_lo int, p_hi int)
returns boolean language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(v) = 'number' and (v #>> '{}') ~ '^-?[0-9]{1,4}$'
              then (v #>> '{}')::int between p_lo and p_hi
              else false end
$$;

-- Itens com id texto curto e único (os ids ligam respostas e correção).
create or replace function public.interactive_game_ids_ok(p_list jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_list) = 'array' then
           not exists (select 1 from jsonb_array_elements(p_list) x
                        where case when jsonb_typeof(x) = 'object' and jsonb_typeof(x -> 'id') = 'string'
                                   then (x ->> 'id') !~ '^[A-Za-z0-9_-]{1,64}$'
                                   else true end)
           and (select count(distinct x ->> 'id') from jsonb_array_elements(p_list) x) = jsonb_array_length(p_list)
         else false end
$$;

create or replace function public.interactive_game_word_ok(v jsonb, p_lo int, p_hi int)
returns boolean language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(v) = 'string'
              then char_length(public.interactive_game_letters(v #>> '{}')) between p_lo and p_hi
              else false end
$$;

create or replace function public.interactive_game_alpha(v jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(public.interactive_game_letters(v #>> '{}') ~ '^[[:alpha:]]+$', false)
$$;

-- Grade da cruzadinha: cada palavra posicionada uma vez, dentro da grade, letras iguais nos
-- cruzamentos, sem duas palavras na mesma direção na mesma casa, todas ligadas por cruzamentos.
create or replace function public.interactive_game_crossword_ok(p_entries jsonb, p_layout jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  v_n int := jsonb_array_length(p_entries);
  v_rows int;
  v_cols int;
  v_ok boolean;
begin
  if jsonb_typeof(p_layout) is distinct from 'object' or jsonb_typeof(p_layout -> 'placements') is distinct from 'array'
     or not public.interactive_game_int_ok(p_layout -> 'rows', 1, 200)
     or not public.interactive_game_int_ok(p_layout -> 'cols', 1, 200) or v_n < 2 then
    return false;
  end if;
  v_rows := (p_layout ->> 'rows')::int;
  v_cols := (p_layout ->> 'cols')::int;
  if jsonb_array_length(p_layout -> 'placements') <> v_n
     or (select count(distinct p ->> 'id') from jsonb_array_elements(p_layout -> 'placements') p) <> v_n
     or exists (select 1 from jsonb_array_elements(p_layout -> 'placements') p
                 where case when jsonb_typeof(p) = 'object' then
                         not public.interactive_game_int_ok(p -> 'row', 0, 199)
                         or not public.interactive_game_int_ok(p -> 'col', 0, 199)
                         or not public.interactive_game_int_ok(p -> 'number', 1, 999)
                         or coalesce(p ->> 'dir', '') not in ('across', 'down')
                         or not exists (select 1 from jsonb_array_elements(p_entries) e where e ->> 'id' = p ->> 'id')
                       else true end) then
    return false;
  end if;
  with recursive w as (
    select p ->> 'id' as id, (p ->> 'row')::int as r0, (p ->> 'col')::int as c0, p ->> 'dir' as dir,
           public.interactive_game_letters(e ->> 'answer') as word
      from jsonb_array_elements(p_layout -> 'placements') p
      join jsonb_array_elements(p_entries) e on e ->> 'id' = p ->> 'id'),
  cells as (
    select w.id, w.dir, ch,
           w.r0 + case when w.dir = 'down' then i::int - 1 else 0 end as r,
           w.c0 + case when w.dir = 'across' then i::int - 1 else 0 end as c
      from w, regexp_split_to_table(w.word, '') with ordinality t(ch, i)),
  links as (
    select distinct a.id as x, b.id as y from cells a join cells b on a.r = b.r and a.c = b.c and a.id <> b.id),
  reach(id) as (
    select p_entries -> 0 ->> 'id'
    union
    select l.y from reach join links l on l.x = reach.id)
  select not exists (select 1 from cells where r >= v_rows or c >= v_cols)
     and not exists (select 1 from cells group by r, c having count(distinct ch) > 1 or count(*) <> count(distinct dir))
     and (select count(*) from reach) = v_n
    into v_ok;
  return coalesce(v_ok, false);
end;
$$;

-- Grade do caça-palavras: tamanho 6–16, letras de 1 caractere, cada palavra uma vez, direções
-- permitidas pelas configurações, letras da palavra exatamente nas casas indicadas.
create or replace function public.interactive_game_wordsearch_ok(p_words jsonb, p_layout jsonb, p_settings jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  v_n int := jsonb_array_length(p_words);
  v_size int;
  v_diag boolean := coalesce(p_settings -> 'diagonal' = 'true'::jsonb, false);
  v_rev boolean := coalesce(p_settings -> 'reverse' = 'true'::jsonb, false);
begin
  if jsonb_typeof(p_layout) is distinct from 'object' or not public.interactive_game_int_ok(p_layout -> 'size', 6, 16)
     or jsonb_typeof(p_layout -> 'rows') is distinct from 'array'
     or jsonb_typeof(p_layout -> 'placements') is distinct from 'array' then
    return false;
  end if;
  v_size := (p_layout ->> 'size')::int;
  if public.interactive_game_int_ok(p_settings -> 'size', 1, 999) and (p_settings ->> 'size')::int <> v_size then
    return false;
  end if;
  if jsonb_array_length(p_layout -> 'rows') <> v_size
     or exists (select 1 from jsonb_array_elements(p_layout -> 'rows') r
                 where case when jsonb_typeof(r) = 'array' then
                         jsonb_array_length(r) <> v_size
                         or exists (select 1 from jsonb_array_elements(r) ch
                                     where case when jsonb_typeof(ch) = 'string' then char_length(ch #>> '{}') <> 1 else true end)
                       else true end) then
    return false;
  end if;
  if jsonb_array_length(p_layout -> 'placements') <> v_n
     or (select count(distinct p ->> 'id') from jsonb_array_elements(p_layout -> 'placements') p) <> v_n
     or exists (select 1 from jsonb_array_elements(p_layout -> 'placements') p
                 where case when jsonb_typeof(p) = 'object'
                             and public.interactive_game_int_ok(p -> 'row', 0, v_size - 1)
                             and public.interactive_game_int_ok(p -> 'col', 0, v_size - 1)
                             and public.interactive_game_int_ok(p -> 'dr', -1, 1)
                             and public.interactive_game_int_ok(p -> 'dc', -1, 1)
                             and exists (select 1 from jsonb_array_elements(p_words) w where w ->> 'id' = p ->> 'id')
                        then ((p ->> 'dr')::int = 0 and (p ->> 'dc')::int = 0)
                             or (not v_diag and (p ->> 'dr')::int <> 0 and (p ->> 'dc')::int <> 0)
                             or (not v_rev and ((p ->> 'dc')::int < 0 or ((p ->> 'dc')::int = 0 and (p ->> 'dr')::int < 0)))
                        else true end) then
    return false;
  end if;
  return not exists (
    select 1
      from jsonb_array_elements(p_layout -> 'placements') p
      join jsonb_array_elements(p_words) w on w ->> 'id' = p ->> 'id'
      cross join lateral regexp_split_to_table(public.interactive_game_letters(w ->> 'text'), '') with ordinality t(ch, i)
      cross join lateral (select (p ->> 'row')::int + (p ->> 'dr')::int * (i::int - 1) as r,
                                 (p ->> 'col')::int + (p ->> 'dc')::int * (i::int - 1) as c) pos
     where pos.r not between 0 and v_size - 1 or pos.c not between 0 and v_size - 1
        or (p_layout -> 'rows' -> pos.r ->> pos.c) is distinct from ch);
end;
$$;

-- NULL = pode ser "pronto"; senão o código do primeiro problema (chaves interactiveGames.issues.*).
create or replace function public.interactive_game_ready_error(p_kind text, p_content jsonb, p_settings jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  c jsonb := coalesce(p_content, '{}'::jsonb);
  s jsonb := coalesce(p_settings, '{}'::jsonb);
  v_field text;
  v_list jsonb;
  v_n int;
  v_min int;
  v_max int;
begin
  -- configurações: só tipos esperados
  if jsonb_typeof(s) <> 'object'
     or exists (select 1 from jsonb_each(s) kv
                 where (kv.key in ('reveal_answers', 'diagonal', 'reverse', 'remove_after_spin') and jsonb_typeof(kv.value) <> 'boolean')
                    or (kv.key = 'size' and not public.interactive_game_int_ok(kv.value, 0, 16))) then
    return 'settings';
  end if;
  v_field := case p_kind
    when 'crossword' then 'entries' when 'wordsearch' then 'words' when 'matching' then 'pairs'
    when 'memory' then 'pairs' when 'quiz' then 'questions' when 'flashcards' then 'cards'
    when 'wheel' then 'items' when 'anagram' then 'words' when 'word_order' then 'sentences'
    when 'cloze' then 'sentences' when 'groups' then 'items' when 'true_false' then 'statements' end;
  if v_field is null then
    return 'kind';
  end if;
  v_list := c -> v_field;
  if jsonb_typeof(v_list) is distinct from 'array' then
    return 'notEnoughItems';
  end if;
  v_n := jsonb_array_length(v_list);
  v_min := case when p_kind in ('matching', 'memory', 'crossword', 'wordsearch', 'wheel', 'groups') then 2 else 1 end;
  v_max := case p_kind when 'crossword' then 20 when 'wordsearch' then 15 when 'memory' then 12 when 'wheel' then 24 else 40 end;
  if v_n < v_min then return 'notEnoughItems'; end if;
  if v_n > v_max then return 'tooManyItems'; end if;
  if not public.interactive_game_ids_ok(v_list) then return 'itemIds'; end if;

  case p_kind
  when 'crossword' then
    if exists (select 1 from jsonb_array_elements(v_list) e where not public.interactive_game_word_ok(e -> 'answer', 2, 15)) then
      return 'crosswordWordLength';
    end if;
    if exists (select 1 from jsonb_array_elements(v_list) e where not public.interactive_game_alpha(e -> 'answer')) then
      return 'lettersOnly';
    end if;
    if exists (select 1 from jsonb_array_elements(v_list) e where not public.interactive_game_text_ok(e -> 'clue', 300)) then
      return 'clueRequired';
    end if;
    if not public.interactive_game_crossword_ok(v_list, c -> 'layout') then
      return 'crosswordLayout';
    end if;
  when 'wordsearch' then
    if exists (select 1 from jsonb_array_elements(v_list) w where not public.interactive_game_word_ok(w -> 'text', 2, 16)) then
      return 'wordsearchWordLength';
    end if;
    if exists (select 1 from jsonb_array_elements(v_list) w where not public.interactive_game_alpha(w -> 'text')) then
      return 'lettersOnly';
    end if;
    if (select count(distinct public.interactive_game_letters(w ->> 'text')) from jsonb_array_elements(v_list) w) <> v_n then
      return 'duplicate';
    end if;
    if not public.interactive_game_wordsearch_ok(v_list, c -> 'layout', s) then
      return 'wordsearchLayout';
    end if;
  when 'matching', 'memory' then
    if exists (select 1 from jsonb_array_elements(v_list) p where not public.interactive_game_text_ok(p -> 'term', 200)) then
      return 'termRequired';
    end if;
    if exists (select 1 from jsonb_array_elements(v_list) p
                where not public.interactive_game_opt_text_ok(p -> 'match', 200)
                   or (not public.interactive_game_text_ok(p -> 'match', 200)
                       and coalesce(jsonb_typeof(p -> 'image_url'), 'null') = 'null')) then
      return 'matchRequired';
    end if;
    if exists (select 1 from jsonb_array_elements(v_list) p
                where coalesce(jsonb_typeof(p -> 'image_url'), 'null') <> 'null'
                  and (jsonb_typeof(p -> 'image_url') <> 'string'
                       or (p ->> 'image_url') !~ '^https://[^\s"<>]+$' or char_length(p ->> 'image_url') > 2000)) then
      return 'imageUrlInvalid';
    end if;
  when 'quiz' then
    if exists (select 1 from jsonb_array_elements(v_list) q where not public.interactive_game_text_ok(q -> 'prompt', 500)) then
      return 'promptRequired';
    end if;
    if exists (select 1 from jsonb_array_elements(v_list) q
                where case when jsonb_typeof(q -> 'options') = 'array' then jsonb_array_length(q -> 'options') not between 2 and 6
                           else true end) then
      return 'optionsCount';
    end if;
    if exists (select 1 from jsonb_array_elements(v_list) q, jsonb_array_elements(q -> 'options') o
                where not public.interactive_game_text_ok(o, 200)) then
      return 'optionRequired';
    end if;
    if exists (select 1 from jsonb_array_elements(v_list) q
                where (select count(distinct public.interactive_game_norm(o #>> '{}')) from jsonb_array_elements(q -> 'options') o)
                      <> jsonb_array_length(q -> 'options')) then
      return 'optionsDuplicate';
    end if;
    if exists (select 1 from jsonb_array_elements(v_list) q
                where not public.interactive_game_int_ok(q -> 'correct', 0, jsonb_array_length(q -> 'options') - 1)) then
      return 'correctRequired';
    end if;
  when 'flashcards' then
    if exists (select 1 from jsonb_array_elements(v_list) k
                where not public.interactive_game_text_ok(k -> 'front', 300) or not public.interactive_game_text_ok(k -> 'back', 300)) then
      return 'cardSides';
    end if;
  when 'wheel' then
    if exists (select 1 from jsonb_array_elements(v_list) k where not public.interactive_game_text_ok(k -> 'text', 120)) then
      return 'textRequired';
    end if;
  when 'anagram' then
    if exists (select 1 from jsonb_array_elements(v_list) w where not public.interactive_game_word_ok(w -> 'word', 2, 20)) then
      return 'anagramLength';
    end if;
    if exists (select 1 from jsonb_array_elements(v_list) w
                where (select count(distinct ch) from regexp_split_to_table(public.interactive_game_letters(w ->> 'word'), '') ch) < 2) then
      return 'anagramSameLetters';
    end if;
    if exists (select 1 from jsonb_array_elements(v_list) w where not public.interactive_game_opt_text_ok(w -> 'hint', 200)) then
      return 'hintTooLong';
    end if;
  when 'word_order' then
    if exists (
      select 1 from jsonb_array_elements(v_list) x
       cross join lateral (select case when jsonb_typeof(x -> 'text') = 'string'
                                       then btrim(regexp_replace(normalize(x ->> 'text', NFC), '\s+', ' ', 'g')) end as t) n
       where n.t is null or n.t = '' or char_length(public.interactive_game_trim(x ->> 'text')) > 300
          or array_length(string_to_array(n.t, ' '), 1) not between 2 and 20
          or (select count(distinct public.interactive_game_norm(tok)) from unnest(string_to_array(n.t, ' ')) tok) < 2) then
      return 'sentenceWords';
    end if;
  when 'cloze' then
    if exists (select 1 from jsonb_array_elements(v_list) x
                where jsonb_typeof(x -> 'text') is distinct from 'string' or char_length(public.interactive_game_trim(x ->> 'text')) > 500) then
      return 'textTooLong';
    end if;
    if exists (select 1 from jsonb_array_elements(v_list) x where regexp_replace(x ->> 'text', '\[[^\[\]]*\]', '', 'g') ~ '[\[\]]') then
      return 'brackets';
    end if;
    if exists (select 1 from jsonb_array_elements(v_list) x where x ->> 'text' !~ '\[[^\[\]]*\]') then
      return 'noBlank';
    end if;
    if exists (select 1 from jsonb_array_elements(v_list) x, regexp_matches(x ->> 'text', '\[([^\[\]]*)\]', 'g') m
                where not exists (select 1 from unnest(string_to_array(m[1], '|')) alt where public.interactive_game_trim(alt) <> '')) then
      return 'emptyBlank';
    end if;
  when 'groups' then
    if jsonb_typeof(c -> 'groups') is distinct from 'array' or jsonb_array_length(c -> 'groups') not between 2 and 6 then
      return 'groupsCount';
    end if;
    if not public.interactive_game_ids_ok(c -> 'groups') then
      return 'itemIds';
    end if;
    if exists (select 1 from jsonb_array_elements(c -> 'groups') g where not public.interactive_game_text_ok(g -> 'name', 60)) then
      return 'groupName';
    end if;
    if (select count(distinct public.interactive_game_norm(g ->> 'name')) from jsonb_array_elements(c -> 'groups') g)
       <> jsonb_array_length(c -> 'groups') then
      return 'groupDuplicate';
    end if;
    if exists (select 1 from jsonb_array_elements(v_list) i where not public.interactive_game_text_ok(i -> 'text', 120)) then
      return 'textRequired';
    end if;
    if exists (select 1 from jsonb_array_elements(v_list) i
                where not exists (select 1 from jsonb_array_elements(c -> 'groups') g where g ->> 'id' = i ->> 'group')) then
      return 'groupRequired';
    end if;
  when 'true_false' then
    if exists (select 1 from jsonb_array_elements(v_list) x where not public.interactive_game_text_ok(x -> 'text', 300)) then
      return 'textRequired';
    end if;
    if exists (select 1 from jsonb_array_elements(v_list) x where jsonb_typeof(x -> 'value') is distinct from 'boolean') then
      return 'valueRequired';
    end if;
  end case;
  return null;
end;
$$;

-- SECURITY DEFINER só para usar as funções internas de validação (sem EXECUTE para clientes);
-- não lê nem grava outras linhas.
create or replace function public.interactive_games_validate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_error text;
begin
  if new.status = 'ready' then
    v_error := public.interactive_game_ready_error(new.kind, new.content, new.settings);
    if v_error is not null then
      raise exception using errcode = '23514', message = 'GAME_INVALID', detail = v_error,
        hint = 'Corrija o conteúdo ou salve como rascunho.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists interactive_games_validate on public.interactive_games;
create trigger interactive_games_validate before insert or update of kind, content, settings, status
  on public.interactive_games for each row execute function public.interactive_games_validate();

revoke all on function public.interactive_game_trim(text) from public, anon, authenticated;
revoke all on function public.interactive_game_text_ok(jsonb, int) from public, anon, authenticated;
revoke all on function public.interactive_game_opt_text_ok(jsonb, int) from public, anon, authenticated;
revoke all on function public.interactive_game_int_ok(jsonb, int, int) from public, anon, authenticated;
revoke all on function public.interactive_game_ids_ok(jsonb) from public, anon, authenticated;
revoke all on function public.interactive_game_word_ok(jsonb, int, int) from public, anon, authenticated;
revoke all on function public.interactive_game_alpha(jsonb) from public, anon, authenticated;
revoke all on function public.interactive_game_crossword_ok(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.interactive_game_wordsearch_ok(jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.interactive_game_ready_error(text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.interactive_games_validate() from public, anon, authenticated;

-- ----------------------------------------------------------------------------------------
-- 5. Link público: jogo compartilhado e pronto
-- ----------------------------------------------------------------------------------------
create or replace function public.interactive_game_public(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  g public.interactive_games;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{32,128}$' then
    return null;
  end if;
  select * into g from public.interactive_games
   where share_token = p_token and shared and status = 'ready';
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'kind', g.kind,
    'title', g.title,
    'description', g.description,
    'settings', jsonb_strip_nulls(jsonb_build_object(
      'reveal_answers', coalesce((g.settings ->> 'reveal_answers')::boolean, true),
      'remove_after_spin', case when g.kind = 'wheel' then coalesce((g.settings ->> 'remove_after_spin')::boolean, false) end)),
    'data', public.interactive_game_play_data(g.id, g.kind, g.content));
exception when others then
  return null; -- conteúdo malformado nunca vira erro detalhado para o público
end;
$$;

revoke all on function public.interactive_game_public(text) from public;
grant execute on function public.interactive_game_public(text) to anon, authenticated;

-- ----------------------------------------------------------------------------------------
-- 6. Partidas no link público (contra tentativas repetidas e requisições automatizadas)
--    Cada rodada no link abre uma partida (interactive_game_start) e toda correção exige a partida:
--      * respostas de quiz, V/F, grupos, anagrama, frases e lacunas valem UMA vez por partida
--        (repetir devolve o primeiro resultado, então chutar de novo não ensina nada);
--      * cada partida tem um orçamento de correções proporcional ao jogo (pares/memória/cruzadinha);
--      * na cruzadinha, "Verificar" nunca revela; "Mostrar respostas" é desistir e encerra a partida;
--      * abrir partidas tem limite por cliente (IP com hash, nunca guardado em claro) e por jogo;
--      * partidas expiram em 12 h e são removidas depois de 1 dia.
--    Tabela interna: sem acesso de clientes (só pelas funções abaixo), sem dados pessoais.
-- ----------------------------------------------------------------------------------------
create table if not exists public.interactive_game_sessions (
  id          uuid primary key default gen_random_uuid(),
  game_id     uuid not null references public.interactive_games(id) on delete cascade,
  client_hash text not null check (char_length(client_hash) = 32),
  checks      integer not null default 0 check (checks >= 0),
  answers     jsonb not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object'),
  created_at  timestamptz not null default now()
);
create index if not exists interactive_game_sessions_game_idx
  on public.interactive_game_sessions (game_id, created_at desc);
create index if not exists interactive_game_sessions_client_idx
  on public.interactive_game_sessions (game_id, client_hash, created_at desc);
create index if not exists interactive_game_sessions_created_idx
  on public.interactive_game_sessions (created_at);

alter table public.interactive_game_sessions enable row level security;
revoke all on public.interactive_game_sessions from public, anon, authenticated;
grant all on public.interactive_game_sessions to service_role;
-- Escrita só pelas funções públicas do link (anônimas por natureza): isenta do bloqueio por
-- assinatura, com motivo, e isolada do Bloom Student.
insert into public.bloom_write_gate_exemptions (table_name, reason)
values ('interactive_game_sessions',
        'Partidas anônimas do link público de jogos interativos: gravadas apenas por interactive_game_start/check (SECURITY DEFINER), sem acesso direto de clientes.')
on conflict (table_name) do update set reason = excluded.reason;
select public.bloom_student_isolate('public.interactive_game_sessions');

-- Correção pura (interna). Mesmas regras de checkAnswer em src/lib/games/play.ts.
create or replace function public.interactive_game_grade(p_game uuid, p_kind text, c jsonb, p_settings jsonb, a jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_reveal boolean := coalesce(p_settings -> 'reveal_answers' <> 'false'::jsonb, true);
  v_item jsonb;
  v_other jsonb;
  v_side_a text;
  v_side_b text;
  v_ok boolean;
  v_results jsonb;
  v_give_up boolean;
begin
  case p_kind
  when 'crossword' then
    v_give_up := v_reveal and coalesce(a -> 'reveal' = 'true'::jsonb, false);
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'id', x ->> 'word',
             'correct', e is not null and public.interactive_game_letters(x ->> 'text') = public.interactive_game_letters(e ->> 'answer'),
             'solution', case when v_give_up and e is not null then to_jsonb(public.interactive_game_letters(e ->> 'answer')) end))
             order by xo), '[]'::jsonb)
      into v_results
      from (select x, xo from jsonb_array_elements(case when jsonb_typeof(a -> 'answers') = 'array' then a -> 'answers' else '[]'::jsonb end)
                  with ordinality t(x, xo) limit 40) xs
      left join lateral (select e from jsonb_array_elements(coalesce(c -> 'entries', '[]'::jsonb)) e
                          where e ->> 'id' = xs.x ->> 'word' limit 1) es on true;
    return jsonb_build_object(
      'correct', jsonb_array_length(v_results) > 0 and not exists (
        select 1 from jsonb_array_elements(v_results) r where not (r ->> 'correct')::boolean),
      'results', v_results);

  when 'matching' then
    select p into v_item from jsonb_array_elements(coalesce(c -> 'pairs', '[]'::jsonb)) p
     where p ->> 'id' = a ->> 'left' limit 1;
    select p into v_other from jsonb_array_elements(coalesce(c -> 'pairs', '[]'::jsonb)) p
     where public.interactive_game_oid(p_game, 'm:' || (p ->> 'id')) = a ->> 'right' limit 1;
    v_ok := v_item is not null and v_other is not null and (
      v_item ->> 'id' = v_other ->> 'id'
      or (public.interactive_game_norm(v_item ->> 'term') = public.interactive_game_norm(v_other ->> 'term')
          and public.interactive_game_norm(v_item ->> 'match') = public.interactive_game_norm(v_other ->> 'match')));
    return jsonb_build_object('correct', coalesce(v_ok, false));

  when 'memory' then
    select p, s into v_item, v_side_a
      from jsonb_array_elements(coalesce(c -> 'pairs', '[]'::jsonb)) p cross join (values ('t'), ('m')) sides(s)
     where public.interactive_game_oid(p_game, s || ':' || (p ->> 'id')) = a ->> 'a' limit 1;
    select p, s into v_other, v_side_b
      from jsonb_array_elements(coalesce(c -> 'pairs', '[]'::jsonb)) p cross join (values ('t'), ('m')) sides(s)
     where public.interactive_game_oid(p_game, s || ':' || (p ->> 'id')) = a ->> 'b' limit 1;
    v_ok := v_item is not null and v_other is not null and a ->> 'a' <> a ->> 'b' and v_side_a <> v_side_b and (
      v_item ->> 'id' = v_other ->> 'id'
      or (public.interactive_game_norm(v_item ->> 'term') = public.interactive_game_norm(v_other ->> 'term')
          and public.interactive_game_norm(v_item ->> 'match') = public.interactive_game_norm(v_other ->> 'match')));
    return jsonb_build_object('correct', coalesce(v_ok, false));

  when 'quiz' then
    select q into v_item from jsonb_array_elements(coalesce(c -> 'questions', '[]'::jsonb)) q
     where q ->> 'id' = a ->> 'question' limit 1;
    return jsonb_strip_nulls(jsonb_build_object(
      'correct', v_item is not null and jsonb_typeof(a -> 'option') = 'number' and (v_item -> 'correct') = (a -> 'option'),
      'solution', case when v_reveal and v_item is not null then v_item -> 'correct' end));

  when 'anagram' then
    select w into v_item from jsonb_array_elements(coalesce(c -> 'words', '[]'::jsonb)) w
     where w ->> 'id' = a ->> 'word' limit 1;
    return jsonb_strip_nulls(jsonb_build_object(
      'correct', v_item is not null
                 and public.interactive_game_letters(a ->> 'text') = public.interactive_game_letters(v_item ->> 'word'),
      'solution', case when v_reveal and v_item is not null then to_jsonb(public.interactive_game_letters(v_item ->> 'word')) end));

  when 'word_order' then
    select s into v_item from jsonb_array_elements(coalesce(c -> 'sentences', '[]'::jsonb)) s
     where s ->> 'id' = a ->> 'sentence' limit 1;
    v_ok := v_item is not null and jsonb_typeof(a -> 'tokens') = 'array'
            and public.interactive_game_norm((select string_agg(tk #>> '{}', ' ' order by o)
                                                from jsonb_array_elements(a -> 'tokens') with ordinality t(tk, o)))
                = public.interactive_game_norm(v_item ->> 'text');
    return jsonb_strip_nulls(jsonb_build_object(
      'correct', coalesce(v_ok, false),
      'solution', case when v_reveal and v_item is not null
                       then to_jsonb(btrim(regexp_replace(normalize(v_item ->> 'text', NFC), '\s+', ' ', 'g'))) end));

  when 'cloze' then
    select s into v_item from jsonb_array_elements(coalesce(c -> 'sentences', '[]'::jsonb)) s
     where s ->> 'id' = a ->> 'sentence' limit 1;
    if v_item is null then
      return jsonb_build_object('correct', false, 'results', '[]'::jsonb);
    end if;
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'correct', public.interactive_game_norm(a -> 'answers' ->> (bo - 1)::int) <> ''
                        and exists (select 1 from unnest(string_to_array(m[1], '|')) alt
                                     where btrim(alt) <> ''
                                       and public.interactive_game_norm(alt) = public.interactive_game_norm(a -> 'answers' ->> (bo - 1)::int)),
             'solution', case when v_reveal then
                           to_jsonb((select btrim(alt) from unnest(string_to_array(m[1], '|')) with ordinality u(alt, ao)
                                      where btrim(alt) <> '' order by ao limit 1)) end))
             order by bo), '[]'::jsonb)
      into v_results
      from regexp_matches(coalesce(v_item ->> 'text', ''), '\[([^\[\]]*)\]', 'g') with ordinality r(m, bo);
    return jsonb_build_object(
      'correct', jsonb_array_length(v_results) > 0 and not exists (
        select 1 from jsonb_array_elements(v_results) x where not (x ->> 'correct')::boolean),
      'results', v_results);

  when 'groups' then
    select i into v_item from jsonb_array_elements(coalesce(c -> 'items', '[]'::jsonb)) i
     where i ->> 'id' = a ->> 'item' limit 1;
    return jsonb_strip_nulls(jsonb_build_object(
      'correct', v_item is not null and v_item ->> 'group' = a ->> 'group',
      'solution', case when v_reveal and v_item is not null then v_item -> 'group' end));

  when 'true_false' then
    select s into v_item from jsonb_array_elements(coalesce(c -> 'statements', '[]'::jsonb)) s
     where s ->> 'id' = a ->> 'statement' limit 1;
    return jsonb_strip_nulls(jsonb_build_object(
      'correct', v_item is not null and jsonb_typeof(a -> 'value') = 'boolean' and (v_item -> 'value') = (a -> 'value'),
      'solution', case when v_reveal and v_item is not null then v_item -> 'value' end));

  else
    return null; -- caça-palavras, flashcards e roleta não têm gabarito secreto
  end case;
end;
$$;
revoke all on function public.interactive_game_grade(uuid, text, jsonb, jsonb, jsonb) from public, anon, authenticated;

-- Hash do cliente para os limites (IP + jogo). Prefere cabeçalhos do proxy confiável.
create or replace function public.interactive_game_client_hash(p_game uuid)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_headers jsonb;
  v_ip text;
begin
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    v_headers := null;
  end;
  v_ip := coalesce(nullif(btrim(v_headers ->> 'cf-connecting-ip'), ''),
                   nullif(btrim(v_headers ->> 'x-real-ip'), ''),
                   nullif(btrim(split_part(coalesce(v_headers ->> 'x-forwarded-for', ''), ',', 1)), ''),
                   'unknown');
  return md5(p_game::text || ':client:' || left(v_ip, 100));
end;
$$;
revoke all on function public.interactive_game_client_hash(uuid) from public, anon, authenticated;

-- Abre uma partida. {"session": uuid} | {"error": "rate_limited"} | NULL (jogo indisponível).
create or replace function public.interactive_game_start(p_token text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  g public.interactive_games;
  v_client text;
  v_id uuid;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{32,128}$' then
    return null;
  end if;
  select * into g from public.interactive_games
   where share_token = p_token and shared and status = 'ready';
  if not found or g.kind in ('wordsearch', 'flashcards', 'wheel') then
    return null;
  end if;
  -- limpeza oportunista (limitada) de partidas antigas
  delete from public.interactive_game_sessions
   where id in (select id from public.interactive_game_sessions
                 where created_at < now() - interval '1 day' order by created_at limit 200);
  v_client := public.interactive_game_client_hash(g.id);
  -- uma turma atrás do mesmo IP (escola) ainda cabe: 120 partidas por cliente e 600 por jogo a cada 10 min
  if (select count(*) from public.interactive_game_sessions
       where game_id = g.id and client_hash = v_client and created_at > now() - interval '10 minutes') >= 120
     or (select count(*) from public.interactive_game_sessions
          where game_id = g.id and created_at > now() - interval '10 minutes') >= 600 then
    return jsonb_build_object('error', 'rate_limited');
  end if;
  insert into public.interactive_game_sessions (game_id, client_hash) values (g.id, v_client) returning id into v_id;
  return jsonb_build_object('session', v_id);
exception when others then
  return null;
end;
$$;
revoke all on function public.interactive_game_start(text) from public;
grant execute on function public.interactive_game_start(text) to anon, authenticated;

-- Correção no servidor dentro de uma partida (gabarito nunca vai antes da resposta).
-- {"correct", "solution"?, "results"?} | {"error": "session" | "limit"} | NULL (pedido inválido).
drop function if exists public.interactive_game_check(text, jsonb);
create or replace function public.interactive_game_check(p_token text, p_session uuid, p_answer jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  g public.interactive_games;
  ses public.interactive_game_sessions;
  a jsonb := p_answer;
  v_n int;
  v_budget int;
  v_lock text;
  v_result jsonb;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{32,128}$'
     or a is null or jsonb_typeof(a) <> 'object' or octet_length(a::text) > 8000 then
    return null;
  end if;
  select * into g from public.interactive_games
   where share_token = p_token and shared and status = 'ready';
  if not found or a ->> 'kind' is distinct from g.kind or g.kind in ('wordsearch', 'flashcards', 'wheel') then
    return null;
  end if;
  select * into ses from public.interactive_game_sessions
   where id = p_session and game_id = g.id and created_at > now() - interval '12 hours'
   for update;
  if not found then
    return jsonb_build_object('error', 'session');
  end if;

  v_n := jsonb_array_length(coalesce(g.content -> case g.kind
           when 'crossword' then 'entries' when 'matching' then 'pairs' when 'memory' then 'pairs'
           when 'quiz' then 'questions' when 'anagram' then 'words' when 'word_order' then 'sentences'
           when 'cloze' then 'sentences' when 'groups' then 'items' else 'statements' end, '[]'::jsonb));
  v_budget := case g.kind
    when 'matching' then v_n * v_n + 10          -- pior caso: tentar cada par
    when 'memory' then 2 * v_n * v_n + 20        -- virar cartas é o próprio jogo
    when 'crossword' then 40                     -- verificar várias vezes enquanto preenche
    else 2 * v_n + 10 end;                       -- uma resposta por item (+ folga para repetições)
  if ses.checks >= v_budget then
    return jsonb_build_object('error', 'limit');
  end if;
  update public.interactive_game_sessions set checks = checks + 1 where id = ses.id;

  -- resposta única por item (a primeira vale; repetir devolve o mesmo resultado)
  v_lock := case g.kind
    when 'quiz' then 'q:' || (a ->> 'question')
    when 'true_false' then 't:' || (a ->> 'statement')
    when 'groups' then 'g:' || (a ->> 'item')
    when 'anagram' then 'a:' || (a ->> 'word')
    when 'word_order' then 'o:' || (a ->> 'sentence')
    when 'cloze' then 'c:' || (a ->> 'sentence') end;
  if ses.answers ? 'crossword:given_up' then
    return ses.answers -> 'crossword:given_up';
  end if;
  if v_lock is not null and ses.answers ? v_lock then
    return ses.answers -> v_lock;
  end if;

  v_result := public.interactive_game_grade(g.id, g.kind, g.content, g.settings, a);

  if v_lock is not null and v_result is not null and exists (
       select 1 from jsonb_array_elements(coalesce(g.content -> case g.kind
                when 'quiz' then 'questions' when 'true_false' then 'statements' when 'groups' then 'items'
                when 'anagram' then 'words' else 'sentences' end, '[]'::jsonb)) x
        where x ->> 'id' = substr(v_lock, 3)) then
    update public.interactive_game_sessions set answers = answers || jsonb_build_object(v_lock, v_result) where id = ses.id;
  elsif g.kind = 'crossword' and coalesce(a -> 'reveal' = 'true'::jsonb, false)
        and coalesce(g.settings -> 'reveal_answers' <> 'false'::jsonb, true) then
    update public.interactive_game_sessions set answers = answers || jsonb_build_object('crossword:given_up', v_result) where id = ses.id;
  end if;
  return v_result;
exception when others then
  return null;
end;
$$;
revoke all on function public.interactive_game_check(text, uuid, jsonb) from public;
grant execute on function public.interactive_game_check(text, uuid, jsonb) to anon, authenticated;

commit;
