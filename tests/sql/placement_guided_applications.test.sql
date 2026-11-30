-- ============================================================================
-- TESTES LOCAIS — Bloom Placement, Modo Acompanhado (20261130120000)
-- NUNCA executar no Supabase de produção: este roteiro INSERE e EXCLUI dados de teste.
--
-- Banco PostgreSQL local descartável, com:
--   * papéis anon / authenticated / service_role, schema auth e auth.uid() lendo
--     current_setting('request.jwt.claim.sub');
--   * public.profiles e public.students(id, teacher_id, full_name, status);
--   * 20261105040000_roles_plans_manual.sql, 20261121120000, 20261128120000 e 20261130120000 aplicados;
--   * perfis ...0a e ...0b com plano 'pro', ...0c 'free' e ...ad super_admin.
-- Execução: psql -d <banco_local> -f tests/sql/placement_guided_applications.test.sql
-- Cada linha deve começar com OK.
-- ============================================================================
\set QUIET on
\pset tuples_only on
create or replace function pg_temp.expect_fail(p_sql text, p_label text, p_marker text default null) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'FAIL  ' || p_label || ' (executou sem erro)';
exception when others then
  if p_marker is not null and position(p_marker in sqlerrm) = 0 then
    return 'FAIL  ' || p_label || ' (erro inesperado) [' || sqlstate || '] ' || sqlerrm;
  end if;
  return 'OK    ' || p_label || '  [' || sqlstate || '] ' || left(sqlerrm, 70);
end $$;
create or replace function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
create or replace function pg_temp.rec(p_app uuid, p_item uuid, p_outcome text, p_errors jsonb, p_source text default 'suggested') returns jsonb language sql as $$
  select public.placement_record_guided_response(p_app, p_item, p_outcome, p_errors, null, null, p_source) $$;
grant execute on all functions in schema pg_temp to authenticated, anon;
-- Alunos: sa1, sa2 (professora A), sb1 (professora B)
insert into public.students (id, teacher_id, full_name, status) values
  ('5a000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'Aluna A1', 'Active'),
  ('5a000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', 'Aluno A2', 'Active'),
  ('5b000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b', 'Aluno B1', 'Active');

\echo '--- Tipo translation_drill'
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
insert into public.placement_templates (id, title) values ('10000000-0000-0000-0000-0000000000a1', 'Drills A'), ('10000000-0000-0000-0000-0000000000a2', 'Rascunho A');
insert into public.placement_sections (id, template_id, skill, position) values
  ('20000000-0000-0000-0000-0000000000a1', '10000000-0000-0000-0000-0000000000a1', 'grammar', 1),
  ('20000000-0000-0000-0000-0000000000a2', '10000000-0000-0000-0000-0000000000a1', 'speaking', 2),
  ('20000000-0000-0000-0000-0000000000a3', '10000000-0000-0000-0000-0000000000a1', 'reading', 3),
  ('20000000-0000-0000-0000-0000000000a9', '10000000-0000-0000-0000-0000000000a2', 'grammar', 1);
insert into public.placement_items (id, template_id, section_id, skill, position, item_type, level, prompt, answer_key, options, active, metadata) values
  ('d0000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'grammar', 1, 'translation_drill', 'A1', '{"text":"Ela estuda com ele."}', '{"reference":"She studies with him."}', null, true, '{"topic":"Pronouns"}'),
  ('d0000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'grammar', 2, 'translation_drill', 'A2', '{"text":"Ele gosta dela e ela gosta dele."}', '{"reference":"He likes her and she likes him."}', null, true, '{}'),
  ('d0000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'grammar', 3, 'translation_drill', 'B1', '{"text":"Eu teria ido se soubesse."}', '{"reference":"I would have gone if I had known."}', null, true, '{}'),
  ('d0000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'grammar', 4, 'translation_drill', 'B2', '{"text":"Inativa"}', '{"reference":"Inactive"}', null, false, '{}'),
  ('d0000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'grammar', 5, 'single_choice', 'A1', '{"text":"objetiva"}', '{"correct":[0]}', '["a","b"]', true, '{}'),
  ('d0000000-0000-0000-0000-000000000006', '10000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a2', 'speaking', 1, 'translation_drill', 'A2', '{"text":"Onde você mora?"}', '{"reference":"Where do you live?"}', null, true, '{}'),
  ('d0000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a3', 'reading', 1, 'true_false', 'A1', '{"text":"r"}', '{"correct":true}', null, true, '{}'),
  ('d0000000-0000-0000-0000-000000000009', '10000000-0000-0000-0000-0000000000a2', '20000000-0000-0000-0000-0000000000a9', 'grammar', 1, 'translation_drill', 'A1', '{"text":"x"}', '{"reference":"x"}', null, true, '{}');
select pg_temp.expect((select string_agg(scoring_mode, ',' order by position) from public.placement_items where section_id = '20000000-0000-0000-0000-0000000000a1') = 'manual,manual,manual,manual,auto', 'Drill tem correção manual (scoring_mode recalculado); objetivas seguem automáticas');
select pg_temp.expect_fail($q$insert into public.placement_items (template_id, section_id, skill, position, item_type, level, prompt, answer_key) values ('10000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a3', 'reading', 9, 'translation_drill', 'A1', '{"text":"x"}', '{"reference":"x"}')$q$, 'Drill não é aceito em Reading', 'skill_type_check');
select pg_temp.expect_fail($q$insert into public.placement_items (template_id, section_id, skill, position, item_type, level, prompt, answer_key) values ('10000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'grammar', 9, 'translation_drill', 'A1', '{"text":"x"}', '{"accepted":["x"]}')$q$, 'Drill exige tradução de referência', 'drill_rule');
select pg_temp.expect_fail($q$insert into public.placement_items (template_id, section_id, skill, position, item_type, level, prompt, answer_key) values ('10000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'grammar', 9, 'translation_drill', 'A1', '{"passage":"x"}', '{"reference":"x"}')$q$, 'Drill sem campo de frase é recusado', 'drill_rule');
select pg_temp.expect_fail($q$insert into public.placement_items (template_id, section_id, skill, position, item_type, level, prompt, answer_key) values ('10000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'grammar', 9, 'translation_drill', 'A1', '{"text":"x"}', null)$q$, 'Drill sem gabarito é recusado', 'answer_key_rule');
select pg_temp.expect_fail($q$insert into public.placement_items (template_id, section_id, skill, position, item_type, level, prompt, answer_key) values ('10000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'grammar', 9, 'translation_drill', 'A1', '{"text":"  "}', '{"reference":"x"}')$q$, 'Drill exige frase em português', 'drill_rule');
select pg_temp.expect_fail($q$insert into public.placement_items (template_id, section_id, skill, position, item_type, level, prompt, answer_key, is_screening) values ('10000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'grammar', 9, 'translation_drill', 'A1', '{"text":"x"}', '{"reference":"x"}', true)$q$, 'Drill não entra na triagem', 'screening_rule');
select pg_temp.expect_fail($q$insert into public.placement_items (template_id, section_id, skill, position, item_type, level, prompt, answer_key) values ('10000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a3', 'reading', 9, 'open_text', 'A1', '{"text":"x"}', null)$q$, 'Regras antigas continuam: Reading não aceita texto livre', 'skill_type_check');
insert into public.placement_bank_items (id, skill, topic, item_type, level, prompt, answer_key, status) values
  ('ba000000-0000-0000-0000-000000000001', 'vocabulary', 'Food', 'translation_drill', 'A1', '{"text":"Eu gosto de maçãs."}', '{"reference":"I like apples."}', 'published');
select pg_temp.expect((select scoring_mode from public.placement_bank_items where id = 'ba000000-0000-0000-0000-000000000001') = 'manual', 'Banco de Questões aceita drill (Minhas Questões)');
select pg_temp.expect_fail($q$insert into public.placement_bank_items (skill, topic, item_type, level, prompt, answer_key, status) values ('vocabulary', 'x', 'translation_drill', 'A1', '{"text":"x"}', '{"accepted":["x"]}', 'published')$q$, 'Banco: drill sem referência é recusado', 'drill_rule');
update public.placement_templates set status = 'published' where id = '10000000-0000-0000-0000-0000000000a1';

\echo '--- Iniciar e retomar'
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select pg_temp.expect_fail($q$select public.placement_start_guided_application('5a000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-0000000000a1', array['grammar'])$q$, 'Free não inicia aplicação', 'PLACEMENT_ACCESS_DENIED');
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.expect_fail($q$select public.placement_start_guided_application('5b000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-0000000000a1', array['grammar'])$q$, 'Aluno de outro professor é recusado', 'PLACEMENT_STUDENT_NOT_FOUND');
select pg_temp.expect_fail($q$select public.placement_start_guided_application('5a000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-0000000000a2', array['grammar'])$q$, 'Modelo em rascunho não pode ser aplicado', 'PLACEMENT_TEMPLATE_NOT_PUBLISHED');
select pg_temp.expect_fail($q$select public.placement_start_guided_application('5a000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-0000000000a1', array['reading'])$q$, 'Habilidade sem drills é recusada', 'PLACEMENT_NO_DRILL_ITEMS');
select pg_temp.expect_fail($q$select public.placement_start_guided_application('5a000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-0000000000a1', array['writing'])$q$, 'Habilidade fora do modelo é recusada', 'PLACEMENT_SKILLS_INVALID');
select pg_temp.expect_fail($q$select public.placement_start_guided_application('5a000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-0000000000a1', '{}'::text[])$q$, 'Sem habilidades é recusado', 'PLACEMENT_SKILLS_INVALID');
create temp table app as select (public.placement_start_guided_application('5a000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-0000000000a1', array['speaking','grammar','grammar'])) r;
grant select on app to authenticated, anon;
select pg_temp.expect((select r->>'resumed' from app) = 'false', 'Pro A inicia aplicação acompanhada');
select pg_temp.expect((select string_agg(x->>'id', ',' order by o) from public.placement_applications a, jsonb_array_elements(a.snapshot->'items') with ordinality t(x, o) where a.id = (select (r->>'application_id')::uuid from app))
  = 'd0000000-0000-0000-0000-000000000001,d0000000-0000-0000-0000-000000000002,d0000000-0000-0000-0000-000000000003,d0000000-0000-0000-0000-000000000006',
  'Snapshot: só drills ativos das habilidades escolhidas, na ordem do modelo (sem objetiva nem inativa)');
select pg_temp.expect((select mode = 'guided' and status = 'in_progress' and completed_at is null and template_version = 1 and template_title = 'Drills A'
  and skills @> array['grammar','speaking'] and cardinality(skills) = 2 and snapshot->'items'->0->'answer_key'->>'reference' = 'She studies with him.'
  from public.placement_applications where id = (select (r->>'application_id')::uuid from app)), 'Registra professor, aluno, modelo, versão, modo, habilidades (sem repetição), status e referência');
select pg_temp.expect((select public.placement_start_guided_application('5a000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-0000000000a1', array['grammar']) = jsonb_build_object('application_id', (r->>'application_id')::uuid, 'resumed', true) from app), 'Iniciar de novo retoma a mesma aplicação (sem duplicar)');
select pg_temp.expect_fail($q$insert into public.placement_applications (student_id, template_id, template_version, template_title, snapshot, skills) values ('5a000000-0000-0000-0000-000000000001', gen_random_uuid(), 1, 'x', '{"items":[]}', array['grammar'])$q$, 'Inserção direta é recusada (só pela função)', 'permission denied');
select pg_temp.expect_fail($q$update public.placement_applications set status = 'completed'$q$, 'Atualização direta é recusada', 'permission denied');

\echo '--- Registrar respostas'
select pg_temp.expect((select pg_temp.rec((r->>'application_id')::uuid, 'd0000000-0000-0000-0000-000000000001', 'with_errors', '[{"start":17,"end":20,"expected":"him","produced":"her"}]') ->> 'sequence' from app) = '1', 'Exemplo: “She studies with him.” → aluno disse “her” no lugar de “him”');
select pg_temp.expect((select string_agg(e.expected_text || '@' || e.start_offset || '-' || e.end_offset || '→' || e.produced_text, ',') from public.placement_response_errors e
   join public.placement_application_responses r on r.id = e.response_id where r.item_id = 'd0000000-0000-0000-0000-000000000001') = 'him@17-20→her'
  and (select outcome = 'with_errors' and prompt_text = 'Ela estuda com ele.' and reference_text = 'She studies with him.' and selection_source = 'suggested' and skill = 'grammar' and level = 'A1'
       from public.placement_application_responses where item_id = 'd0000000-0000-0000-0000-000000000001'),
  'Salva trecho esperado, produzido, posição exata, questão e aplicação');
select pg_temp.expect((select pg_temp.rec((r->>'application_id')::uuid, 'd0000000-0000-0000-0000-000000000002', 'with_errors',
  '[{"start":27,"end":30,"expected":"him","produced":"he"},{"start":21,"end":26,"expected":"likes","produced":"like"},{"start":13,"end":20,"expected":"and she"}]', 'manual') ->> 'sequence' from app) = '2',
  'Vários erros na mesma frase (inclusive trecho de duas palavras e sem texto produzido)');
select pg_temp.expect((select string_agg(e.ordinal || ':' || e.expected_text || '@' || e.start_offset || coalesce('→' || e.produced_text, ''), ',' order by e.ordinal) from public.placement_response_errors e
   join public.placement_application_responses r on r.id = e.response_id where r.item_id = 'd0000000-0000-0000-0000-000000000002') = '1:and she@13,2:likes@21→like,3:him@27→he',
  'Palavra repetida: o 2º “likes” (posição 21) é distinguido do 1º (posição 3); trechos ordenados pela posição');
select pg_temp.expect_fail($q$select pg_temp.rec((select (r->>'application_id')::uuid from app), 'd0000000-0000-0000-0000-000000000002', 'correct', '[]')$q$, 'Mesma questão duas vezes é recusada', 'PLACEMENT_RESPONSE_DUPLICATE');
create temp table cnt as select (select count(*) from public.placement_application_responses) r, (select count(*) from public.placement_response_errors) e;
grant select on cnt to authenticated;
select pg_temp.expect_fail($q$select pg_temp.rec((select (r->>'application_id')::uuid from app), 'd0000000-0000-0000-0000-000000000003', 'with_errors', '[]')$q$, '“Com erros” exige ao menos um trecho', 'PLACEMENT_RESPONSE_INVALID');
select pg_temp.expect_fail($q$select pg_temp.rec((select (r->>'application_id')::uuid from app), 'd0000000-0000-0000-0000-000000000003', 'correct', '[{"start":0,"end":1}]')$q$, '“Correta” não aceita trechos', 'PLACEMENT_RESPONSE_INVALID');
select pg_temp.expect_fail($q$select pg_temp.rec((select (r->>'application_id')::uuid from app), 'd0000000-0000-0000-0000-000000000003', 'with_errors', '[{"start":0,"end":1},{"start":30,"end":99}]')$q$, 'Trecho fora da referência é recusado (sem gravar nada)', 'PLACEMENT_ERROR_SPAN_INVALID');
select pg_temp.expect_fail($q$select pg_temp.rec((select (r->>'application_id')::uuid from app), 'd0000000-0000-0000-0000-000000000003', 'with_errors', '[{"start":2,"end":7},{"start":5,"end":12}]')$q$, 'Trechos sobrepostos são recusados', 'PLACEMENT_ERROR_SPAN_INVALID');
select pg_temp.expect_fail($q$select pg_temp.rec((select (r->>'application_id')::uuid from app), 'd0000000-0000-0000-0000-000000000003', 'with_errors', '[{"start":2,"end":7,"expected":"have"}]')$q$, 'Texto esperado diferente da posição é recusado', 'PLACEMENT_ERROR_SPAN_INVALID');
select pg_temp.expect_fail($q$select pg_temp.rec((select (r->>'application_id')::uuid from app), 'd0000000-0000-0000-0000-000000000003', 'with_errors', '[{"start":1,"end":2}]')$q$, 'Trecho só com espaço é recusado', 'PLACEMENT_ERROR_SPAN_INVALID');
select pg_temp.expect_fail($q$select pg_temp.rec((select (r->>'application_id')::uuid from app), 'd0000000-0000-0000-0000-000000000003', 'with_errors', '[{"start":"x","end":2}]')$q$, 'Posição não numérica é recusada', 'PLACEMENT_ERROR_SPAN_INVALID');
select pg_temp.expect_fail($q$select pg_temp.rec((select (r->>'application_id')::uuid from app), 'd0000000-0000-0000-0000-000000000005', 'correct', '[]')$q$, 'Questão fora da aplicação é recusada', 'PLACEMENT_ITEM_NOT_IN_APPLICATION');
select pg_temp.expect_fail($q$select pg_temp.rec((select (r->>'application_id')::uuid from app), 'd0000000-0000-0000-0000-000000000003', 'correct', '[]', 'ia')$q$, 'Origem inválida é recusada', 'PLACEMENT_RESPONSE_INVALID');
select pg_temp.expect((select count(*) from public.placement_application_responses) = (select r from cnt) and (select count(*) from public.placement_response_errors) = (select e from cnt), 'Atomicidade: tentativas recusadas não gravam resposta nem trecho');
select pg_temp.expect((select public.placement_record_guided_response((r->>'application_id')::uuid, 'd0000000-0000-0000-0000-000000000006', 'no_answer', '[]', '  ', 'Travou na pergunta.', 'manual') ->> 'sequence' from app) = '3', '“Não soube responder” com observação opcional');
select pg_temp.expect((select string_agg(sequence || ':' || outcome || ':' || selection_source, ',' order by sequence) from public.placement_application_responses) = '1:with_errors:suggested,2:with_errors:manual,3:no_answer:manual'
  and (select spoken_text is null and teacher_note = 'Travou na pergunta.' from public.placement_application_responses where sequence = 3), 'Ordem real de aplicação e origem preservadas; texto vazio vira nulo');
select pg_temp.expect_fail($q$update public.placement_application_responses set outcome = 'correct'$q$, 'Professora não sobrescreve resposta', 'permission denied');
select pg_temp.expect_fail($q$delete from public.placement_response_errors$q$, 'Professora não apaga trechos', 'permission denied');

\echo '--- Isolamento: professora B'
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select pg_temp.expect((select count(*) from public.placement_applications) + (select count(*) from public.placement_application_responses) + (select count(*) from public.placement_response_errors) = 0, 'B não vê aplicações, respostas nem erros da A');
select pg_temp.expect_fail($q$select pg_temp.rec((select (r->>'application_id')::uuid from app), 'd0000000-0000-0000-0000-000000000003', 'correct', '[]')$q$, 'B não registra resposta na aplicação da A', 'PLACEMENT_APPLICATION_NOT_FOUND');
select pg_temp.expect_fail($q$select public.placement_finish_guided_application((select (r->>'application_id')::uuid from app), 'completed')$q$, 'B não conclui a aplicação da A', 'PLACEMENT_APPLICATION_NOT_FOUND');
select pg_temp.expect_fail($q$select public.placement_start_guided_application('5b000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-0000000000a1', array['grammar'])$q$, 'B não aplica o modelo particular da A', 'PLACEMENT_TEMPLATE_NOT_FOUND');
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select pg_temp.expect((select count(*) from public.placement_applications) = 0, 'Free não lê aplicações');
reset role; set role anon; reset request.jwt.claim.sub;
select pg_temp.expect_fail($q$select snapshot from public.placement_applications$q$, 'anon não lê aplicações nem gabaritos', 'permission denied');
select pg_temp.expect_fail($q$select reference_text from public.placement_application_responses$q$, 'anon não lê respostas', 'permission denied');
select pg_temp.expect_fail($q$select public.placement_start_guided_application(gen_random_uuid(), gen_random_uuid(), array['grammar'])$q$, 'anon não executa as funções', 'permission denied');
reset role;

\echo '--- Histórico preservado e conclusão'
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
update public.placement_templates set status = 'archived' where id = '10000000-0000-0000-0000-0000000000a1';
delete from public.placement_templates where id = '10000000-0000-0000-0000-0000000000a1';
select pg_temp.expect((select count(*) from public.placement_templates where id = '10000000-0000-0000-0000-0000000000a1') = 0
  and (select jsonb_array_length(snapshot->'items') from public.placement_applications where id = (select (r->>'application_id')::uuid from app)) = 4
  and (select count(*) from public.placement_response_errors) = 4, 'Modelo arquivado e excluído: aplicação, snapshot e erros permanecem');
select pg_temp.expect((select pg_temp.rec((r->>'application_id')::uuid, 'd0000000-0000-0000-0000-000000000003', 'correct', '[]') ->> 'sequence' from app) = '4', 'A aplicação em andamento continua usando o snapshot');
select public.placement_finish_guided_application((select (r->>'application_id')::uuid from app), 'completed');
select pg_temp.expect((select status = 'completed' and completed_at is not null from public.placement_applications where id = (select (r->>'application_id')::uuid from app)), 'Concluir registra status e data de conclusão');
select pg_temp.expect_fail($q$select pg_temp.rec((select (r->>'application_id')::uuid from app), 'd0000000-0000-0000-0000-000000000006', 'correct', '[]')$q$, 'Concluída: não aceita novas respostas', 'PLACEMENT_APPLICATION_CLOSED');
select pg_temp.expect_fail($q$select public.placement_finish_guided_application((select (r->>'application_id')::uuid from app), 'cancelled')$q$, 'Concluída: não pode ser cancelada nem reaberta', 'PLACEMENT_APPLICATION_CLOSED');
reset role;
select pg_temp.expect_fail($q$update public.placement_applications set status = 'in_progress', completed_at = null where id = (select (r->>'application_id')::uuid from app)$q$, 'Mesmo com privilégio total: concluída é somente leitura (trigger)', 'PLACEMENT_APPLICATION_CLOSED');
select pg_temp.expect_fail($q$update public.placement_application_responses set outcome = 'correct' where sequence = 1$q$, 'Mesmo com privilégio total: resposta não é sobrescrita (trigger)', 'PLACEMENT_RESPONSE_IMMUTABLE');
select pg_temp.expect_fail($q$insert into public.placement_application_responses (application_id, teacher_id, sequence, item_id, skill, level, prompt_text, reference_text, outcome, selection_source) select (r->>'application_id')::uuid, '00000000-0000-0000-0000-00000000000a', 9, gen_random_uuid(), 'grammar', 'A1', 'x', 'x', 'correct', 'manual' from app$q$, 'Mesmo com privilégio total: sem respostas em aplicação concluída (trigger)', 'PLACEMENT_APPLICATION_CLOSED');

\echo '--- Nova aplicação após concluir; cancelar; exclusão do aluno'
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000ad';
insert into public.placement_templates (id, teacher_id, title) values ('10000000-0000-0000-0000-0000000000f1', null, 'Padrão Bloom');
insert into public.placement_sections (id, template_id, skill, position) values ('20000000-0000-0000-0000-0000000000f1', '10000000-0000-0000-0000-0000000000f1', 'grammar', 1);
insert into public.placement_items (template_id, section_id, skill, position, item_type, level, prompt, answer_key) values ('10000000-0000-0000-0000-0000000000f1', '20000000-0000-0000-0000-0000000000f1', 'grammar', 1, 'translation_drill', 'A1', '{"text":"Bom dia."}', '{"reference":"Good morning."}');
update public.placement_templates set status = 'published' where id = '10000000-0000-0000-0000-0000000000f1';
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
create temp table app2 as select public.placement_start_guided_application('5a000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-0000000000f1', array['grammar']) r;
grant select on app2 to authenticated;
select pg_temp.expect((select r->>'resumed' from app2) = 'false', 'Pro A aplica um modelo padrão publicado da Bloom');
select public.placement_finish_guided_application((select (r->>'application_id')::uuid from app2), 'cancelled');
select pg_temp.expect((select status from public.placement_applications where id = (select (r->>'application_id')::uuid from app2)) = 'cancelled'
  and (select public.placement_start_guided_application('5a000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-0000000000f1', array['grammar'])->>'resumed') = 'false',
  'Cancelar encerra; iniciar de novo cria uma aplicação nova');
reset role;
delete from public.students where id = '5a000000-0000-0000-0000-000000000002';
select pg_temp.expect((select count(*) from public.placement_applications where student_id = '5a000000-0000-0000-0000-000000000002') = 0, 'Excluir o aluno remove as aplicações dele, como os demais dados do aluno (sem bloquear o módulo de alunos)');
