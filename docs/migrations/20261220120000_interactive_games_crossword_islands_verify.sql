-- Verificação de 20261220120000_interactive_games_crossword_islands_manual.sql (somente leitura;
-- todas as linhas devem ter ok = true).
select 'aceita palavras separadas (sem cruzamento)' as check_name,
       public.interactive_game_crossword_ok(
         '[{"id":"a","answer":"cat"},{"id":"b","answer":"dog"}]'::jsonb,
         '{"rows":3,"cols":5,"placements":[{"id":"a","row":0,"col":0,"dir":"across","number":1},{"id":"b","row":2,"col":2,"dir":"across","number":2}]}'::jsonb) as ok
union all
select 'continua aceitando palavras cruzadas',
       public.interactive_game_crossword_ok(
         '[{"id":"a","answer":"cat"},{"id":"b","answer":"tea"}]'::jsonb,
         '{"rows":3,"cols":3,"placements":[{"id":"a","row":0,"col":0,"dir":"across","number":1},{"id":"b","row":0,"col":2,"dir":"down","number":2}]}'::jsonb)
union all
select 'recusa letras diferentes na mesma casa',
       not public.interactive_game_crossword_ok(
         '[{"id":"a","answer":"cat"},{"id":"b","answer":"dog"}]'::jsonb,
         '{"rows":3,"cols":3,"placements":[{"id":"a","row":0,"col":0,"dir":"across","number":1},{"id":"b","row":0,"col":2,"dir":"down","number":2}]}'::jsonb)
union all
select 'recusa duas palavras na mesma direção na mesma casa',
       not public.interactive_game_crossword_ok(
         '[{"id":"a","answer":"cat"},{"id":"b","answer":"tea"}]'::jsonb,
         '{"rows":1,"cols":5,"placements":[{"id":"a","row":0,"col":0,"dir":"across","number":1},{"id":"b","row":0,"col":2,"dir":"across","number":2}]}'::jsonb)
union all
select 'recusa palavra fora da grade',
       not public.interactive_game_crossword_ok(
         '[{"id":"a","answer":"cat"},{"id":"b","answer":"dog"}]'::jsonb,
         '{"rows":2,"cols":5,"placements":[{"id":"a","row":0,"col":0,"dir":"across","number":1},{"id":"b","row":2,"col":2,"dir":"across","number":2}]}'::jsonb)
union all
select 'função sem EXECUTE para anon/authenticated',
       not has_function_privilege('anon', 'public.interactive_game_crossword_ok(jsonb, jsonb)', 'execute')
       and not has_function_privilege('authenticated', 'public.interactive_game_crossword_ok(jsonb, jsonb)', 'execute');
