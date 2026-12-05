-- ============================================================================
-- TESTES LOCAIS — Bloom Student: ecossistema (20261209120000)
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Rode com tests/sql/bloom_student_portal.run.sh. Cada linha deve começar com OK.
-- ============================================================================
\set QUIET on
set client_min_messages = warning;
\pset tuples_only on
\pset format unaligned

create function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
create function pg_temp.u(p text) returns text language sql as $$
  select '00000000-0000-0000-0000-0000000000' || p $$;
create function pg_temp.claims(p_uid text, p_student boolean) returns text language sql as $$
  select json_build_object('sub', pg_temp.u(p_uid), 'role', case when p_student then 'bloom_student' else 'authenticated' end,
    'app_metadata', case when p_student then json_build_object('provider', 'email', 'bloom_account', 'student')
                         else json_build_object('provider', 'email') end)::text $$;
create function pg_temp.val(p_uid text, p_student boolean, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', pg_temp.claims(p_uid, p_student), true);
  perform set_config('request.jwt.claim.sub', pg_temp.u(p_uid), true);
  perform set_config('role', case when p_student then 'bloom_student' else 'authenticated' end, true);
  if p_sql ~* '^\s*(insert|update|delete)' and p_sql !~* '\mreturning\M' then execute p_sql; else execute p_sql into v; end if;
  perform set_config('role', 'none', true);
  return coalesce(v, 'ok');
exception when others then
  return sqlstate || ':' || sqlerrm;
end $$;
-- Professor (c1/c2) e alunos (e1 → 6a, e2 → 6b, ambos de c1; e3 → 6c, de c2).
-- Processo interno sem usuário (ex.: rotina automática).
create function pg_temp.sys(p_sql text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate || ':' || sqlerrm;
end $$;
create function pg_temp.t(p_sql text) returns text language sql as $$ select pg_temp.val('c1', false, p_sql) $$;
create function pg_temp.s(p_uid text, p_sql text) returns text language sql as $$ select pg_temp.val(p_uid, true, p_sql) $$;

\echo '--- Ecossistema: preparação'
insert into auth.users (id, email) values (pg_temp.u('c1')::uuid, 'eco1@prof.test'), (pg_temp.u('c2')::uuid, 'eco2@prof.test');
insert into public.students (id, teacher_id, full_name) values
  (pg_temp.u('6a')::uuid, pg_temp.u('c1')::uuid, 'Ana'), (pg_temp.u('6b')::uuid, pg_temp.u('c1')::uuid, 'Beto'),
  (pg_temp.u('6c')::uuid, pg_temp.u('c2')::uuid, 'Caio');
insert into auth.users (id, email, raw_app_meta_data, role) values
  (pg_temp.u('e1')::uuid, 'ana@eco.test', '{"bloom_account":"student"}', 'bloom_student'),
  (pg_temp.u('e2')::uuid, 'beto@eco.test', '{"bloom_account":"student"}', 'bloom_student'),
  (pg_temp.u('e3')::uuid, 'caio@eco.test', '{"bloom_account":"student"}', 'bloom_student');
insert into public.student_portal_accounts (teacher_id, student_id, email, user_id, status) values
  (pg_temp.u('c1')::uuid, pg_temp.u('6a')::uuid, 'ana@eco.test', pg_temp.u('e1')::uuid, 'active'),
  (pg_temp.u('c1')::uuid, pg_temp.u('6b')::uuid, 'beto@eco.test', pg_temp.u('e2')::uuid, 'active'),
  (pg_temp.u('c2')::uuid, pg_temp.u('6c')::uuid, 'caio@eco.test', pg_temp.u('e3')::uuid, 'active');
insert into public.classes (id, teacher_id, name) values (pg_temp.u('cc')::uuid, pg_temp.u('c1')::uuid, 'Turma Eco');
insert into public.class_members (class_id, student_id, teacher_id, joined_at) values
  (pg_temp.u('cc')::uuid, pg_temp.u('6a')::uuid, pg_temp.u('c1')::uuid, current_date - 60),
  (pg_temp.u('cc')::uuid, pg_temp.u('6b')::uuid, pg_temp.u('c1')::uuid, current_date - 60);
-- d1 realizada; d2 passada sem confirmação; d3 futura; d4 turma realizada; d5 de Beto; d6 cancelada.
insert into public.calendar_events (id, teacher_id, student_id, class_id, date, start_time, status) values
  (pg_temp.u('d1')::uuid, pg_temp.u('c1')::uuid, pg_temp.u('6a')::uuid, null, current_date - 14, '10:00', 'Completed'),
  (pg_temp.u('d2')::uuid, pg_temp.u('c1')::uuid, pg_temp.u('6a')::uuid, null, current_date - 7, '10:00', 'Scheduled'),
  (pg_temp.u('d3')::uuid, pg_temp.u('c1')::uuid, pg_temp.u('6a')::uuid, null, current_date + 7, '10:00', 'Scheduled'),
  (pg_temp.u('d4')::uuid, pg_temp.u('c1')::uuid, null, pg_temp.u('cc')::uuid, current_date - 3, '15:00', 'Completed'),
  (pg_temp.u('d5')::uuid, pg_temp.u('c1')::uuid, pg_temp.u('6b')::uuid, null, current_date - 2, '09:00', 'Completed'),
  (pg_temp.u('d6')::uuid, pg_temp.u('c1')::uuid, pg_temp.u('6a')::uuid, null, current_date - 1, '10:00', 'Cancelled'),
  (pg_temp.u('d7')::uuid, pg_temp.u('c2')::uuid, pg_temp.u('6c')::uuid, null, current_date - 1, '10:00', 'Completed');
insert into public.lesson_plans (teacher_id, event_id, student_id, class_id, lesson_number, content, notes) values
  (pg_temp.u('c1')::uuid, pg_temp.u('d1')::uuid, pg_temp.u('6a')::uuid, null, 1, 'Introducing yourself', 'NOTA_SECRETA'),
  (pg_temp.u('c1')::uuid, pg_temp.u('d2')::uuid, pg_temp.u('6a')::uuid, null, 2, 'Family', 'NOTA_SECRETA'),
  (pg_temp.u('c1')::uuid, pg_temp.u('d3')::uuid, pg_temp.u('6a')::uuid, null, 3, 'Food', 'NOTA_SECRETA'),
  (pg_temp.u('c1')::uuid, pg_temp.u('d6')::uuid, pg_temp.u('6a')::uuid, null, 4, 'Travel', 'NOTA_SECRETA'),
  (pg_temp.u('c1')::uuid, pg_temp.u('d4')::uuid, null, pg_temp.u('cc')::uuid, 1, 'Class 1', 'NOTA_SECRETA'),
  (pg_temp.u('c1')::uuid, pg_temp.u('d5')::uuid, pg_temp.u('6b')::uuid, null, 1, 'Beto 1', 'NOTA_SECRETA');
insert into public.attendance_records (teacher_id, event_id, student_id, status) values
  (pg_temp.u('c1')::uuid, pg_temp.u('d1')::uuid, pg_temp.u('6a')::uuid, 'present'),
  (pg_temp.u('c1')::uuid, pg_temp.u('d4')::uuid, pg_temp.u('6b')::uuid, 'absent');
select pg_temp.expect(not exists (select 1 from public.bloom_student_isolation_status() where status <> 'ok')
  and not exists (select 1 from public.bloom_student_exposure())
  and not exists (select 1 from public.bloom_write_gate_unclassified() where table_name like 'student%'),
  'Migration aplicada duas vezes: isolamento ok, papel do aluno sem exposição, tabelas classificadas no bloqueio');
select pg_temp.expect((select count(*) from public.bloom_student_rpcs()) = 24
  and not exists (select 1 from public.bloom_student_rpcs() f where has_function_privilege('authenticated', f, 'EXECUTE') or has_function_privilege('anon', f, 'EXECUTE'))
  and not exists (select 1 from public.bloom_student_rpcs() f where not has_function_privilege('bloom_student', f, 'EXECUTE')),
  '24 RPCs do aluno, executáveis só pelo papel bloom_student');
select pg_temp.expect(not has_function_privilege('bloom_student', 'public.bloom_student_game_build(text, text, jsonb, jsonb)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.bloom_student_visible_games(uuid, uuid)', 'EXECUTE')
  and not has_function_privilege('bloom_student', 'public.student_portal_teacher_progress(uuid)', 'EXECUTE'),
  'Funções internas e RPC do professor fora do alcance do aluno');

\echo '--- Planos e aulas publicados'
select pg_temp.t($$insert into public.student_learning_plans (student_id, title) values ('00000000-0000-0000-0000-00000000006a', 'English Journey') returning id$$) as plan_a \gset
select pg_temp.expect(:'plan_a' ~ '^[0-9a-f-]{36}$', 'Professora cria o plano de aprendizagem (rascunho) sobre o Lesson Plan ativo');
select pg_temp.expect(pg_temp.t($$insert into public.student_learning_plans (student_id, title) values ('00000000-0000-0000-0000-00000000006c', 'x')$$) like '42501:student_not_found%',
  'Não cria plano para aluno de outra professora');
select pg_temp.expect(pg_temp.s('e1', $$select public.student_portal_plans()::text$$) = '[]', 'Plano em rascunho invisível ao aluno');
select pg_temp.t(format($$update public.student_learning_plans set status = 'published' where id = %L$$, :'plan_a')) as ignore \gset
select pg_temp.expect(pg_temp.s('e1', $$select jsonb_array_length(public.student_portal_plans())::text$$) = '1'
  and pg_temp.s('e1', $$select (public.student_portal_plans() -> 0 ->> 'lessons')$$) = '0',
  'Plano publicado aparece; sem lições publicadas, nenhuma aula é exposta (nada é publicado automaticamente)');
update public.student_learning_plans set status = 'draft' where id = :'plan_a';
select pg_temp.expect(pg_temp.val('c2', false, format($$update public.student_learning_plans set status = 'published' where id = %L returning id$$, :'plan_a')) = 'ok',
  'Outra professora não publica o plano (RLS: nada atualizado)');
select pg_temp.expect(pg_temp.sys(format($$update public.student_learning_plans set status = 'published' where id = %L$$, :'plan_a')) like '42501:publish_requires_teacher%'
  and (select status = 'draft' from public.student_learning_plans where id = :'plan_a'),
  'Publicação sem o próprio professor (processo automático) é recusada');
select pg_temp.t(format($$update public.student_learning_plans set status = 'published' where id = %L$$, :'plan_a')) as ignore \gset
select pg_temp.t($$insert into public.student_lesson_publications (event_id, title, objectives, content_covered, published) values
  ('00000000-0000-0000-0000-0000000000d1', 'Lesson 1 — Introducing Yourself', 'Greetings', 'Verb to be', true),
  ('00000000-0000-0000-0000-0000000000d2', 'Lesson 2 — Family', null, null, true),
  ('00000000-0000-0000-0000-0000000000d3', 'Lesson 3 — Food', null, null, true),
  ('00000000-0000-0000-0000-0000000000d6', 'Lesson 4 — Travel', null, null, true),
  ('00000000-0000-0000-0000-0000000000d4', 'Class 1', null, null, true),
  ('00000000-0000-0000-0000-0000000000d5', 'Beto 1', null, null, true)$$) as ignore \gset
select pg_temp.s('e1', format('select public.student_portal_plan(%L)::text', :'plan_a')) as journey \gset
select pg_temp.expect((:'journey')::jsonb -> 'lessons' -> 0 ->> 'title' = 'Lesson 1 — Introducing Yourself'
  and jsonb_array_length((:'journey')::jsonb -> 'lessons') = 4,
  'Jornada: 4 lições publicadas do plano, em ordem de data');
select pg_temp.expect(:'journey' not like '%NOTA_SECRETA%' and :'journey' not like '%"notes"%', 'Notas internas do Lesson Plan nunca saem');
select pg_temp.expect((select string_agg((x ->> 'state') || '/' || coalesce(x ->> 'attendance', '-'), ',' order by (x ->> 'date'))
                         from jsonb_array_elements((:'journey')::jsonb -> 'lessons') x) = 'held/present,not_confirmed/not_recorded,cancelled/not_recorded,upcoming/not_recorded',
  'Situações: realizada/presente, passada sem confirmação (não é "falta"), cancelada, futura; sem registro = not_recorded');
select pg_temp.expect(pg_temp.s('e2', format('select public.student_portal_plan(%L)::text', :'plan_a')) like '42501:plan_not_found%'
  and pg_temp.s('e3', format('select public.student_portal_plan(%L)::text', :'plan_a')) like '42501:plan_not_found%',
  'Outro aluno (mesma ou outra professora) não abre o plano (ID adulterado)');
select pg_temp.expect(pg_temp.s('e2', $$select public.student_portal_lesson('00000000-0000-0000-0000-0000000000d1')::text$$) like '42501:lesson_not_found%',
  'Aluno não abre aula individual de outro aluno');
select pg_temp.expect(pg_temp.s('e2', $$select public.student_portal_lesson('00000000-0000-0000-0000-0000000000d4') ->> 'attendance'$$) = 'absent'
  and pg_temp.s('e1', $$select public.student_portal_lesson('00000000-0000-0000-0000-0000000000d4') ->> 'attendance'$$) = 'not_recorded',
  'Aula de turma: cada aluno vê só a própria presença');
select pg_temp.t($$update public.student_lesson_publications set show_attendance = false where event_id = '00000000-0000-0000-0000-0000000000d4'$$) as ignore \gset
select pg_temp.expect(pg_temp.s('e2', $$select coalesce(public.student_portal_lesson('00000000-0000-0000-0000-0000000000d4') ->> 'attendance', 'oculta')$$) = 'oculta',
  'Professora pode ocultar a presença de uma aula');
select pg_temp.expect(pg_temp.s('e1', $$update public.attendance_records set status = 'present'$$) like '42501:%'
  and pg_temp.s('e1', $$select count(*)::text from public.attendance_records$$) like '42501:%',
  'Aluno não lê nem altera presença diretamente');

\echo '--- Biblioteca e vínculos com aulas'
select pg_temp.t($$insert into public.student_library_items (title, category, content_type, url, resource_type, estimated_minutes, cover_image_url, status)
  values ('Food vocabulary', 'study_guides', 'link', 'https://example.com/food', 'study_guide', 10, 'https://example.com/c.png', 'published') returning id$$) as lib_a \gset
select pg_temp.expect(:'lib_a' ~ '^[0-9a-f-]{36}$', 'Material com novos campos (guia de estudo, capa, duração)');
select pg_temp.expect(pg_temp.t($$insert into public.student_library_items (title, category, content_type, url, cover_image_url) values ('x', 'audio', 'link', 'https://e.com', 'javascript:alert(1)')$$) like '23514:%',
  'Capa com URL insegura recusada');
select pg_temp.expect(pg_temp.s('e1', format('select public.student_portal_library_open(%L)::text', :'lib_a')) like '42501:item_not_found%',
  'Material publicado mas não atribuído nem ligado: inacessível');
select pg_temp.t(format($$insert into public.student_lesson_links (event_id, kind, library_item_id) values ('00000000-0000-0000-0000-0000000000d3', 'library', %L)$$, :'lib_a')) as ignore \gset
select pg_temp.expect(pg_temp.val('c2', false, format($$insert into public.student_lesson_links (teacher_id, event_id, kind, library_item_id) values (auth.uid(), '00000000-0000-0000-0000-0000000000d7', 'library', %L)$$, :'lib_a')) like '42501:link_owner_mismatch%',
  'Outra professora não liga material alheio à própria aula');
select pg_temp.expect(pg_temp.s('e1', format('select public.student_portal_library_open(%L) ->> %L', :'lib_a', 'url')) = 'https://example.com/food'
  and pg_temp.s('e1', $$select public.student_portal_lesson('00000000-0000-0000-0000-0000000000d3') ->> 'materials'$$) = '1',
  'Material ligado a aula publicada: aluno abre, aula conta 1 material');
select pg_temp.expect(pg_temp.s('e2', format('select public.student_portal_library_open(%L)::text', :'lib_a')) like '42501:item_not_found%',
  'Outro aluno não abre o material da aula alheia');
select pg_temp.expect(pg_temp.s('e1', format('select public.student_portal_library_mark(%L, true, true)::text', :'lib_a')) = '{"saved": true, "favorite": true}'
  and pg_temp.s('e1', format('select public.student_portal_library_mark(%L, null, false)::text', :'lib_a')) = '{"saved": true, "favorite": false}',
  'Salvar e favoritar (referência pessoal)');
select pg_temp.s('e1', $$select public.student_portal_folder_save(null, 'Revisão')::text$$) as folder_a \gset
select pg_temp.expect(pg_temp.s('e1', $$select public.student_portal_folder_save(null, ' revisão ')::text$$) like '23505:folder_name_taken%',
  'Nome de pasta duplicado recusado');
select pg_temp.expect(pg_temp.s('e1', format('select public.student_portal_folder_item(%L, %L, true)::text', :'folder_a', :'lib_a')) = ''
  or pg_temp.s('e1', format('select public.student_portal_folder_item(%L, %L, true)::text', :'folder_a', :'lib_a')) = 'ok', 'Item adicionado à pasta');
select pg_temp.expect(pg_temp.s('e2', $$select public.student_portal_folders()::text$$) = '[]'
  and pg_temp.s('e2', format('select public.student_portal_folder_save(%L, %L)::text', :'folder_a', 'hack')) like '42501:folder_not_found%'
  and pg_temp.s('e2', format('select public.student_portal_folder_delete(%L)::text', :'folder_a')) like '42501:folder_not_found%'
  and pg_temp.val('c1', false, $$select count(*)::text from public.student_library_folders$$) like '42501:%',
  'Pastas exclusivas do aluno: outro aluno e a professora não veem nem alteram');
select pg_temp.expect(pg_temp.s('e1', format('select public.student_portal_folder_save(%L, %L)::text', :'folder_a', 'Revisão final')) = :'folder_a'
  and pg_temp.s('e1', $$select public.student_portal_folders() -> 0 ->> 'name'$$) = 'Revisão final', 'Renomear pasta');
select pg_temp.t($$update public.student_lesson_publications set published = false where event_id = '00000000-0000-0000-0000-0000000000d3'$$) as ignore \gset
select pg_temp.expect(pg_temp.s('e1', format('select public.student_portal_library_open(%L)::text', :'lib_a')) like '42501:item_not_found%'
  and pg_temp.s('e1', $$select public.student_portal_folders() -> 0 ->> 'items'$$) = '[]'
  and pg_temp.s('e1', $$select public.student_portal_library_items()::text$$) = '[]',
  'Despublicar a aula remove o acesso ao material (inclusive em pastas e salvos)');
select pg_temp.t($$update public.student_lesson_publications set published = true where event_id = '00000000-0000-0000-0000-0000000000d3'$$) as ignore \gset
select pg_temp.expect(pg_temp.s('e1', format('select public.student_portal_folder_delete(%L)::text', :'folder_a')) in ('', 'ok')
  and (select count(*) from public.student_library_items where id = :'lib_a') = 1, 'Excluir pasta não exclui o material');
select pg_temp.expect(pg_temp.s('e1', $$select (public.student_portal_progress() ->> 'materials_viewed')$$) = '1', 'Histórico: material estudado conta no progresso');

\echo '--- Bloom Games'
select pg_temp.t($$insert into public.student_game_sets (title, kind, items) values ('Food', 'pairs',
  '[{"id":"apple","term":"Apple","match":"Maçã"},{"id":"bread","term":"Bread","match":"Pão"},{"id":"milk","term":"Milk","match":"Leite"},{"id":"egg","term":"Egg","match":"Ovo"}]') returning id$$) as set_a \gset
select pg_temp.expect(pg_temp.t($$insert into public.student_game_sets (title, kind, items) values ('x', 'questions', '[{"id":"q1","prompt":"?","options":["a","a"],"correct":0}]')$$) like '23514:%'
  and pg_temp.t($$insert into public.student_game_sets (title, kind, items) values ('x', 'pairs', '[{"id":"a b","term":"x","match":"y"}]')$$) like '23514:%',
  'Conjunto inválido recusado (opções repetidas, id inseguro)');
select pg_temp.t(format($$insert into public.student_games (set_id, game_type, title, settings) values (%L, 'quiz', 'Food quiz', '{"max_attempts":2,"show_answers":true}') returning id$$, :'set_a')) as game_q \gset
select pg_temp.t(format($$insert into public.student_games (set_id, game_type, title) values (%L, 'memory', 'Food memory') returning id$$, :'set_a')) as game_m \gset
select pg_temp.t(format($$insert into public.student_games (set_id, game_type, title) values (%L, 'unscramble', 'Food letters') returning id$$, :'set_a')) as game_u \gset
select pg_temp.expect(pg_temp.t(format($$insert into public.student_games (set_id, game_type, title) values (%L, 'word_order', 'x') returning id$$, :'set_a')) ~ '^[0-9a-f-]{36}$'
  and pg_temp.t($$update public.student_games set status = 'published' where game_type = 'word_order'$$) like '22023:game_set_incompatible%',
  'Tipo de jogo incompatível com o conjunto não publica');
select pg_temp.t($$delete from public.student_games where game_type = 'word_order'$$) as ignore \gset
select pg_temp.t(format($$update public.student_games set status = 'published' where id in (%L, %L, %L)$$, :'game_q', :'game_m', :'game_u')) as ignore \gset
select pg_temp.expect(pg_temp.s('e1', format('select public.student_portal_game(%L)::text', :'game_q')) like '42501:game_not_found%',
  'Jogo publicado sem atribuição: invisível');
select pg_temp.t(format($$insert into public.student_game_assignments (game_id, student_id) values (%L, '00000000-0000-0000-0000-00000000006a'), (%L, '00000000-0000-0000-0000-00000000006a')$$, :'game_q', :'game_u')) as ignore \gset
select pg_temp.t(format($$insert into public.student_lesson_links (event_id, kind, game_id) values ('00000000-0000-0000-0000-0000000000d4', 'game', %L)$$, :'game_m')) as ignore \gset
select pg_temp.expect(pg_temp.s('e1', $$select jsonb_array_length(public.student_portal_games())::text$$) = '3'
  and pg_temp.s('e2', $$select jsonb_array_length(public.student_portal_games())::text$$) = '1'
  and pg_temp.s('e3', $$select jsonb_array_length(public.student_portal_games())::text$$) = '0',
  'Jogos por atribuição e por aula da turma; aluno de outra professora não vê');
select pg_temp.s('e1', format('select public.student_portal_game_start(%L)::text', :'game_q')) as start_q \gset
select pg_temp.expect(:'start_q' like '{%' and :'start_q' not like '%"key"%' and :'start_q' not like '%"review"%' and :'start_q' not like '%"apple"%' and :'start_q' not like '%"match"%',
  'Início do quiz não expõe gabarito nem ids internos');
select pg_temp.expect((:'start_q')::jsonb ->> 'attempt_id' = pg_temp.s('e1', format('select public.student_portal_game_start(%L) ->> %L', :'game_q', 'attempt_id')),
  'Reiniciar retoma a tentativa em andamento');
select (:'start_q')::jsonb ->> 'attempt_id' as att_q \gset
select pg_temp.expect(pg_temp.s('e2', format('select public.student_portal_game_answer(%L, %L, %L)::text', :'att_q', 'x', '{"option":0}')) like '42501:attempt_not_found%'
  and pg_temp.s('e1', format($$update public.student_game_attempts set score = 100 where id = %L$$, :'att_q')) like '42501:%'
  and pg_temp.s('e1', format($$select state::text from public.student_game_attempts where id = %L$$, :'att_q')) like '42501:%',
  'Tentativa alheia recusada; aluno não lê o gabarito nem grava pontuação diretamente');
-- responde: 1º item certo (usa o gabarito no servidor), demais errados
select key as q1, value::int as q1opt from student_game_attempts a, jsonb_each_text(a.state -> 'key') where a.id = :'att_q' limit 1 \gset
select pg_temp.expect(pg_temp.s('e1', format('select public.student_portal_game_answer(%L, %L, %L)::text', :'att_q', :'q1', json_build_object('option', :q1opt))) = '{"done": false, "correct": true}',
  'Resposta correta conferida no servidor (sem revelar a resposta)');
select pg_temp.expect(pg_temp.s('e1', format('select public.student_portal_game_answer(%L, %L, %L)::text', :'att_q', :'q1', '{"option":0}')) like '42501:already_answered%',
  'Não responde duas vezes o mesmo item');
do $$
declare k text; v int; r text; a uuid := (select id from public.student_game_attempts where status = 'in_progress' and attempt_no = 1 and game_id in (select id from public.student_games where game_type = 'quiz'));
begin
  for k, v in select e.key, e.value::int from public.student_game_attempts t, jsonb_each_text(t.state -> 'key') e
               where t.id = a and not (t.responses -> 'answers' ? e.key) loop
    r := pg_temp.s('e1', format('select public.student_portal_game_answer(%L, %L, %L)::text', a, k, json_build_object('option', case when v = 0 then 1 else 0 end)));
  end loop;
end $$;
select pg_temp.s('e1', format('select public.student_portal_game_finish(%L)::text', :'att_q')) as fin_q \gset
select pg_temp.expect((:'fin_q')::jsonb ->> 'score' = '25.00' and (:'fin_q')::jsonb ->> 'correct' = '1' and (:'fin_q')::jsonb ->> 'errors' = '3'
  and jsonb_array_length((:'fin_q')::jsonb -> 'review') = 4,
  'Pontuação calculada no servidor (1 de 4 = 25) e gabarito liberado só ao concluir');
select pg_temp.expect(pg_temp.s('e1', format('select public.student_portal_game_answer(%L, %L, %L)::text', :'att_q', :'q1', '{"option":0}')) like '42501:attempt_not_found%',
  'Tentativa concluída não aceita mais respostas');
select pg_temp.s('e1', format('select public.student_portal_game_start(%L) ->> %L', :'game_q', 'attempt_id')) as att_q2 \gset
select pg_temp.s('e1', format('select public.student_portal_game_finish(%L)::text', :'att_q2')) as ignore \gset
select pg_temp.expect(pg_temp.s('e1', format('select public.student_portal_game_start(%L)::text', :'game_q')) like '42501:no_attempts_left%',
  'Limite de tentativas respeitado (2)');
-- memória: par certo e par errado
select pg_temp.s('e1', format('select public.student_portal_game_start(%L)::text', :'game_u')) as start_u \gset
select (:'start_u')::jsonb ->> 'attempt_id' as att_u, (:'start_u')::jsonb -> 'payload' -> 'items' -> 0 ->> 'id' as u1 \gset
select pg_temp.expect(pg_temp.s('e1', format('select public.student_portal_game_answer(%L, %L, %L) ->> %L', :'att_u', :'u1',
    json_build_object('text', upper((select a.state -> 'key' ->> :'u1' from public.student_game_attempts a where a.id = :'att_u'))), 'correct')) = 'true',
  'Desembaralhar: resposta conferida sem diferenciar maiúsculas');
select pg_temp.s('e2', format('select public.student_portal_game_start(%L)::text', :'game_m')) as start_m \gset
select (:'start_m')::jsonb ->> 'attempt_id' as att_m \gset
select pg_temp.expect(:'start_m' not like '%apple%' and jsonb_array_length((:'start_m')::jsonb -> 'payload' -> 'cards') = 8, 'Memória: 8 cartas com ids opacos');
select c1, c2 from (select k1.key as c1, k2.key as c2 from public.student_game_attempts a, jsonb_each_text(a.state -> 'key') k1, jsonb_each_text(a.state -> 'key') k2
   where a.id = :'att_m' and k1.value = k2.value and k1.key < k2.key limit 1) x \gset
select c1 as w1, c2 as w2 from (select k1.key as c1, k2.key as c2 from public.student_game_attempts a, jsonb_each_text(a.state -> 'key') k1, jsonb_each_text(a.state -> 'key') k2
   where a.id = :'att_m' and k1.value <> k2.value limit 1) x \gset
select pg_temp.expect(pg_temp.s('e2', format('select public.student_portal_game_answer(%L, null, %L) ->> %L', :'att_m', json_build_object('a', :'w1', 'b', :'w2'), 'correct')) = 'false'
  and pg_temp.s('e2', format('select public.student_portal_game_answer(%L, null, %L) ->> %L', :'att_m', json_build_object('a', :'c1', 'b', :'c2'), 'correct')) = 'true'
  and pg_temp.s('e2', format('select public.student_portal_game_answer(%L, null, %L)::text', :'att_m', json_build_object('a', :'c1', 'b', :'c2'))) like '22023:%',
  'Memória: erro conta, acerto registra par, par repetido recusado');
select pg_temp.expect(pg_temp.t(format($$update public.student_games set status = 'draft' where id = %L$$, :'game_q')) like '42501:game_has_attempts%'
  and pg_temp.t(format($$delete from public.student_games where id = %L$$, :'game_q')) like '42501:game_has_attempts%'
  and pg_temp.t(format($$update public.student_games set settings = '{}' where id = %L$$, :'game_q')) like '42501:game_locked%',
  'Jogo com tentativas: não volta a rascunho, não é excluído, configuração travada');
select pg_temp.expect(pg_temp.t(format($$select string_agg(score::text, ',' order by attempt_no) from public.student_game_attempts where game_id = %L$$, :'game_q')) = '25.00,0.00'
  and pg_temp.t($$select state::text from public.student_game_attempts limit 1$$) like '42501:%'
  and pg_temp.val('c2', false, $$select count(*)::text from public.student_game_attempts$$) = '0',
  'Professora vê resultados (sem o gabarito interno); outra professora não vê nada');
select pg_temp.t(format($$update public.student_games set status = 'unpublished' where id = %L$$, :'game_u')) as ignore \gset
select pg_temp.expect(pg_temp.s('e1', format('select public.student_portal_game_answer(%L, %L, %L)::text', :'att_u', 'x', '{"text":"a"}')) like '42501:attempt_not_found%'
  and pg_temp.s('e1', format('select public.student_portal_game(%L)::text', :'game_u')) like '42501:game_not_found%',
  'Despublicar o jogo remove o acesso, inclusive à tentativa em andamento');

\echo '--- Progresso e integração'
select pg_temp.s('e1', $$select public.student_portal_progress()::text$$) as prog \gset
select pg_temp.expect((:'prog')::jsonb ->> 'lessons_held' = '2' and (:'prog')::jsonb -> 'attendance' ->> 'present' = '1'
  and (:'prog')::jsonb -> 'attendance' ->> 'absent' = '0' and (:'prog')::jsonb -> 'games' ->> 'attempts' = '2'
  and (:'prog')::jsonb ? 'history' and (:'prog')::jsonb ? 'assigned',
  'Progresso do aluno: aulas realizadas, presença (sem inventar faltas), jogos; mantém os campos anteriores');
select pg_temp.expect(pg_temp.t($$select public.student_portal_teacher_progress('00000000-0000-0000-0000-00000000006a') -> 'games' ->> 'attempts'$$) = '2'
  and pg_temp.t($$select public.student_portal_teacher_progress('00000000-0000-0000-0000-00000000006c')::text$$) like '42501:student_not_found%'
  and pg_temp.s('e1', $$select public.student_portal_teacher_progress('00000000-0000-0000-0000-00000000006a')::text$$) like '42501:%',
  'Progresso por aluno para a professora; aluno de outra professora e o próprio aluno recusados');
select pg_temp.expect(pg_temp.s('e1', $$select public.student_portal_lesson('00000000-0000-0000-0000-0000000000d4') ->> 'games'$$) = '1'
  and pg_temp.s('e2', $$select public.student_portal_lesson('00000000-0000-0000-0000-0000000000d4') ->> 'games'$$) = '1',
  'Aula agrega o jogo ligado');
select pg_temp.expect(pg_temp.s('e1', $$insert into public.student_library_saves (student_id, item_id, teacher_id) select student_id, item_id, teacher_id from public.student_library_saves$$) like '42501:%'
  and pg_temp.s('e1', $$select count(*)::text from public.student_games$$) like '42501:%'
  and pg_temp.s('e1', $$select count(*)::text from public.student_learning_plans$$) like '42501:%',
  'Aluno sem acesso direto a tabelas do ecossistema');
\echo '--- Revisão: gabarito, tentativas, jogos publicados, quiz com imagens, fuso'
-- gabarito desligado por padrão: memória (sem configuração) conclui sem revisão
select pg_temp.s('e2', format('select public.student_portal_game_finish(%L)::text', :'att_m')) as fin_m \gset
select pg_temp.expect((:'fin_m')::jsonb -> 'review' = 'null'::jsonb and (:'fin_m')::jsonb ->> 'status' = 'completed'
  and pg_temp.s('e2', format('select public.student_portal_game(%L) ->> %L', :'game_m', 'show_answers')) = 'false',
  'Gabarito desligado por padrão (show_answers = false): conclusão sem revisão');
select pg_temp.expect(pg_temp.t(format($$select string_agg(answers_known::text || '/' || answers_revealed::text, ',' order by attempt_no) from public.student_game_attempts where game_id = %L$$, :'game_q')) = 'false/true,true/true',
  'Tentativa iniciada depois de ver o gabarito fica marcada (answers_known); a primeira não');
select pg_temp.s('e1', format($$select (select x from jsonb_array_elements(public.student_portal_games()) x where x ->> 'game_id' = %L)::text$$, :'game_q')) as st_q \gset
select pg_temp.expect((:'st_q')::jsonb ->> 'attempts' = '2' and (:'st_q')::jsonb ->> 'first_score' = '25.00'
  and (:'st_q')::jsonb ->> 'last_score' = '0.00' and (:'st_q')::jsonb ->> 'best_score' = '25.00'
  and (:'st_q')::jsonb ->> 'best_with_answers' = 'false' and (:'st_q')::jsonb ->> 'show_answers' = 'true',
  'Aluno: primeira, última e melhor nota e número de tentativas');
-- verdadeiro/falso com gabarito liberado e tentativas ilimitadas: melhor nota depois do gabarito fica marcada
select pg_temp.t($$insert into public.student_game_sets (title, kind, items) values ('TF', 'statements',
  '[{"id":"s1","text":"Sky is blue","value":true},{"id":"s2","text":"Fish fly","value":false}]') returning id$$) as set_tf \gset
select pg_temp.t(format($$insert into public.student_games (set_id, game_type, title, settings) values (%L, 'true_false', 'TF', '{"show_answers":true}') returning id$$, :'set_tf')) as game_tf \gset
select pg_temp.t(format($$update public.student_games set status = 'published' where id = %L$$, :'game_tf')) as ignore \gset
select pg_temp.t(format($$insert into public.student_game_assignments (game_id, student_id) values (%L, '00000000-0000-0000-0000-00000000006a')$$, :'game_tf')) as ignore \gset
select pg_temp.s('e1', format('select public.student_portal_game_start(%L) ->> %L', :'game_tf', 'attempt_id')) as tf1 \gset
select pg_temp.s('e1', format('select public.student_portal_game_finish(%L)::text', :'tf1')) as tf1_fin \gset
select pg_temp.s('e1', format('select public.student_portal_game_start(%L) ->> %L', :'game_tf', 'attempt_id')) as tf2 \gset
do $$
declare k text; v text; r text; a uuid := (select id from public.student_game_attempts where status = 'in_progress' and attempt_no = 2
                                             and game_id in (select id from public.student_games where game_type = 'true_false'));
begin
  for k, v in select e.key, e.value from public.student_game_attempts t, jsonb_each_text(t.state -> 'key') e where t.id = a loop
    r := pg_temp.s('e1', format('select public.student_portal_game_answer(%L, %L, %L)::text', a, k, json_build_object('value', v::boolean)));
  end loop;
end $$;
select pg_temp.s('e1', format('select public.student_portal_game_finish(%L)::text', :'tf2')) as tf2_fin \gset
select pg_temp.t($$select (select x from jsonb_array_elements(public.student_portal_teacher_progress('00000000-0000-0000-0000-00000000006a') -> 'games' -> 'results') x
                     where x ->> 'game_type' = 'true_false')::text$$) as tp_tf \gset
select pg_temp.expect(jsonb_array_length((:'tf1_fin')::jsonb -> 'review') = 2 and (:'tf2_fin')::jsonb ->> 'score' = '100.00'
  and (:'tf2_fin')::jsonb ->> 'answers_known' = 'true'
  and (:'tp_tf')::jsonb ->> 'first_score' = '0.00' and (:'tp_tf')::jsonb ->> 'last_score' = '100.00'
  and (:'tp_tf')::jsonb ->> 'best_score' = '100.00' and (:'tp_tf')::jsonb ->> 'attempts' = '2'
  and (:'tp_tf')::jsonb ->> 'best_with_answers' = 'true',
  'Professora: primeira (0), última e melhor (100) e tentativas; melhor nota marcada como obtida depois do gabarito');
-- show_answers pode mudar no jogo publicado; o resto da configuração continua travado
select pg_temp.expect(pg_temp.t(format($$update public.student_games set settings = settings || '{"show_answers":false}' where id = %L$$, :'game_q')) = 'ok'
  and pg_temp.t(format($$update public.student_games set settings = settings || '{"max_attempts":5}' where id = %L$$, :'game_q')) like '42501:game_locked%'
  and pg_temp.s('e1', format('select public.student_portal_game_attempt(%L) -> %L', :'att_q', 'review')) = 'null',
  'Professora liga/desliga o gabarito do jogo publicado; demais configurações travadas');
-- itens do conjunto travados enquanto houver jogo publicado que dependa dele
select pg_temp.expect(pg_temp.t(format($$update public.student_game_sets set items = items || '[{"id":"tea","term":"Tea","match":"Chá"}]' where id = %L$$, :'set_a')) like '42501:set_locked_published%'
  and pg_temp.t(format($$update public.student_game_sets set items = '[]' where id = %L$$, :'set_tf')) like '42501:set_locked_published%'
  and pg_temp.t(format($$update public.student_game_sets set title = 'Food (A1)' where id = %L$$, :'set_a')) = 'ok',
  'Itens do conjunto travados com jogo publicado (título pode mudar)');
select pg_temp.t(format($$update public.student_games set status = 'unpublished' where id in (%L, %L)$$, :'game_q', :'game_m')) as ignore \gset
select pg_temp.expect(pg_temp.t(format($$update public.student_game_sets set items = items || '[{"id":"tea","term":"Tea","match":"Chá"}]' where id = %L$$, :'set_a')) = 'ok'
  and pg_temp.t(format($$select string_agg(score::text, ',' order by attempt_no) from public.student_game_attempts where game_id = %L$$, :'game_q')) = '25.00,0.00'
  and pg_temp.t(format($$update public.student_games set status = 'published' where id = %L$$, :'game_q')) = 'ok',
  'Despublicados os jogos, o conjunto volta a ser editável; tentativas preservadas; republicar valida de novo');
-- quiz de pares só com imagem: sem alternativas vazias
select pg_temp.t($$insert into public.student_game_sets (title, kind, items) values ('Pics', 'pairs',
  '[{"id":"p1","term":"Cat","image_url":"https://img.test/cat.png"},{"id":"p2","term":"Dog","image_url":"https://img.test/dog.png"},
    {"id":"p3","term":"Bird","match":"Pássaro"},{"id":"p4","term":"Cow","match":"vaca"},{"id":"p5","term":"Ox","match":" Vaca "}]') returning id$$) as set_pic \gset
select pg_temp.t(format($$insert into public.student_games (set_id, game_type, title) values (%L, 'quiz', 'Pics quiz') returning id$$, :'set_pic')) as game_pq \gset
select pg_temp.t(format($$insert into public.student_games (set_id, game_type, title) values (%L, 'memory', 'Pics memory') returning id$$, :'set_pic')) as game_pm \gset
select pg_temp.expect(pg_temp.t(format($$update public.student_game_sets set items = '[{"id":"p1","term":"Cat","image_url":"https://img.test/cat.png"},{"id":"p3","term":"Bird","match":"Pássaro"},{"id":"p4","term":"Cow","match":"vaca"},{"id":"p5","term":"Ox","match":"VACA"}]' where id = %L$$, :'set_pic')) = 'ok'
  and pg_temp.t(format($$update public.student_game_sets set items = '[{"id":"p1","term":"Cat","image_url":"https://img.test/cat.png"},{"id":"p2","term":"Dog","image_url":"https://img.test/dog.png"},{"id":"p4","term":"Cow","match":"vaca"},{"id":"p5","term":"Ox","match":" Vaca "}]' where id = %L$$, :'set_pic')) = 'ok'
  and pg_temp.t(format($$update public.student_games set status = 'published' where id = %L$$, :'game_pq')) like '22023:game_quiz_needs_text_answers%'
  and pg_temp.t(format($$update public.student_games set status = 'published' where id = %L$$, :'game_pm')) = 'ok',
  'Quiz sem duas respostas em texto diferentes não publica; memória com o mesmo conjunto publica');
select pg_temp.t(format($$update public.student_games set status = 'unpublished' where id = %L$$, :'game_pm')) as ignore \gset
select pg_temp.t(format($$update public.student_game_sets set items = '[{"id":"p1","term":"Cat","image_url":"https://img.test/cat.png"},{"id":"p2","term":"Dog","image_url":"https://img.test/dog.png"},{"id":"p3","term":"Bird","match":"Pássaro"},{"id":"p4","term":"Cow","match":"vaca"},{"id":"p5","term":"Ox","match":" Vaca "}]' where id = %L$$, :'set_pic')) as ignore \gset
select pg_temp.t(format($$update public.student_games set status = 'published' where id in (%L, %L)$$, :'game_pq', :'game_pm')) as ignore \gset
select pg_temp.t(format($$insert into public.student_game_assignments (game_id, student_id) values (%L, '00000000-0000-0000-0000-00000000006a'), (%L, '00000000-0000-0000-0000-00000000006a')$$, :'game_pq', :'game_pm')) as ignore \gset
select pg_temp.s('e1', format('select public.student_portal_game_start(%L)::text', :'game_pq')) as start_pq \gset
select pg_temp.expect((:'start_pq')::jsonb ->> 'total' = '3'
  and not exists (select 1 from jsonb_array_elements((:'start_pq')::jsonb -> 'payload' -> 'items') q, jsonb_array_elements(q -> 'options') o
                   where jsonb_typeof(o) <> 'string' or btrim(o #>> '{}') = '')
  and not exists (select 1 from jsonb_array_elements((:'start_pq')::jsonb -> 'payload' -> 'items') q
                   where (select count(distinct lower(btrim(o))) from jsonb_array_elements_text(q -> 'options') o) <> jsonb_array_length(q -> 'options')
                      or jsonb_array_length(q -> 'options') < 2)
  and (select bool_and(jsonb_typeof(v) = 'number') from public.student_game_attempts a, jsonb_each(a.state -> 'key') e(k, v) where a.game_id = :'game_pq')
  and not exists (select 1 from jsonb_array_elements((:'start_pq')::jsonb -> 'payload' -> 'items') q, jsonb_array_elements_text(q -> 'options') o where o <> btrim(o)),
  'Quiz usa só pares com texto (3 de 5), sem alternativas vazias ou repetidas e com gabarito válido');
select pg_temp.expect(jsonb_array_length((pg_temp.s('e1', format('select public.student_portal_game_start(%L)::text', :'game_pm')))::jsonb -> 'payload' -> 'cards') = 10,
  'Memória com o mesmo conjunto continua usando todos os pares (inclusive imagens)');
-- bloqueio por assinatura ligado: aluno continua jogando; professora sem assinatura não grava conteúdo de jogos
update public.billing_settings set enforce_write_block = true;
update public.teacher_subscriptions set requires_subscription = true, plan = 'free' where teacher_id = pg_temp.u('c2')::uuid;
select pg_temp.s('e1', format('select public.student_portal_game_start(%L) ->> %L', :'game_tf', 'attempt_id')) as tf3 \gset
select pg_temp.expect(:'tf3' ~ '^[0-9a-f-]{36}$'
  and pg_temp.s('e1', format('select public.student_portal_game_finish(%L) ->> %L', :'tf3', 'answers_known')) = 'true'
  and pg_temp.val('c2', false, $$insert into public.student_game_sets (title, kind, items) values ('x', 'statements', '[{"id":"a","text":"x","value":true}]')$$) like '42501:ACCESS_SUBSCRIPTION_REQUIRED%'
  and pg_temp.t(format($$update public.student_games set settings = settings || '{"show_answers":true}' where id = %L returning 'ok'$$, :'game_q')) = 'ok',
  'Bloqueio por assinatura ligado: aluno joga (tentativas isentas); professora sem assinatura bloqueada; com acesso continua');
update public.billing_settings set enforce_write_block = false;
update public.teacher_subscriptions set requires_subscription = false, plan = 'pro' where teacher_id = pg_temp.u('c2')::uuid;
-- fuso do professor: aula acontecendo agora no horário de São Paulo
update public.profiles set timezone = 'America/Sao_Paulo' where id = pg_temp.u('c1')::uuid;
update public.calendar_events set date = ((now() at time zone 'America/Sao_Paulo') - interval '30 minutes')::date,
       start_time = ((now() at time zone 'America/Sao_Paulo') - interval '30 minutes')::time,
       end_time = ((now() at time zone 'America/Sao_Paulo') + interval '30 minutes')::time,
       location_link = 'https://meet.test/aula'
 where id = pg_temp.u('d3')::uuid;
select pg_temp.expect(pg_temp.s('e1', $$select public.student_portal_lesson('00000000-0000-0000-0000-0000000000d3') ->> 'state'$$) = 'upcoming'
  and pg_temp.s('e1', $$select public.student_portal_lesson('00000000-0000-0000-0000-0000000000d3') ->> 'location_link'$$) = 'https://meet.test/aula'
  and pg_temp.s('e1', $$select location_link from public.student_portal_lessons() where event_id = '00000000-0000-0000-0000-0000000000d3'$$) = 'https://meet.test/aula',
  'Aula em andamento no fuso do professor: "próxima" e com link (jornada e lista antiga)');
update public.profiles set timezone = 'Asia/Tokyo' where id = pg_temp.u('c1')::uuid;
select pg_temp.expect(pg_temp.s('e1', $$select public.student_portal_lesson('00000000-0000-0000-0000-0000000000d3') ->> 'state'$$) = 'not_confirmed'
  and pg_temp.s('e1', $$select coalesce(public.student_portal_lesson('00000000-0000-0000-0000-0000000000d3') ->> 'location_link', 'sem')$$) = 'sem'
  and pg_temp.s('e1', $$select coalesce(location_link, 'sem') from public.student_portal_lessons() where event_id = '00000000-0000-0000-0000-0000000000d3'$$) = 'sem',
  'Mesmo horário lido em outro fuso do professor (12 h à frente): aula já terminou, sem link');
update public.profiles set timezone = 'Marte/Base' where id = pg_temp.u('c1')::uuid;
select pg_temp.expect(pg_temp.s('e1', $$select public.student_portal_lesson('00000000-0000-0000-0000-0000000000d3') ->> 'state'$$) = 'upcoming',
  'Fuso inválido no perfil: usa America/Sao_Paulo (sem erro)');
select pg_temp.expect(public.bloom_student_lesson_state('Scheduled', '2026-12-05', '21:00', '22:00', false, '2026-12-05 21:30') = 'upcoming'
  and public.bloom_student_lesson_state('Scheduled', '2026-12-05', '21:00', '22:00', false, '2026-12-05 22:01') = 'not_confirmed'
  and public.bloom_student_lesson_state('Scheduled', '2026-12-05', '23:30', '00:30', false, '2026-12-06 00:10') = 'upcoming'
  and public.bloom_student_lesson_state('Scheduled', '2026-12-05', '23:30', '00:30', false, '2026-12-06 00:31') = 'not_confirmed'
  and public.bloom_student_lesson_state('Scheduled', '2026-12-05', '10:00', null, false, '2026-12-05 23:59') = 'upcoming'
  and public.bloom_student_lesson_state('Scheduled', '2026-12-05', '10:00', null, false, '2026-12-06 00:00') = 'not_confirmed'
  and public.bloom_student_lesson_state('Completed', '2026-12-09', '10:00', '11:00', false, '2026-12-05 10:00') = 'held'
  and public.bloom_student_lesson_state('Scheduled', '2026-12-05', '10:00', '11:00', true, '2026-12-05 10:30') = 'held'
  and public.bloom_student_lesson_state('Cancelled', '2026-12-09', '10:00', '11:00', false, '2026-12-05 10:00') = 'cancelled',
  'Situação da aula perto da meia-noite: 21h–22h, aula que atravessa a meia-noite, sem horário de término');
update public.profiles set timezone = null where id = pg_temp.u('c1')::uuid;
update public.calendar_events set date = current_date + 7, start_time = '10:00', end_time = null, location_link = null
 where id = pg_temp.u('d3')::uuid;

\echo '--- Exclusão em cascata'
delete from public.students where id = '00000000-0000-0000-0000-00000000006b';
select pg_temp.expect(not exists (select 1 from public.student_game_attempts where student_id = '00000000-0000-0000-0000-00000000006b')
  and exists (select 1 from public.student_games where game_type = 'memory'),
  'Excluir o aluno remove as tentativas dele em cascata (a guarda do jogo não bloqueia) e mantém o jogo');
