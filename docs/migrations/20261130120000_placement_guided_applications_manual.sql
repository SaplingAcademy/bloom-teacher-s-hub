-- ============================================================================
-- Bloom Placement — Modo Acompanhado (aplicação com o professor) — MANUAL
-- ----------------------------------------------------------------------------
-- Executar no SQL Editor do Supabase, inteiro e de uma vez. Pré-requisitos já aplicados:
--   * 20261121120000_placement_templates_manual.sql (modelos, seções, questões);
--   * 20261128120000_placement_question_bank_manual.sql (banco de questões);
--   * public.students (teacher_id = professor dono do aluno).
--
-- O QUE FAZ
--   1) Novo tipo de questão 'translation_drill' (drill de tradução oral PT → EN, avaliado pelo
--      professor) em placement_items e placement_bank_items, permitido em Grammar, Vocabulary e
--      Speaking. Formato:
--        prompt     = {"text": "<frase em português>"}
--        answer_key = {"reference": "<tradução de referência em inglês>"}  (gabarito protegido)
--      Para isso as validações (CHECK) de tipo, tipo × habilidade e triagem são recriadas com os
--      MESMOS nomes, só acrescentando o novo tipo, e a coluna derivada scoring_mode é recalculada
--      (drill = 'manual'). Nenhum dado existente muda: as regras antigas continuam valendo para
--      todos os tipos que já existiam.
--   2) public.placement_applications — uma aplicação de nivelamento: professor, aluno do próprio
--      professor, modelo + SNAPSHOT imutável (modelo, versão, seções e questões aplicáveis no
--      início), modo ('guided' agora; 'independent' reservado para o link futuro, sem sistema
--      duplicado), habilidades, status (in_progress / completed / cancelled), início e conclusão.
--   3) public.placement_application_responses — uma resposta registrada por questão, em ordem
--      real de aplicação (sequence): resultado (correct / with_errors / no_answer), o que o aluno
--      disse (opcional), observação (opcional), origem (suggested / manual), cópia da frase e da
--      referência.
--   4) public.placement_response_errors — os trechos errados de uma resposta (vários por frase):
--      posição exata na referência (start_offset/end_offset em caracteres Unicode, fim exclusivo),
--      o trecho esperado conferido no servidor e o que o aluno produziu (opcional). Palavras
--      repetidas são distinguidas pela posição, não pela palavra.
--   5) Funções (SECURITY DEFINER, validações no servidor) — as ÚNICAS formas de escrita:
--        placement_start_guided_application(student, template, skills) → inicia ou retoma;
--        placement_record_guided_response(...) → registra uma resposta e seus erros, atômico;
--        placement_finish_guided_application(application, status) → conclui ou cancela.
--
-- SEGURANÇA
--   * Pro ou super_admin (placement_access_allowed, mecanismo existente) e somente o professor
--     responsável: RLS de leitura por teacher_id; nenhuma política de escrita e nenhum privilégio
--     de INSERT/UPDATE/DELETE para authenticated (só as funções escrevem).
--   * O aluno precisa pertencer ao professor; o modelo precisa estar visível e PUBLICADO.
--   * Respostas e erros nunca são sobrescritos (UPDATE bloqueado por trigger, inclusive para
--     service_role); aplicação concluída/cancelada é somente leitura.
--   * anon: nenhum privilégio, nenhuma política, nenhum EXECUTE. Gabaritos só no snapshot,
--     legível apenas pelo professor responsável.
--
-- NÃO ALTERA dados existentes nem políticas/funções/permissões de outros módulos. Em
-- placement_items/placement_bank_items só troca CHECKs (mesmos nomes, superconjunto) e recalcula
-- scoring_mode; nenhuma política, trigger ou função existente muda.
-- ============================================================================
begin;

do $$
begin
  if to_regclass('public.placement_items') is null or to_regclass('public.placement_bank_items') is null then
    raise exception 'PRECHECK: aplique 20261121120000 e 20261128120000 (Placement e Banco de Questões) antes.';
  end if;
  if to_regclass('public.students') is null
     or (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'students'
           and column_name in ('id', 'teacher_id', 'full_name')) <> 3 then
    raise exception 'PRECHECK: public.students(id, teacher_id, full_name) não existe.';
  end if;
  if to_regprocedure('public.placement_access_allowed()') is null
     or to_regprocedure('public.placement_template_readable(uuid)') is null then
    raise exception 'PRECHECK: funções placement_access_allowed / placement_template_readable ausentes.';
  end if;
  if to_regclass('public.placement_applications') is not null
     or to_regclass('public.placement_application_responses') is not null
     or to_regclass('public.placement_response_errors') is not null then
    raise exception 'PRECHECK: tabelas de aplicação do Placement já existem — revise antes de reaplicar.';
  end if;
  if exists (select 1 from pg_constraint where conname = 'placement_items_drill_rule') then
    raise exception 'PRECHECK: o tipo translation_drill já foi instalado — revise antes de reaplicar.';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 1) Tipo translation_drill (questões dos modelos e do banco)
-- ----------------------------------------------------------------------------

alter table public.placement_items
  drop constraint placement_items_type_check,
  drop constraint placement_items_skill_type_check,
  drop constraint placement_items_screening_rule;
alter table public.placement_items
  add constraint placement_items_type_check
    check (item_type in ('single_choice', 'multiple_choice', 'true_false', 'gap_fill',
                         'matching', 'ordering', 'open_text', 'oral_response', 'translation_drill')),
  add constraint placement_items_skill_type_check check (
    (skill = 'speaking' and item_type in ('oral_response', 'translation_drill'))
    or (skill = 'writing' and item_type = 'open_text')
    or (skill in ('grammar', 'vocabulary')
        and item_type in ('single_choice', 'multiple_choice', 'true_false', 'gap_fill', 'matching', 'ordering', 'translation_drill'))
    or (skill in ('reading', 'listening')
        and item_type in ('single_choice', 'multiple_choice', 'true_false', 'gap_fill', 'matching', 'ordering'))
  ),
  -- Triagem inicial só com questões de correção automática (drill é avaliado pelo professor).
  add constraint placement_items_screening_rule
    check (not is_screening or item_type not in ('open_text', 'oral_response', 'translation_drill')),
  -- Drill: frase em português no enunciado e referência em inglês no gabarito, sem alternativas.
  add constraint placement_items_drill_rule check (
    -- coalesce: campo ausente daria NULL, e um CHECK com NULL seria aceito.
    item_type <> 'translation_drill' or coalesce(
      jsonb_typeof(prompt -> 'text') = 'string' and char_length(btrim(prompt ->> 'text')) between 1 and 1000
      and jsonb_typeof(answer_key -> 'reference') = 'string' and char_length(btrim(answer_key ->> 'reference')) between 1 and 1000
      and options is null, false)
  );
-- Coluna derivada recalculada (sem perda de dados: é calculada a partir de item_type).
alter table public.placement_items
  drop column scoring_mode,
  add column scoring_mode text generated always as (
    case when item_type in ('open_text', 'oral_response', 'translation_drill') then 'manual' else 'auto' end
  ) stored;

alter table public.placement_bank_items
  drop constraint placement_bank_items_type_check,
  drop constraint placement_bank_items_skill_type_check,
  drop constraint placement_bank_items_screening_rule;
alter table public.placement_bank_items
  add constraint placement_bank_items_type_check
    check (item_type in ('single_choice', 'multiple_choice', 'true_false', 'gap_fill',
                         'matching', 'ordering', 'open_text', 'oral_response', 'translation_drill')),
  add constraint placement_bank_items_skill_type_check check (
    (skill = 'speaking' and item_type in ('oral_response', 'translation_drill'))
    or (skill = 'writing' and item_type = 'open_text')
    or (skill in ('grammar', 'vocabulary')
        and item_type in ('single_choice', 'multiple_choice', 'true_false', 'gap_fill', 'matching', 'ordering', 'translation_drill'))
    or (skill in ('reading', 'listening')
        and item_type in ('single_choice', 'multiple_choice', 'true_false', 'gap_fill', 'matching', 'ordering'))
  ),
  add constraint placement_bank_items_screening_rule
    check (not is_screening or item_type not in ('open_text', 'oral_response', 'translation_drill')),
  add constraint placement_bank_items_drill_rule check (
    -- coalesce: campo ausente daria NULL, e um CHECK com NULL seria aceito.
    item_type <> 'translation_drill' or coalesce(
      jsonb_typeof(prompt -> 'text') = 'string' and char_length(btrim(prompt ->> 'text')) between 1 and 1000
      and jsonb_typeof(answer_key -> 'reference') = 'string' and char_length(btrim(answer_key ->> 'reference')) between 1 and 1000
      and options is null, false)
  );
alter table public.placement_bank_items
  drop column scoring_mode,
  add column scoring_mode text generated always as (
    case when item_type in ('open_text', 'oral_response', 'translation_drill') then 'manual' else 'auto' end
  ) stored;

-- ----------------------------------------------------------------------------
-- 2) Aplicações
-- ----------------------------------------------------------------------------

create table public.placement_applications (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  -- Aluno do professor (verificado pela função de início). Sai junto com o aluno, como os demais dados dele.
  student_id uuid not null references public.students(id) on delete cascade,
  -- Sem FK de propósito: o histórico vive no snapshot e sobrevive à exclusão de um modelo arquivado.
  template_id uuid not null,
  template_version integer not null,
  template_title text not null,
  -- Cópia imutável do que foi aplicado: {"template": {...}, "sections": [...], "items": [...]}.
  snapshot jsonb not null,
  mode text not null default 'guided',
  skills text[] not null,
  status text not null default 'in_progress',
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint placement_applications_mode_check check (mode in ('guided', 'independent')),
  constraint placement_applications_status_check check (status in ('in_progress', 'completed', 'cancelled')),
  constraint placement_applications_skills_check check (
    cardinality(skills) between 1 and 6
    and skills <@ array['grammar', 'vocabulary', 'reading', 'listening', 'speaking', 'writing']::text[]
  ),
  constraint placement_applications_completed_check check ((status = 'in_progress') = (completed_at is null)),
  constraint placement_applications_snapshot_object check (
    jsonb_typeof(snapshot) = 'object' and jsonb_typeof(snapshot -> 'items') = 'array' and pg_column_size(snapshot) <= 2097152
  ),
  constraint placement_applications_title_len check (char_length(template_title) between 1 and 160)
);

comment on table public.placement_applications is
  'Bloom Placement: aplicações de nivelamento (modo acompanhado agora; independente reservado). Snapshot imutável do modelo; escrita só pelas funções placement_*_guided_*. Exclusivo do plano Pro.';

-- Uma aplicação em andamento por aluno e modelo (iniciar = retomar a existente).
create unique index placement_applications_one_open_key
  on public.placement_applications (teacher_id, student_id, template_id) where status = 'in_progress';
create index placement_applications_teacher_idx on public.placement_applications (teacher_id, status, started_at desc);
create index placement_applications_student_idx on public.placement_applications (student_id);

create table public.placement_application_responses (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.placement_applications(id) on delete cascade,
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  -- Ordem real de aplicação (1, 2, 3...).
  sequence integer not null,
  -- Questão apresentada (id dentro do snapshot) e cópias do que foi exibido.
  item_id uuid not null,
  skill text not null,
  level text not null,
  prompt_text text not null,
  reference_text text not null,
  outcome text not null,
  spoken_text text,
  teacher_note text,
  selection_source text not null,
  recorded_at timestamptz not null default now(),
  constraint placement_application_responses_outcome_check check (outcome in ('correct', 'with_errors', 'no_answer')),
  constraint placement_application_responses_source_check check (selection_source in ('suggested', 'manual')),
  constraint placement_application_responses_sequence_check check (sequence >= 1),
  constraint placement_application_responses_skill_check
    check (skill in ('grammar', 'vocabulary', 'reading', 'listening', 'speaking', 'writing')),
  constraint placement_application_responses_level_check check (level in ('A1', 'A2', 'B1', 'B2', 'C1', 'C2')),
  constraint placement_application_responses_spoken_len check (spoken_text is null or char_length(spoken_text) <= 2000),
  constraint placement_application_responses_note_len check (teacher_note is null or char_length(teacher_note) <= 2000),
  -- Nunca a mesma questão duas vezes; nunca duas respostas na mesma posição da sequência.
  constraint placement_application_responses_item_key unique (application_id, item_id),
  constraint placement_application_responses_sequence_key unique (application_id, sequence)
);

comment on table public.placement_application_responses is
  'Bloom Placement: respostas registradas pelo professor no modo acompanhado, em ordem de aplicação. Nunca sobrescritas.';

create index placement_application_responses_teacher_idx on public.placement_application_responses (teacher_id);

create table public.placement_response_errors (
  id uuid primary key default gen_random_uuid(),
  response_id uuid not null references public.placement_application_responses(id) on delete cascade,
  application_id uuid not null references public.placement_applications(id) on delete cascade,
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  -- Ordem do trecho na frase (1, 2...).
  ordinal smallint not null,
  -- Posição na referência em caracteres Unicode, fim exclusivo (texto = substring(ref, start+1, end-start)).
  start_offset integer not null,
  end_offset integer not null,
  expected_text text not null,
  produced_text text,
  created_at timestamptz not null default now(),
  constraint placement_response_errors_offsets_check check (start_offset >= 0 and end_offset > start_offset and end_offset <= 1000),
  constraint placement_response_errors_expected_len check (char_length(expected_text) = end_offset - start_offset),
  constraint placement_response_errors_produced_len check (produced_text is null or char_length(produced_text) <= 200),
  constraint placement_response_errors_ordinal_key unique (response_id, ordinal),
  constraint placement_response_errors_start_key unique (response_id, start_offset)
);

comment on table public.placement_response_errors is
  'Bloom Placement: trechos errados de uma resposta acompanhada, com posição exata na referência e o que o aluno produziu.';

create index placement_response_errors_application_idx on public.placement_response_errors (application_id);

-- ----------------------------------------------------------------------------
-- Integridade (vale para todos, inclusive service_role)
-- ----------------------------------------------------------------------------

-- Aplicação: dono, aluno, modelo e snapshot imutáveis; status só sai de in_progress, uma vez.
create or replace function public.placement_application_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.teacher_id is distinct from old.teacher_id or new.student_id is distinct from old.student_id
     or new.template_id is distinct from old.template_id or new.template_version is distinct from old.template_version
     or new.template_title is distinct from old.template_title or new.snapshot is distinct from old.snapshot
     or new.mode is distinct from old.mode or new.skills is distinct from old.skills
     or new.started_at is distinct from old.started_at or new.created_at is distinct from old.created_at then
    raise exception 'PLACEMENT_APPLICATION_IMMUTABLE: dados da aplicação não podem ser alterados.' using errcode = '42501';
  end if;
  if old.status <> 'in_progress' then
    raise exception 'PLACEMENT_APPLICATION_CLOSED: aplicação concluída ou cancelada é somente leitura.' using errcode = 'P0001';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.placement_application_guard() from public, anon, authenticated;
create trigger placement_applications_guard before update on public.placement_applications
  for each row execute function public.placement_application_guard();

-- Respostas e erros: nunca alterados; novos só em aplicação em andamento.
create or replace function public.placement_response_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status text;
begin
  if tg_op = 'UPDATE' then
    raise exception 'PLACEMENT_RESPONSE_IMMUTABLE: respostas registradas não podem ser alteradas.' using errcode = '42501';
  end if;
  select a.status into v_status from public.placement_applications a where a.id = new.application_id;
  if v_status is distinct from 'in_progress' then
    raise exception 'PLACEMENT_APPLICATION_CLOSED: aplicação concluída ou cancelada é somente leitura.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.placement_response_guard() from public, anon, authenticated;
create trigger placement_application_responses_guard before insert or update on public.placement_application_responses
  for each row execute function public.placement_response_guard();
create trigger placement_response_errors_guard before insert or update on public.placement_response_errors
  for each row execute function public.placement_response_guard();

-- ----------------------------------------------------------------------------
-- RLS e privilégios: leitura só do professor responsável (Pro); escrita só pelas funções
-- ----------------------------------------------------------------------------

alter table public.placement_applications enable row level security;
alter table public.placement_application_responses enable row level security;
alter table public.placement_response_errors enable row level security;

revoke all on public.placement_applications from public, anon, authenticated;
revoke all on public.placement_application_responses from public, anon, authenticated;
revoke all on public.placement_response_errors from public, anon, authenticated;
grant select on public.placement_applications to authenticated;
grant select on public.placement_application_responses to authenticated;
grant select on public.placement_response_errors to authenticated;
grant all on public.placement_applications to service_role;
grant all on public.placement_application_responses to service_role;
grant all on public.placement_response_errors to service_role;

create policy placement_applications_select on public.placement_applications
  for select to authenticated
  using (teacher_id = (select auth.uid()) and public.placement_access_allowed());
create policy placement_application_responses_select on public.placement_application_responses
  for select to authenticated
  using (teacher_id = (select auth.uid()) and public.placement_access_allowed());
create policy placement_response_errors_select on public.placement_response_errors
  for select to authenticated
  using (teacher_id = (select auth.uid()) and public.placement_access_allowed());

-- ----------------------------------------------------------------------------
-- 5) Funções
-- ----------------------------------------------------------------------------

-- Inicia (ou retoma) uma aplicação acompanhada. Modelo visível e publicado; aluno do professor;
-- habilidades entre as seções habilitadas do modelo. O snapshot guarda os drills ativos dessas
-- habilidades, na ordem do modelo. Retorno: {"application_id": uuid, "resumed": bool}.
create or replace function public.placement_start_guided_application(p_student_id uuid, p_template_id uuid, p_skills text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_template public.placement_templates%rowtype;
  v_skills text[];
  v_existing uuid;
  v_snapshot jsonb;
  v_id uuid;
begin
  if v_uid is null or not public.placement_access_allowed() then
    raise exception 'PLACEMENT_ACCESS_DENIED: Bloom Placement é exclusivo do plano Pro.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.students s where s.id = p_student_id and s.teacher_id = v_uid) then
    raise exception 'PLACEMENT_STUDENT_NOT_FOUND: aluno inexistente ou de outro professor.' using errcode = '42501';
  end if;
  if p_template_id is null or not public.placement_template_readable(p_template_id) then
    raise exception 'PLACEMENT_TEMPLATE_NOT_FOUND: modelo inexistente ou sem acesso.' using errcode = '42501';
  end if;
  select * into v_template from public.placement_templates t where t.id = p_template_id;
  if v_template.status <> 'published' then
    raise exception 'PLACEMENT_TEMPLATE_NOT_PUBLISHED: só modelos publicados podem ser aplicados.' using errcode = 'P0001';
  end if;

  -- Retomar: já existe aplicação em andamento deste aluno com este modelo.
  select a.id into v_existing from public.placement_applications a
   where a.teacher_id = v_uid and a.student_id = p_student_id and a.template_id = p_template_id and a.status = 'in_progress';
  if v_existing is not null then
    return jsonb_build_object('application_id', v_existing, 'resumed', true);
  end if;

  select array_agg(distinct x) into v_skills from unnest(coalesce(p_skills, '{}'::text[])) x where x is not null;
  if v_skills is null or cardinality(v_skills) = 0 then
    raise exception 'PLACEMENT_SKILLS_INVALID: escolha pelo menos uma habilidade.' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_skills) x
              where not exists (select 1 from public.placement_sections s
                                 where s.template_id = p_template_id and s.skill = x and s.enabled)) then
    raise exception 'PLACEMENT_SKILLS_INVALID: habilidade fora das seções habilitadas do modelo.' using errcode = '22023';
  end if;

  select jsonb_build_object(
           'template', jsonb_build_object('id', v_template.id, 'title', v_template.title, 'version', v_template.version,
                                          'teacher_id', v_template.teacher_id, 'settings', v_template.settings),
           'sections', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'skill', s.skill, 'position', s.position,
                                                                     'title', s.title, 'instructions', s.instructions) order by s.position)
                                   from public.placement_sections s
                                  where s.template_id = p_template_id and s.skill = any(v_skills)), '[]'::jsonb),
           'items', coalesce((select jsonb_agg(jsonb_build_object(
                                       'id', i.id, 'skill', i.skill, 'level', i.level, 'level_rank', i.level_rank,
                                       'item_type', i.item_type, 'section_position', s.position, 'position', i.position,
                                       'prompt', i.prompt, 'answer_key', i.answer_key, 'points', i.points,
                                       'metadata', i.metadata, 'source_bank_item_id', i.source_bank_item_id)
                                     order by s.position, i.position)
                                from public.placement_items i
                                join public.placement_sections s on s.id = i.section_id
                               where i.template_id = p_template_id and i.skill = any(v_skills) and s.enabled
                                 and i.active and i.item_type = 'translation_drill'), '[]'::jsonb))
    into v_snapshot;
  if jsonb_array_length(v_snapshot -> 'items') = 0 then
    raise exception 'PLACEMENT_NO_DRILL_ITEMS: as habilidades escolhidas não têm drills de tradução ativos.' using errcode = 'P0001';
  end if;

  insert into public.placement_applications (teacher_id, student_id, template_id, template_version, template_title, snapshot, mode, skills)
  values (v_uid, p_student_id, p_template_id, v_template.version, v_template.title, v_snapshot, 'guided', v_skills)
  on conflict (teacher_id, student_id, template_id) where status = 'in_progress' do nothing
  returning id into v_id;
  if v_id is null then
    -- Corrida com outro início simultâneo: retoma o que acabou de ser criado.
    select a.id into v_id from public.placement_applications a
     where a.teacher_id = v_uid and a.student_id = p_student_id and a.template_id = p_template_id and a.status = 'in_progress';
    return jsonb_build_object('application_id', v_id, 'resumed', true);
  end if;
  return jsonb_build_object('application_id', v_id, 'resumed', false);
end;
$$;

-- Registra UMA resposta acompanhada e seus trechos errados, atomicamente.
--   p_outcome: correct | with_errors | no_answer
--   p_errors: [{"start": int, "end": int, "expected": "texto opcional p/ conferência", "produced": "opcional"}]
--             obrigatório (≥ 1) em with_errors; vazio nos demais. Trechos sem sobreposição.
--   p_selection_source: suggested | manual
-- Retorno: {"response_id": uuid, "sequence": int}.
create or replace function public.placement_record_guided_response(
  p_application_id uuid, p_item_id uuid, p_outcome text, p_errors jsonb,
  p_spoken_text text, p_teacher_note text, p_selection_source text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_app public.placement_applications%rowtype;
  v_item jsonb;
  v_reference text;
  v_errors jsonb := coalesce(p_errors, '[]'::jsonb);
  v_count integer;
  v_seq integer;
  v_response uuid;
  v_err jsonb;
  v_start integer;
  v_end integer;
  v_prev_end integer := -1;
  v_ordinal integer := 0;
  v_expected text;
  v_produced text;
begin
  if v_uid is null or not public.placement_access_allowed() then
    raise exception 'PLACEMENT_ACCESS_DENIED: Bloom Placement é exclusivo do plano Pro.' using errcode = '42501';
  end if;
  -- FOR UPDATE: serializa registros simultâneos da mesma aplicação (sequência sem buracos nem colisão).
  select * into v_app from public.placement_applications a where a.id = p_application_id and a.teacher_id = v_uid for update;
  if not found then
    raise exception 'PLACEMENT_APPLICATION_NOT_FOUND: aplicação inexistente ou de outro professor.' using errcode = '42501';
  end if;
  if v_app.status <> 'in_progress' then
    raise exception 'PLACEMENT_APPLICATION_CLOSED: aplicação concluída ou cancelada é somente leitura.' using errcode = 'P0001';
  end if;
  if v_app.mode <> 'guided' then
    raise exception 'PLACEMENT_RESPONSE_INVALID: esta aplicação não é acompanhada.' using errcode = '22023';
  end if;
  select x into v_item from jsonb_array_elements(v_app.snapshot -> 'items') x where x ->> 'id' = p_item_id::text limit 1;
  if v_item is null then
    raise exception 'PLACEMENT_ITEM_NOT_IN_APPLICATION: a questão não faz parte desta aplicação.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.placement_application_responses r where r.application_id = p_application_id and r.item_id = p_item_id) then
    raise exception 'PLACEMENT_RESPONSE_DUPLICATE: esta questão já foi respondida nesta aplicação.' using errcode = 'P0001';
  end if;
  if p_outcome is null or p_outcome not in ('correct', 'with_errors', 'no_answer') then
    raise exception 'PLACEMENT_RESPONSE_INVALID: resultado inválido.' using errcode = '22023';
  end if;
  if p_selection_source is null or p_selection_source not in ('suggested', 'manual') then
    raise exception 'PLACEMENT_RESPONSE_INVALID: origem da questão inválida.' using errcode = '22023';
  end if;
  if jsonb_typeof(v_errors) <> 'array' then
    raise exception 'PLACEMENT_RESPONSE_INVALID: lista de erros inválida.' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(v_errors);
  if (p_outcome = 'with_errors') <> (v_count > 0) then
    raise exception 'PLACEMENT_RESPONSE_INVALID: "com erros" exige ao menos um trecho; os demais resultados não têm trechos.' using errcode = '22023';
  end if;
  if v_count > 50 then
    raise exception 'PLACEMENT_RESPONSE_INVALID: no máximo 50 trechos por resposta.' using errcode = '22023';
  end if;
  if char_length(coalesce(p_spoken_text, '')) > 2000 or char_length(coalesce(p_teacher_note, '')) > 2000 then
    raise exception 'PLACEMENT_RESPONSE_INVALID: textos limitados a 2000 caracteres.' using errcode = '22023';
  end if;

  v_reference := v_item -> 'answer_key' ->> 'reference';
  select coalesce(max(r.sequence), 0) + 1 into v_seq from public.placement_application_responses r where r.application_id = p_application_id;

  insert into public.placement_application_responses (application_id, teacher_id, sequence, item_id, skill, level, prompt_text,
    reference_text, outcome, spoken_text, teacher_note, selection_source)
  values (p_application_id, v_uid, v_seq, p_item_id, v_item ->> 'skill', v_item ->> 'level', v_item -> 'prompt' ->> 'text',
    v_reference, p_outcome, nullif(btrim(p_spoken_text), ''), nullif(btrim(p_teacher_note), ''), p_selection_source)
  returning id into v_response;

  -- Trechos em ordem de posição; o texto esperado é sempre o da referência nessa posição.
  for v_err in select e from jsonb_array_elements(v_errors) e
                 order by case when jsonb_typeof(e -> 'start') = 'number' then (e ->> 'start')::numeric end nulls first loop
    if jsonb_typeof(v_err) <> 'object' or jsonb_typeof(v_err -> 'start') <> 'number' or jsonb_typeof(v_err -> 'end') <> 'number'
       or (v_err ->> 'start') !~ '^\d+$' or (v_err ->> 'end') !~ '^\d+$' then
      raise exception 'PLACEMENT_ERROR_SPAN_INVALID: posição do trecho inválida.' using errcode = '22023';
    end if;
    v_start := (v_err ->> 'start')::integer;
    v_end := (v_err ->> 'end')::integer;
    if v_start < 0 or v_end <= v_start or v_end > char_length(v_reference) then
      raise exception 'PLACEMENT_ERROR_SPAN_INVALID: trecho fora da referência.' using errcode = '22023';
    end if;
    if v_start < v_prev_end then
      raise exception 'PLACEMENT_ERROR_SPAN_INVALID: trechos sobrepostos.' using errcode = '22023';
    end if;
    v_expected := substring(v_reference from v_start + 1 for v_end - v_start);
    if btrim(v_expected) = '' then
      raise exception 'PLACEMENT_ERROR_SPAN_INVALID: trecho vazio.' using errcode = '22023';
    end if;
    if v_err ? 'expected' and v_err ->> 'expected' is distinct from v_expected then
      raise exception 'PLACEMENT_ERROR_SPAN_INVALID: o trecho não corresponde à referência nessa posição.' using errcode = '22023';
    end if;
    v_produced := nullif(btrim(coalesce(v_err ->> 'produced', '')), '');
    if char_length(coalesce(v_produced, '')) > 200 then
      raise exception 'PLACEMENT_ERROR_SPAN_INVALID: texto produzido limitado a 200 caracteres.' using errcode = '22023';
    end if;
    v_ordinal := v_ordinal + 1;
    insert into public.placement_response_errors (response_id, application_id, teacher_id, ordinal, start_offset, end_offset, expected_text, produced_text)
    values (v_response, p_application_id, v_uid, v_ordinal, v_start, v_end, v_expected, v_produced);
    v_prev_end := v_end;
  end loop;

  update public.placement_applications set updated_at = now() where id = p_application_id;
  return jsonb_build_object('response_id', v_response, 'sequence', v_seq);
end;
$$;

-- Conclui ou cancela uma aplicação em andamento; depois disso ela é somente leitura.
create or replace function public.placement_finish_guided_application(p_application_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_status text;
begin
  if v_uid is null or not public.placement_access_allowed() then
    raise exception 'PLACEMENT_ACCESS_DENIED: Bloom Placement é exclusivo do plano Pro.' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('completed', 'cancelled') then
    raise exception 'PLACEMENT_RESPONSE_INVALID: status final inválido.' using errcode = '22023';
  end if;
  select a.status into v_status from public.placement_applications a where a.id = p_application_id and a.teacher_id = v_uid for update;
  if v_status is null then
    raise exception 'PLACEMENT_APPLICATION_NOT_FOUND: aplicação inexistente ou de outro professor.' using errcode = '42501';
  end if;
  if v_status <> 'in_progress' then
    raise exception 'PLACEMENT_APPLICATION_CLOSED: aplicação concluída ou cancelada é somente leitura.' using errcode = 'P0001';
  end if;
  update public.placement_applications set status = p_status, completed_at = now() where id = p_application_id;
end;
$$;

revoke all on function public.placement_start_guided_application(uuid, uuid, text[]) from public, anon, authenticated;
revoke all on function public.placement_record_guided_response(uuid, uuid, text, jsonb, text, text, text) from public, anon, authenticated;
revoke all on function public.placement_finish_guided_application(uuid, text) from public, anon, authenticated;
grant execute on function public.placement_start_guided_application(uuid, uuid, text[]) to authenticated;
grant execute on function public.placement_record_guided_response(uuid, uuid, text, jsonb, text, text, text) to authenticated;
grant execute on function public.placement_finish_guided_application(uuid, text) to authenticated;

commit;

-- ----------------------------------------------------------------------------
-- Rollback (somente se necessário; descomente). Remove o que foi criado aqui. Antes de restaurar
-- os CHECKs antigos é preciso excluir/converter questões do tipo translation_drill.
-- ----------------------------------------------------------------------------
-- begin;
-- drop function if exists public.placement_finish_guided_application(uuid, text);
-- drop function if exists public.placement_record_guided_response(uuid, uuid, text, jsonb, text, text, text);
-- drop function if exists public.placement_start_guided_application(uuid, uuid, text[]);
-- drop table if exists public.placement_response_errors;
-- drop table if exists public.placement_application_responses;
-- drop table if exists public.placement_applications;
-- drop function if exists public.placement_response_guard();
-- drop function if exists public.placement_application_guard();
-- alter table public.placement_items drop constraint if exists placement_items_drill_rule;
-- alter table public.placement_bank_items drop constraint if exists placement_bank_items_drill_rule;
-- -- (restaurar placement_items_/placement_bank_items_ type_check, skill_type_check, screening_rule e
-- --  scoring_mode com as definições de 20261121120000 e 20261128120000)
-- commit;
