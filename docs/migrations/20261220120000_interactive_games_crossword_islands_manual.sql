-- =============================================================================================
-- Jogos interativos — cruzadinha com palavras desconectadas (ilhas)            20261220120000
-- =============================================================================================
-- APLICAÇÃO MANUAL (SQL Editor do Supabase), depois de 20261219120000_interactive_games_manual.sql.
-- Idempotente (create or replace). Não cria tabelas nem altera dados, grants, RLS ou outros jogos.
--
-- O que muda: interactive_game_crossword_ok deixa de exigir que todas as palavras estejam ligadas
-- por cruzamentos. O gerador do navegador agora cruza o máximo possível de palavras e coloca as que
-- não cruzam com nenhuma outra em áreas separadas da grade (com margem vazia). As demais regras
-- continuam: cada palavra uma vez, dentro da grade, letras iguais nos cruzamentos e nunca duas
-- palavras na mesma direção na mesma casa. O trigger interactive_games_validate passa a aceitar
-- essas cruzadinhas como "prontas" sem nenhuma outra alteração.
-- Verificação: 20261220120000_interactive_games_crossword_islands_verify.sql
-- Reversão:    20261220120000_interactive_games_crossword_islands_rollback.sql
-- =============================================================================================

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
  with w as (
    select p ->> 'id' as id, (p ->> 'row')::int as r0, (p ->> 'col')::int as c0, p ->> 'dir' as dir,
           public.interactive_game_letters(e ->> 'answer') as word
      from jsonb_array_elements(p_layout -> 'placements') p
      join jsonb_array_elements(p_entries) e on e ->> 'id' = p ->> 'id'),
  cells as (
    select w.id, w.dir, ch,
           w.r0 + case when w.dir = 'down' then i::int - 1 else 0 end as r,
           w.c0 + case when w.dir = 'across' then i::int - 1 else 0 end as c
      from w, regexp_split_to_table(w.word, '') with ordinality t(ch, i))
  select not exists (select 1 from cells where r >= v_rows or c >= v_cols)
     and not exists (select 1 from cells group by r, c having count(distinct ch) > 1 or count(*) <> count(distinct dir))
    into v_ok;
  return coalesce(v_ok, false);
end;
$$;

revoke all on function public.interactive_game_crossword_ok(jsonb, jsonb) from public, anon, authenticated;
