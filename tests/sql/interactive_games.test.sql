-- ============================================================================
-- TESTES LOCAIS — Jogos interativos (20261219120000)
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Use tests/sql/interactive_games.run.sh. Cada linha deve começar com OK.
--   Professora A (...0a) cria jogos; professora B (...0b) tenta ler/alterar; anon usa o link.
-- ============================================================================
\set QUIET on
\pset tuples_only on
\pset format unaligned
create or replace function pg_temp.expect_fail(p_sql text, p_label text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'FAIL  ' || p_label || ' (executou sem erro)';
exception when others then
  return 'OK    ' || p_label || '  [' || sqlstate || ']';
end $$;
create or replace function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
create or replace function pg_temp.tok(p text) returns text language sql as $$ select repeat(p, 64) $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

\o /dev/null
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@example.test'),
  ('00000000-0000-0000-0000-00000000000b', 'b@example.test');
\o

set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
\echo '--- Professora A cria jogos'
\o /dev/null
insert into public.interactive_games (kind, title, status, shared, share_token, settings, content) values
 ('quiz', 'Quiz cores', 'ready', true, pg_temp.tok('q'), '{"reveal_answers": true}',
  '{"questions":[{"id":"q1","prompt":"Red em português?","options":["Azul","Vermelho","Verde"],"correct":1}]}'),
 ('quiz', 'Quiz sem gabarito depois', 'ready', true, pg_temp.tok('r'), '{"reveal_answers": false}',
  '{"questions":[{"id":"q1","prompt":"Blue?","options":["Azul","Rosa"],"correct":0}]}'),
 ('true_false', 'V ou F', 'ready', true, pg_temp.tok('t'), '{}',
  '{"statements":[{"id":"s1","text":"The sky is green.","value":false}]}'),
 ('matching', 'Pares', 'ready', true, pg_temp.tok('m'), '{}',
  '{"pairs":[{"id":"p1","term":"cat","match":"gato"},{"id":"p2","term":"dog","match":"cachorro"}]}'),
 ('memory', 'Memória repetida', 'ready', true, pg_temp.tok('y'), '{}',
  '{"pairs":[{"id":"p1","term":"cat","match":"gato"},{"id":"p2","term":"cat","match":"gato"},{"id":"p3","term":"sun","match":"sol"}]}'),
 ('cloze', 'Lacunas', 'ready', true, pg_temp.tok('c'), '{}',
  '{"sentences":[{"id":"c1","text":"I [am|''m] in the [avião|aviao]."}]}'),
 ('anagram', 'Anagrama', 'ready', true, pg_temp.tok('n'), '{}',
  '{"words":[{"id":"w1","word":"Maçã","hint":"fruta"}]}'),
 ('word_order', 'Frases', 'ready', true, pg_temp.tok('o'), '{}',
  '{"sentences":[{"id":"s1","text":"Where are   you from?"}]}'),
 ('groups', 'Grupos', 'ready', true, pg_temp.tok('g'), '{}',
  '{"groups":[{"id":"ga","name":"Animals"},{"id":"gf","name":"Food"}],"items":[{"id":"i1","text":"dog","group":"ga"},{"id":"i2","text":"bread","group":"gf"}]}'),
 ('crossword', 'Cruzadinha', 'ready', true, pg_temp.tok('x'), '{}',
  '{"entries":[{"id":"e1","answer":"teacher","clue":"Professor"},{"id":"e2","answer":"each","clue":"Cada"}],
    "layout":{"rows":4,"cols":7,"placements":[{"id":"e1","row":0,"col":0,"dir":"across","number":1},{"id":"e2","row":0,"col":1,"dir":"down","number":2}]}}'),
 ('wordsearch', 'Caça', 'ready', true, pg_temp.tok('w'), '{}',
  '{"words":[{"id":"w1","text":"cat"}],"layout":{"size":3,"rows":[["C","A","T"],["X","Y","Z"],["Q","W","E"]],"placements":[{"id":"w1","row":0,"col":0,"dr":0,"dc":1}]}}'),
 ('flashcards', 'Rascunho', 'draft', false, pg_temp.tok('d'), '{}', '{"cards":[{"id":"k1","front":"hi","back":"oi"}]}'),
 ('wheel', 'Roleta pronta não compartilhada', 'ready', false, pg_temp.tok('h'), '{}', '{"items":[{"id":"a","text":"Talk"},{"id":"b","text":"Sing"}]}');
\o
select pg_temp.expect((select count(*) from public.interactive_games) = 13, 'A vê os próprios 13 jogos');
select pg_temp.expect((select bool_and(teacher_id = '00000000-0000-0000-0000-00000000000a') from public.interactive_games),
  'teacher_id preenchido pelo banco (auth.uid())');
select pg_temp.expect_fail($$insert into public.interactive_games (kind, title, status, shared) values ('quiz', 'x', 'draft', true)$$,
  'Rascunho não pode ficar compartilhado');
select pg_temp.expect_fail($$insert into public.interactive_games (kind, title) values ('pacman', 'x')$$, 'Tipo desconhecido recusado');
select pg_temp.expect_fail($$insert into public.interactive_games (kind, title) values ('quiz', '   ')$$, 'Título vazio recusado');
select pg_temp.expect_fail($$insert into public.interactive_games (kind, title, share_token) values ('quiz', 'x', 'curto')$$,
  'Token curto/previsível recusado');
select pg_temp.expect(length((select share_token from public.interactive_games where title = 'Rascunho')) = 64
  and (select share_token from public.interactive_games where kind = 'quiz' limit 1) is not null,
  'Token padrão gerado pelo banco quando não informado');

\echo '--- Isolamento entre professores'
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.expect((select count(*) from public.interactive_games) = 0, 'B não lê jogos de A');
update public.interactive_games set title = 'invadido';
delete from public.interactive_games;
select pg_temp.expect_fail($$insert into public.interactive_games (teacher_id, kind, title) values ('00000000-0000-0000-0000-00000000000a', 'quiz', 'falso')$$,
  'B não cria jogo em nome de A');
reset role; reset request.jwt.claim.sub;
select pg_temp.expect((select count(*) from public.interactive_games where title = 'invadido') = 0
  and (select count(*) from public.interactive_games) = 13, 'B não altera nem exclui jogos de A');
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.expect_fail($$update public.interactive_games set teacher_id = '00000000-0000-0000-0000-00000000000b' where title = 'Quiz cores'$$,
  'A não transfere jogo para outra conta');
reset role;

\echo '--- Link público (anon)'
set role anon; reset request.jwt.claim.sub;
select pg_temp.expect_fail($$select * from public.interactive_games$$, 'anon não lê a tabela');
select pg_temp.expect(public.interactive_game_public(pg_temp.tok('q')) ->> 'kind' = 'quiz'
  and public.interactive_game_public(pg_temp.tok('q')) -> 'data' -> 'questions' -> 0 -> 'options' -> 1 ->> 'text' = 'Vermelho',
  'Quiz compartilhado abre com perguntas e alternativas');
select pg_temp.expect(public.interactive_game_public(pg_temp.tok('d')) is null and public.interactive_game_public(pg_temp.tok('h')) is null
  and public.interactive_game_public(pg_temp.tok('z')) is null and public.interactive_game_public('../../etc') is null
  and public.interactive_game_public(null) is null,
  'Rascunho, não compartilhado, token inexistente ou inválido: nada');
select pg_temp.expect(position('correct' in public.interactive_game_public(pg_temp.tok('q'))::text) = 0,
  'Quiz público sem alternativa correta');
select pg_temp.expect(position('value' in (public.interactive_game_public(pg_temp.tok('t')) -> 'data')::text) = 0
  and position('false' in (public.interactive_game_public(pg_temp.tok('t')) -> 'data')::text) = 0, 'V/F público sem a resposta');
select pg_temp.expect(position('"am' in public.interactive_game_public(pg_temp.tok('c'))::text) = 0
  and position('avião' in public.interactive_game_public(pg_temp.tok('c'))::text) = 0
  and (public.interactive_game_public(pg_temp.tok('c')) -> 'data' -> 'sentences' -> 0 ->> 'blanks')::int = 2,
  'Lacunas públicas sem respostas (só o texto em volta e o número de lacunas)');
select pg_temp.expect(position('group' in (public.interactive_game_public(pg_temp.tok('g')) -> 'data' -> 'items')::text) = 0,
  'Grupos públicos sem a classificação dos itens');
select pg_temp.expect(position('TEACHER' in public.interactive_game_public(pg_temp.tok('x'))::text) = 0
  and position('answer' in (public.interactive_game_public(pg_temp.tok('x')) -> 'data')::text) = 0
  and (public.interactive_game_public(pg_temp.tok('x')) -> 'data' -> 'words' -> 0 ->> 'length')::int = 7,
  'Cruzadinha pública só com posições, tamanhos e pistas');
select pg_temp.expect(public.interactive_game_public(pg_temp.tok('n')) -> 'data' -> 'words' -> 0 -> 'letters' = '["A","Ã","M","Ç"]'::jsonb
  or position('MAÇÃ' in public.interactive_game_public(pg_temp.tok('n'))::text) = 0, 'Anagrama público com letras fora de ordem (acentos inteiros)');
select pg_temp.expect((select string_agg(x #>> '{}', ' ') from jsonb_array_elements(public.interactive_game_public(pg_temp.tok('o')) -> 'data' -> 'sentences' -> 0 -> 'tokens') x)
  <> 'Where are you from?', 'Frase pública com palavras fora de ordem');
select pg_temp.expect(position('"p1"' in (public.interactive_game_public(pg_temp.tok('m')) -> 'data' -> 'right')::text) = 0
  and position('"p1"' in public.interactive_game_public(pg_temp.tok('y'))::text) = 0,
  'Pares e memória com ids opacos (o par não aparece)');
select pg_temp.expect(not (public.interactive_game_public(pg_temp.tok('q')) ? 'teacher_id')
  and position('00000000-0000-0000-0000-00000000000a' in public.interactive_game_public(pg_temp.tok('q'))::text) = 0
  and position(pg_temp.tok('q') in public.interactive_game_public(pg_temp.tok('q'))::text) = 0,
  'Sem teacher_id, id interno nem token na resposta pública');

\echo '--- Correção no servidor'
select pg_temp.expect((public.interactive_game_check(pg_temp.tok('q'), '{"kind":"quiz","question":"q1","option":1}') ->> 'correct')::boolean
  and not (public.interactive_game_check(pg_temp.tok('q'), '{"kind":"quiz","question":"q1","option":0}') ->> 'correct')::boolean
  and public.interactive_game_check(pg_temp.tok('q'), '{"kind":"quiz","question":"q1","option":0}') ->> 'solution' = '1',
  'Quiz: acerto, erro e gabarito só depois de responder');
select pg_temp.expect(not (public.interactive_game_check(pg_temp.tok('r'), '{"kind":"quiz","question":"q1","option":1}') ? 'solution'),
  'Quiz com "mostrar respostas" desligado não revela o gabarito');
select pg_temp.expect((public.interactive_game_check(pg_temp.tok('t'), '{"kind":"true_false","statement":"s1","value":false}') ->> 'correct')::boolean
  and not (public.interactive_game_check(pg_temp.tok('t'), '{"kind":"true_false","statement":"s1","value":"false"}') ->> 'correct')::boolean,
  'V/F: acerto e valor de tipo errado recusado');
reset role;
create temp table oids as select public.interactive_game_oid(id, 'm:p1') as m1, public.interactive_game_oid(id, 'm:p2') as m2
  from public.interactive_games where title = 'Pares';
create temp table moids as select public.interactive_game_oid(id, 't:p1') as t1, public.interactive_game_oid(id, 'm:p2') as m2,
  public.interactive_game_oid(id, 'm:p3') as m3, public.interactive_game_oid(id, 't:p2') as t2 from public.interactive_games where title = 'Memória repetida';
grant select on oids, moids to anon;
set role anon;
select pg_temp.expect((public.interactive_game_check(pg_temp.tok('m'), jsonb_build_object('kind','matching','left','p1','right',(select m1 from oids))) ->> 'correct')::boolean
  and not (public.interactive_game_check(pg_temp.tok('m'), jsonb_build_object('kind','matching','left','p1','right',(select m2 from oids))) ->> 'correct')::boolean,
  'Pares: par certo e par errado');
select pg_temp.expect((public.interactive_game_check(pg_temp.tok('y'), jsonb_build_object('kind','memory','a',(select t1 from moids),'b',(select m2 from moids))) ->> 'correct')::boolean
  and not (public.interactive_game_check(pg_temp.tok('y'), jsonb_build_object('kind','memory','a',(select t1 from moids),'b',(select m3 from moids))) ->> 'correct')::boolean
  and not (public.interactive_game_check(pg_temp.tok('y'), jsonb_build_object('kind','memory','a',(select t1 from moids),'b',(select t2 from moids))) ->> 'correct')::boolean,
  'Memória com pares repetidos: qualquer "cat" combina com qualquer "gato"; dois "cat" não');
select pg_temp.expect((public.interactive_game_check(pg_temp.tok('c'), '{"kind":"cloze","sentence":"c1","answers":["  AM ","AVIÃO"]}') ->> 'correct')::boolean
  and (public.interactive_game_check(pg_temp.tok('c'), '{"kind":"cloze","sentence":"c1","answers":["''m","aviao"]}') ->> 'correct')::boolean
  and public.interactive_game_check(pg_temp.tok('c'), '{"kind":"cloze","sentence":"c1","answers":["is",""]}') = '{"correct":false,"results":[{"correct":false,"solution":"am"},{"correct":false,"solution":"avião"}]}'::jsonb,
  'Lacunas: maiúsculas/espaços, acentos, alternativas e lacuna vazia');
select pg_temp.expect((public.interactive_game_check(pg_temp.tok('n'), '{"kind":"anagram","word":"w1","text":"maçã"}') ->> 'correct')::boolean
  and not (public.interactive_game_check(pg_temp.tok('n'), '{"kind":"anagram","word":"w1","text":"maca"}') ->> 'correct')::boolean,
  'Anagrama com acentos');
select pg_temp.expect((public.interactive_game_check(pg_temp.tok('o'), '{"kind":"word_order","sentence":"s1","tokens":["Where","are","you","from?"]}') ->> 'correct')::boolean
  and not (public.interactive_game_check(pg_temp.tok('o'), '{"kind":"word_order","sentence":"s1","tokens":["are","Where","you","from?"]}') ->> 'correct')::boolean,
  'Frases com pontuação: ordem certa e errada');
select pg_temp.expect((public.interactive_game_check(pg_temp.tok('g'), '{"kind":"groups","item":"i1","group":"ga"}') ->> 'correct')::boolean
  and public.interactive_game_check(pg_temp.tok('g'), '{"kind":"groups","item":"i1","group":"gf"}') ->> 'solution' = 'ga',
  'Grupos: acerto e grupo certo revelado depois do erro');
select pg_temp.expect(public.interactive_game_check(pg_temp.tok('x'), '{"kind":"crossword","answers":[{"word":"e1","text":"teacher"},{"word":"e2","text":"eech"}]}')
  = '{"correct":false,"results":[{"id":"e1","correct":true,"solution":"TEACHER"},{"id":"e2","correct":false,"solution":"EACH"}]}'::jsonb,
  'Cruzadinha: correção por palavra');
select pg_temp.expect(public.interactive_game_check(pg_temp.tok('q'), '{"kind":"true_false","statement":"q1","value":true}') is null
  and public.interactive_game_check(pg_temp.tok('d'), '{"kind":"flashcards"}') is null
  and public.interactive_game_check(pg_temp.tok('q'), jsonb_build_object('kind', 'quiz', 'pad', repeat('x', 9000))) is null
  and public.interactive_game_check(pg_temp.tok('w'), '{"kind":"wordsearch"}') is null,
  'Tipo trocado, rascunho, resposta gigante e jogo sem gabarito secreto: nada');
reset role;
select pg_temp.expect(not has_function_privilege('anon', 'public.interactive_game_play_data(uuid, text, jsonb)', 'execute'),
  'anon não chama a projeção interna');
