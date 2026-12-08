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
--   3. interactive_game_check(token, resposta): corrige uma resposta no servidor e só então
--      devolve se acertou (e a resposta esperada, se o professor deixou "mostrar respostas").
--      Somente leitura: não grava nada, não exige conta, limites de tamanho na entrada.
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
-- 4. Link público: jogo compartilhado e pronto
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
-- 5. Correção no servidor (gabarito nunca vai antes da resposta)
-- ----------------------------------------------------------------------------------------
create or replace function public.interactive_game_check(p_token text, p_answer jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  g public.interactive_games;
  c jsonb;
  a jsonb := p_answer;
  v_reveal boolean;
  v_item jsonb;
  v_other jsonb;
  v_side_a text;
  v_side_b text;
  v_ok boolean;
  v_results jsonb;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{32,128}$'
     or a is null or jsonb_typeof(a) <> 'object' or octet_length(a::text) > 8000 then
    return null;
  end if;
  select * into g from public.interactive_games
   where share_token = p_token and shared and status = 'ready';
  if not found or a ->> 'kind' is distinct from g.kind then
    return null;
  end if;
  c := g.content;
  v_reveal := coalesce((g.settings ->> 'reveal_answers')::boolean, true);

  case g.kind
  when 'crossword' then
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', x ->> 'word',
             'correct', e is not null and public.interactive_game_letters(x ->> 'text') = public.interactive_game_letters(e ->> 'answer'),
             'solution', case when v_reveal and e is not null then to_jsonb(public.interactive_game_letters(e ->> 'answer')) end)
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
     where public.interactive_game_oid(g.id, 'm:' || (p ->> 'id')) = a ->> 'right' limit 1;
    v_ok := v_item is not null and v_other is not null and (
      v_item ->> 'id' = v_other ->> 'id'
      or (public.interactive_game_norm(v_item ->> 'term') = public.interactive_game_norm(v_other ->> 'term')
          and public.interactive_game_norm(v_item ->> 'match') = public.interactive_game_norm(v_other ->> 'match')));
    return jsonb_build_object('correct', v_ok);

  when 'memory' then
    select p, s into v_item, v_side_a
      from jsonb_array_elements(coalesce(c -> 'pairs', '[]'::jsonb)) p cross join (values ('t'), ('m')) sides(s)
     where public.interactive_game_oid(g.id, s || ':' || (p ->> 'id')) = a ->> 'a' limit 1;
    select p, s into v_other, v_side_b
      from jsonb_array_elements(coalesce(c -> 'pairs', '[]'::jsonb)) p cross join (values ('t'), ('m')) sides(s)
     where public.interactive_game_oid(g.id, s || ':' || (p ->> 'id')) = a ->> 'b' limit 1;
    v_ok := v_item is not null and v_other is not null and a ->> 'a' <> a ->> 'b' and v_side_a <> v_side_b and (
      v_item ->> 'id' = v_other ->> 'id'
      or (public.interactive_game_norm(v_item ->> 'term') = public.interactive_game_norm(v_other ->> 'term')
          and public.interactive_game_norm(v_item ->> 'match') = public.interactive_game_norm(v_other ->> 'match')));
    return jsonb_build_object('correct', v_ok);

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
exception when others then
  return null;
end;
$$;

revoke all on function public.interactive_game_check(text, jsonb) from public;
grant execute on function public.interactive_game_check(text, jsonb) to anon, authenticated;

commit;
