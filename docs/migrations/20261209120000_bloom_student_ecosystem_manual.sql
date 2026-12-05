-- =========================================================================================
-- BLOOM STUDENT — ECOSSISTEMA DE APRENDIZAGEM                               20261209120000
-- Nome sugerido no SQL Editor: "Bloom Student — ecossistema (planos, biblioteca, jogos)"
--
-- Aplicação MANUAL, DEPOIS de 20261208120000 (portal do aluno). Idempotente; tudo em uma
-- transação. Rollback: 20261209120000_bloom_student_ecosystem_rollback.sql. Verificação somente
-- leitura: 20261209120000_bloom_student_ecosystem_verify.sql. O portal continua DESLIGADO
-- (student_portal_settings.enabled não é alterado). Nenhum dado existente é alterado.
--
-- O QUE ACRESCENTA (camada de publicação sobre o que já existe; nada é duplicado)
--   * Planos de aprendizagem (student_learning_plans): o professor dá título/descrição a um
--     Lesson Plan EXISTENTE (o ativo do aluno/turma ou um plano concluído em
--     lesson_plan_documents) e o publica. As lições são as próprias linhas de lesson_plans;
--     o aluno só vê as lições que o professor publicou individualmente
--     (student_lesson_publications, já existente). Notas internas nunca saem.
--   * Vínculos de aula (student_lesson_links): materiais, atividades e jogos ligados a uma aula.
--     Um item publicado e ligado a uma aula publicada fica visível para quem vê a aula.
--   * Presença: somente leitura de attendance_records (o professor registra pelo Teacher's Hub).
--     Sem registro → "not_recorded" (nunca "falta"). Aula realizada vem de calendar_events.status
--     ou lesson_plans.completed, nunca das atividades.
--   * Biblioteca: novos campos (capa, tipo de recurso, duração, coleção do professor, categorias
--     audio e study_guides) e a biblioteca pessoal do aluno (salvos, favoritos, pastas,
--     histórico). O aluno guarda só REFERÊNCIAS; despublicar o material remove o acesso.
--   * Bloom Games: conjuntos reutilizáveis (pares, perguntas, frases, afirmações) que alimentam
--     6 jogos (memória, associação, quiz, desembaralhar, ordenar frase, verdadeiro/falso).
--     A tentativa é montada no servidor, cada resposta é conferida no servidor e o gabarito só
--     aparece depois de concluir. Sem ranking.
--   * Progresso real para aluno e professor (contagens; nenhuma conversão em nível CEFR).
--     Para jogos: primeira, última e melhor nota e número de tentativas; a melhor nota obtida
--     depois de o aluno ver o gabarito fica marcada (nunca se passa por primeira tentativa).
--   * Gabarito ao final do jogo: DESLIGADO por padrão (show_answers = false); o professor liga.
--   * Jogo publicado: os itens do conjunto ficam travados enquanto houver jogo publicado que o use.
--   * Datas locais: "hoje", aula próxima/realizada e link da aula usam o fuso do professor
--     (profiles.timezone; padrão America/Sao_Paulo), nunca o UTC do banco.
--   * Origem do conteúdo (manual/template/library/ai) preparada para o futuro; publicar jogos e
--     planos exige o próprio professor (auth.uid() = dono): nada é publicado automaticamente.
--
-- SEGURANÇA
--   * O aluno continua no papel bloom_student, sem privilégio em tabelas: tudo passa pelas
--     novas RPCs student_portal_* (SECURITY DEFINER), que exigem conta ativa e conferem a
--     visibilidade de cada ID (aula, material, jogo, pasta, tentativa).
--   * Tabelas novas: RLS do professor (teacher_id = auth.uid()); as do aluno não têm acesso
--     direto de ninguém pela API (só RPCs). Todas recebem o isolamento do portal
--     (bloom_student_isolate) e a classificação do bloqueio por assinatura.
-- =========================================================================================
begin;

-- 0. Pré-checagens -------------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.bloom_student_context()') is null or to_regrole('bloom_student') is null
     or to_regprocedure('public.bloom_student_isolate(regclass)') is null
     or to_regprocedure('public.bloom_student_lock_functions()') is null then
    raise exception 'Ecossistema: aplique antes 20261208120000 (portal do aluno)';
  end if;
  if to_regclass('public.lesson_plans') is null or to_regclass('public.attendance_records') is null
     or to_regclass('public.lesson_plan_documents') is null then
    raise exception 'Ecossistema: tabelas lesson_plans, attendance_records e lesson_plan_documents são necessárias';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'lesson_plans' and column_name = 'archived_document_id')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'lesson_plans' and column_name = 'lesson_number')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'lesson_plans' and column_name = 'completed') then
    raise exception 'Ecossistema: lesson_plans sem archived_document_id/lesson_number/completed';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'timezone') then
    raise exception 'Ecossistema: profiles.timezone é necessária (fuso do professor)';
  end if;
end $$;

-- 1. Tabelas ---------------------------------------------------------------------------------
-- Plano de aprendizagem publicado: título/descrição sobre um Lesson Plan existente.
create table if not exists public.student_learning_plans (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  student_id uuid references public.students(id) on delete cascade,
  class_id uuid references public.classes(id) on delete cascade,
  document_id uuid references public.lesson_plan_documents(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 200),
  description text check (length(description) <= 4000),
  status text not null default 'draft' check (status in ('draft', 'published')),
  origin text not null default 'manual' check (origin in ('manual', 'template', 'library', 'ai')),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint student_learning_plans_subject_ck check ((student_id is null) <> (class_id is null))
);
create unique index if not exists student_learning_plans_active_student_uq on public.student_learning_plans (student_id) where document_id is null and student_id is not null;
create unique index if not exists student_learning_plans_active_class_uq on public.student_learning_plans (class_id) where document_id is null and class_id is not null;
create unique index if not exists student_learning_plans_document_uq on public.student_learning_plans (document_id) where document_id is not null;
create index if not exists student_learning_plans_teacher_idx on public.student_learning_plans (teacher_id, status);

-- O que o aluno vê da presença numa aula publicada (o professor pode ocultar).
alter table public.student_lesson_publications add column if not exists show_attendance boolean not null default true;

-- Biblioteca: campos novos (todos opcionais) e duas categorias.
alter table public.student_library_items add column if not exists cover_image_url text;
alter table public.student_library_items add column if not exists resource_type text not null default 'link';
alter table public.student_library_items add column if not exists estimated_minutes integer;
alter table public.student_library_items add column if not exists collection text;
do $$
begin
  alter table public.student_library_items drop constraint if exists student_library_items_category_check;
  alter table public.student_library_items add constraint student_library_items_category_check check (
    category in ('reading', 'listening', 'vocabulary', 'grammar', 'games', 'videos', 'useful_links', 'audio', 'study_guides'));
  if not exists (select 1 from pg_constraint where conname = 'student_library_items_extra_ck') then
    alter table public.student_library_items add constraint student_library_items_extra_ck check (
      resource_type in ('text', 'link', 'video', 'audio', 'study_guide', 'game_link')
      and (estimated_minutes is null or estimated_minutes between 1 and 600)
      and (collection is null or length(btrim(collection)) between 1 and 120)
      and (cover_image_url is null or public.bloom_student_safe_url(cover_image_url)));
  end if;
end $$;
update public.student_library_items set resource_type = 'text' where content_type = 'text' and resource_type = 'link';

-- Conjuntos reutilizáveis de conteúdo para jogos.
create table if not exists public.student_game_sets (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 200),
  kind text not null check (kind in ('pairs', 'questions', 'sentences', 'statements')),
  items jsonb not null default '[]'::jsonb,
  origin text not null default 'manual' check (origin in ('manual', 'template', 'library', 'ai')),
  origin_ref text check (length(origin_ref) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists student_game_sets_teacher_idx on public.student_game_sets (teacher_id);

create table if not exists public.student_games (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  set_id uuid not null references public.student_game_sets(id) on delete restrict,
  game_type text not null check (game_type in ('memory', 'matching', 'quiz', 'unscramble', 'word_order', 'true_false')),
  title text not null check (length(btrim(title)) between 1 and 200),
  instructions text check (length(instructions) <= 2000),
  settings jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'published', 'unpublished')),
  due_at timestamptz,
  origin text not null default 'manual' check (origin in ('manual', 'template', 'library', 'ai')),
  origin_ref text check (length(origin_ref) <= 200),
  approved_at timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists student_games_teacher_idx on public.student_games (teacher_id, status);
create index if not exists student_games_set_idx on public.student_games (set_id);

create table if not exists public.student_game_assignments (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.student_games(id) on delete cascade,
  teacher_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  student_id uuid references public.students(id) on delete cascade,
  class_id uuid references public.classes(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint student_game_assignments_target_ck check ((student_id is null) <> (class_id is null))
);
create unique index if not exists student_game_assignments_student_uq on public.student_game_assignments (game_id, student_id) where student_id is not null;
create unique index if not exists student_game_assignments_class_uq on public.student_game_assignments (game_id, class_id) where class_id is not null;

-- Tentativas: montadas e corrigidas no servidor. "state" guarda o gabarito e nunca sai para o aluno.
create table if not exists public.student_game_attempts (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.student_games(id) on delete cascade,
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  attempt_no integer not null check (attempt_no >= 1),
  status text not null default 'in_progress' check (status in ('in_progress', 'completed')),
  state jsonb not null,
  responses jsonb not null default '{}'::jsonb,
  total_items integer not null default 0,
  correct_count integer not null default 0,
  error_count integer not null default 0,
  score numeric(5,2) check (score between 0 and 100),
  -- a tentativa começou quando o aluno já podia conhecer o gabarito (tentativa anterior concluída
  -- com gabarito liberado): a nota dela nunca é tratada como primeira tentativa
  answers_known boolean not null default false,
  -- o gabarito estava liberado quando esta tentativa foi concluída
  answers_revealed boolean not null default false,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint student_game_attempts_uq unique (game_id, student_id, attempt_no)
);
create index if not exists student_game_attempts_teacher_idx on public.student_game_attempts (teacher_id, game_id);
create index if not exists student_game_attempts_student_idx on public.student_game_attempts (student_id, game_id);

-- Vínculos de uma aula com materiais, atividades e jogos (um item por linha).
create table if not exists public.student_lesson_links (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  event_id uuid not null references public.calendar_events(id) on delete cascade,
  kind text not null check (kind in ('library', 'activity', 'game')),
  library_item_id uuid references public.student_library_items(id) on delete cascade,
  activity_id uuid references public.student_activities(id) on delete cascade,
  game_id uuid references public.student_games(id) on delete cascade,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  constraint student_lesson_links_kind_ck check (
    (kind = 'library' and library_item_id is not null and activity_id is null and game_id is null)
    or (kind = 'activity' and activity_id is not null and library_item_id is null and game_id is null)
    or (kind = 'game' and game_id is not null and library_item_id is null and activity_id is null))
);
create unique index if not exists student_lesson_links_library_uq on public.student_lesson_links (event_id, library_item_id) where library_item_id is not null;
create unique index if not exists student_lesson_links_activity_uq on public.student_lesson_links (event_id, activity_id) where activity_id is not null;
create unique index if not exists student_lesson_links_game_uq on public.student_lesson_links (event_id, game_id) where game_id is not null;
create index if not exists student_lesson_links_teacher_idx on public.student_lesson_links (teacher_id, event_id);

-- Biblioteca pessoal do aluno (referências; o material continua do professor).
create table if not exists public.student_library_saves (
  student_id uuid not null references public.students(id) on delete cascade,
  item_id uuid not null references public.student_library_items(id) on delete cascade,
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  saved boolean not null default false,
  favorite boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (student_id, item_id)
);
create table if not exists public.student_library_folders (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists student_library_folders_name_uq on public.student_library_folders (student_id, lower(btrim(name)));
create table if not exists public.student_library_folder_items (
  folder_id uuid not null references public.student_library_folders(id) on delete cascade,
  item_id uuid not null references public.student_library_items(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (folder_id, item_id)
);
create table if not exists public.student_library_views (
  student_id uuid not null references public.students(id) on delete cascade,
  item_id uuid not null references public.student_library_items(id) on delete cascade,
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  first_viewed_at timestamptz not null default now(),
  last_viewed_at timestamptz not null default now(),
  view_count integer not null default 1,
  primary key (student_id, item_id)
);

-- 2. Validações e guardas ------------------------------------------------------------------
-- Itens de um conjunto de jogo, por tipo. Cada item tem um id estável (reuso entre formatos).
create or replace function public.bloom_student_valid_game_items(p_kind text, p_items jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select jsonb_typeof(p_items) = 'array' and jsonb_array_length(p_items) <= 60
     and (select count(distinct x ->> 'id') = count(*) from jsonb_array_elements(p_items) x)
     and not exists (
       select 1 from jsonb_array_elements(p_items) it
        where jsonb_typeof(it) <> 'object'
           or coalesce(it ->> 'id', '') !~ '^[A-Za-z0-9_-]{1,40}$'
           or (it ? 'image_url' and it ->> 'image_url' is not null and not public.bloom_student_safe_url(it ->> 'image_url'))
           or case p_kind
                when 'pairs' then
                  length(btrim(coalesce(it ->> 'term', ''))) not between 1 and 200
                  or (length(btrim(coalesce(it ->> 'match', ''))) not between 1 and 200 and coalesce(it ->> 'image_url', '') = '')
                  or length(coalesce(it ->> 'match', '')) > 200
                when 'questions' then
                  length(btrim(coalesce(it ->> 'prompt', ''))) not between 1 and 500
                  or jsonb_typeof(it -> 'options') is distinct from 'array'
                  or jsonb_array_length(it -> 'options') not between 2 and 6
                  or exists (select 1 from jsonb_array_elements(it -> 'options') o
                              where jsonb_typeof(o) <> 'string' or length(btrim(o #>> '{}')) not between 1 and 200)
                  or (select count(distinct lower(btrim(o))) from jsonb_array_elements_text(it -> 'options') o) <> jsonb_array_length(it -> 'options')
                  or jsonb_typeof(it -> 'correct') is distinct from 'number'
                  or (it ->> 'correct') !~ '^[0-9]+$' or (it ->> 'correct')::int >= jsonb_array_length(it -> 'options')
                when 'sentences' then
                  length(btrim(coalesce(it ->> 'text', ''))) not between 3 and 300
                  or array_length(regexp_split_to_array(btrim(it ->> 'text'), '\s+'), 1) not between 2 and 20
                  or length(coalesce(it ->> 'hint', '')) > 200
                when 'statements' then
                  length(btrim(coalesce(it ->> 'text', ''))) not between 1 and 300
                  or jsonb_typeof(it -> 'value') is distinct from 'boolean'
                else true end)
$$;

-- Configuração do jogo: tentativas, quantidade de itens, mostrar respostas ao final, modo dos pares.
create or replace function public.bloom_student_valid_game_settings(p jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select jsonb_typeof(p) = 'object'
     and (p -> 'max_attempts' is null or jsonb_typeof(p -> 'max_attempts') = 'null'
          or (jsonb_typeof(p -> 'max_attempts') = 'number' and (p ->> 'max_attempts') ~ '^[0-9]+$' and (p ->> 'max_attempts')::int between 1 and 20))
     and (p -> 'item_limit' is null or jsonb_typeof(p -> 'item_limit') = 'null'
          or (jsonb_typeof(p -> 'item_limit') = 'number' and (p ->> 'item_limit') ~ '^[0-9]+$' and (p ->> 'item_limit')::int between 2 and 30))
     and (p -> 'show_answers' is null or jsonb_typeof(p -> 'show_answers') = 'boolean')
     and (p -> 'pair_mode' is null or p ->> 'pair_mode' in ('translation', 'definition', 'image', 'related', 'question_answer'))
$$;

-- Tipo de jogo × tipo de conjunto (um conjunto de pares alimenta memória, associação, quiz e desembaralhar).
create or replace function public.bloom_student_game_compatible(p_type text, p_kind text)
returns boolean language sql immutable set search_path = '' as $$
  select case p_type
    when 'memory' then p_kind = 'pairs'
    when 'matching' then p_kind = 'pairs'
    when 'quiz' then p_kind in ('pairs', 'questions')
    when 'unscramble' then p_kind = 'pairs'
    when 'word_order' then p_kind = 'sentences'
    when 'true_false' then p_kind = 'statements'
    else false end
$$;

-- Erro que impede publicar um jogo com este conjunto (null = pode publicar). O quiz feito de pares
-- usa só pares com resposta em TEXTO (pares só com imagem ficam de fora) e precisa de pelo menos
-- duas respostas textuais diferentes, senão não há alternativas para escolher.
create or replace function public.bloom_student_game_publish_error(p_type text, p_kind text, p_items jsonb)
returns text language sql immutable set search_path = '' as $$
  select case
    when not public.bloom_student_game_compatible(p_type, p_kind) then 'game_set_incompatible'
    when p_type = 'quiz' and p_kind = 'pairs' then
      case when (select count(distinct lower(regexp_replace(btrim(x ->> 'match'), '\s+', ' ', 'g')))
                   from jsonb_array_elements(p_items) x where length(btrim(coalesce(x ->> 'match', ''))) > 0) < 2
           then 'game_quiz_needs_text_answers' end
    when jsonb_array_length(p_items) < (case when p_type in ('memory', 'matching') then 2 else 1 end) then 'game_not_enough_items'
    end
$$;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'student_game_sets_items_ck') then
    alter table public.student_game_sets add constraint student_game_sets_items_ck check (public.bloom_student_valid_game_items(kind, items));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'student_games_settings_ck') then
    alter table public.student_games add constraint student_games_settings_ck check (public.bloom_student_valid_game_settings(settings));
  end if;
end $$;

create or replace function public.bloom_student_plan_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare d record;
begin
  if tg_op = 'UPDATE' and (new.teacher_id, new.student_id, new.class_id, new.document_id)
       is distinct from (old.teacher_id, old.student_id, old.class_id, old.document_id) then
    raise exception 'plan_subject_locked' using errcode = '42501';
  end if;
  if new.student_id is not null and not exists (select 1 from public.students s where s.id = new.student_id and s.teacher_id = new.teacher_id) then
    raise exception 'student_not_found' using errcode = '42501';
  end if;
  if new.class_id is not null and not exists (select 1 from public.classes c where c.id = new.class_id and c.teacher_id = new.teacher_id) then
    raise exception 'class_not_found' using errcode = '42501';
  end if;
  if new.document_id is not null then
    select * into d from public.lesson_plan_documents x where x.id = new.document_id;
    if d.id is null or d.teacher_id <> new.teacher_id
       or d.student_id is distinct from new.student_id or d.class_id is distinct from new.class_id then
      raise exception 'plan_document_mismatch' using errcode = '42501';
    end if;
  end if;
  if new.status = 'published' and (tg_op = 'INSERT' or old.status <> 'published') then
    -- publicar é decisão do próprio professor (nunca de um processo automático)
    if auth.uid() is distinct from new.teacher_id then raise exception 'publish_requires_teacher' using errcode = '42501'; end if;
    new.published_at := now();
  elsif new.status <> 'published' then
    new.published_at := null;
  end if;
  return new;
end $$;

create or replace function public.bloom_student_link_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_owner uuid;
begin
  if not exists (select 1 from public.calendar_events e where e.id = new.event_id and e.teacher_id = new.teacher_id) then
    raise exception 'event_not_found' using errcode = '42501';
  end if;
  v_owner := case new.kind
    when 'library' then (select i.teacher_id from public.student_library_items i where i.id = new.library_item_id)
    when 'activity' then (select a.teacher_id from public.student_activities a where a.id = new.activity_id)
    when 'game' then (select g.teacher_id from public.student_games g where g.id = new.game_id) end;
  if v_owner is distinct from new.teacher_id then raise exception 'link_owner_mismatch' using errcode = '42501'; end if;
  return new;
end $$;

create or replace function public.bloom_student_game_set_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.teacher_id <> old.teacher_id then raise exception 'set_owner_locked' using errcode = '42501'; end if;
  if tg_op = 'UPDATE' and new.kind <> old.kind and exists (select 1 from public.student_games g where g.set_id = new.id) then
    raise exception 'set_kind_locked' using errcode = '42501';
  end if;
  -- jogo publicado não muda por baixo: itens travados até despublicar todos os jogos que usam o conjunto
  if tg_op = 'UPDATE' and new.items is distinct from old.items
     and exists (select 1 from public.student_games g where g.set_id = new.id and g.status = 'published') then
    raise exception 'set_locked_published' using errcode = '42501';
  end if;
  return new;
end $$;

-- Jogo: nasce rascunho; tipo/conjunto/configuração travados fora do rascunho; publicar exige
-- conjunto compatível, itens suficientes e o próprio professor (aprovação humana).
create or replace function public.bloom_student_game_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare s record; v_err text;
begin
  select * into s from public.student_game_sets x where x.id = new.set_id;
  if s.id is null or s.teacher_id <> new.teacher_id then raise exception 'set_not_found' using errcode = '42501'; end if;
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then raise exception 'game_must_start_as_draft' using errcode = '22023'; end if;
    new.approved_at := null; new.published_at := null;
    return new;
  end if;
  if new.teacher_id <> old.teacher_id then raise exception 'game_owner_locked' using errcode = '42501'; end if;
  -- fora do rascunho só a exibição do gabarito (show_answers) pode mudar nas configurações
  if old.status <> 'draft' and (new.game_type, new.set_id, new.settings - 'show_answers', new.origin, new.origin_ref)
       is distinct from (old.game_type, old.set_id, old.settings - 'show_answers', old.origin, old.origin_ref) then
    raise exception 'game_locked' using errcode = '42501';
  end if;
  if new.status <> old.status then
    if new.status = 'published' then
      if auth.uid() is distinct from new.teacher_id then raise exception 'publish_requires_teacher' using errcode = '42501'; end if;
      v_err := public.bloom_student_game_publish_error(new.game_type, s.kind, s.items);
      if v_err is not null then raise exception '%', v_err using errcode = '22023'; end if;
      new.approved_at := now();
      new.published_at := coalesce(old.published_at, now());
    elsif new.status = 'draft' then
      if exists (select 1 from public.student_game_attempts a where a.game_id = new.id) then
        raise exception 'game_has_attempts' using errcode = '42501';
      end if;
      new.approved_at := null;
    elsif new.status = 'unpublished' and old.status <> 'published' then
      raise exception 'game_invalid_transition' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;

create or replace function public.bloom_student_game_delete_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if pg_trigger_depth() > 1 then return old; end if;  -- cascata (professor/aluno removido)
  if exists (select 1 from public.student_game_attempts a where a.game_id = old.id) then
    raise exception 'game_has_attempts' using errcode = '42501';
  end if;
  return old;
end $$;

create or replace function public.bloom_student_game_assignment_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select g.teacher_id from public.student_games g where g.id = new.game_id) is distinct from new.teacher_id then
    raise exception 'assignment_owner_mismatch' using errcode = '42501';
  end if;
  if new.student_id is not null and not exists (select 1 from public.students s where s.id = new.student_id and s.teacher_id = new.teacher_id) then
    raise exception 'student_not_found' using errcode = '42501';
  end if;
  if new.class_id is not null and not exists (select 1 from public.classes c where c.id = new.class_id and c.teacher_id = new.teacher_id) then
    raise exception 'class_not_found' using errcode = '42501';
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['student_learning_plans', 'student_game_sets', 'student_games', 'student_game_attempts',
                           'student_library_folders', 'student_library_saves', 'student_library_views'] loop
    if t = 'student_library_views' then continue; end if;
    execute format('drop trigger if exists bloom_student_touch on public.%I', t);
    execute format('create trigger bloom_student_touch before update on public.%I for each row execute function public.bloom_student_touch()', t);
  end loop;
end $$;
drop trigger if exists bloom_student_plan_guard on public.student_learning_plans;
create trigger bloom_student_plan_guard before insert or update on public.student_learning_plans
  for each row execute function public.bloom_student_plan_guard();
drop trigger if exists bloom_student_link_guard on public.student_lesson_links;
create trigger bloom_student_link_guard before insert or update on public.student_lesson_links
  for each row execute function public.bloom_student_link_guard();
drop trigger if exists bloom_student_game_set_guard on public.student_game_sets;
create trigger bloom_student_game_set_guard before update on public.student_game_sets
  for each row execute function public.bloom_student_game_set_guard();
drop trigger if exists bloom_student_game_guard on public.student_games;
create trigger bloom_student_game_guard before insert or update on public.student_games
  for each row execute function public.bloom_student_game_guard();
drop trigger if exists bloom_student_game_delete_guard on public.student_games;
create trigger bloom_student_game_delete_guard before delete on public.student_games
  for each row execute function public.bloom_student_game_delete_guard();
drop trigger if exists bloom_student_game_assignment_guard on public.student_game_assignments;
create trigger bloom_student_game_assignment_guard before insert or update on public.student_game_assignments
  for each row execute function public.bloom_student_game_assignment_guard();

-- 3. RLS e permissões ------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['student_learning_plans', 'student_lesson_links', 'student_game_sets', 'student_games',
                           'student_game_assignments', 'student_game_attempts', 'student_library_saves',
                           'student_library_folders', 'student_library_folder_items', 'student_library_views'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, bloom_student', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
  -- Conteúdo do professor: CRUD sob RLS (dono).
  foreach t in array array['student_learning_plans', 'student_lesson_links', 'student_game_sets', 'student_games',
                           'student_game_assignments'] loop
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_teacher_all', t);
    execute format('create policy %I on public.%I for all to authenticated
                      using (teacher_id = (select auth.uid())) with check (teacher_id = (select auth.uid()))', t || '_teacher_all', t);
  end loop;
end $$;
-- Tentativas: o professor lê resultados (sem o gabarito interno "state"); só RPC grava.
grant select (id, game_id, teacher_id, student_id, attempt_no, status, responses, total_items, correct_count,
              error_count, score, answers_known, answers_revealed, started_at, finished_at, updated_at)
  on public.student_game_attempts to authenticated;
drop policy if exists student_game_attempts_teacher_select on public.student_game_attempts;
create policy student_game_attempts_teacher_select on public.student_game_attempts
  for select to authenticated using (teacher_id = (select auth.uid()));
-- Biblioteca pessoal (salvos, pastas, histórico): privada do aluno. Sem acesso direto pela API.

-- 4. Visibilidade (fonte única para todas as RPCs) -------------------------------------------
-- Aulas publicadas visíveis ao aluno (individual, ou turma dentro do período de participação).
create or replace function public.bloom_student_visible_events(p_student uuid, p_teacher uuid)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select p.event_id
    from public.student_lesson_publications p
    join public.calendar_events e on e.id = p.event_id and e.teacher_id = p_teacher
   where p.published and p.teacher_id = p_teacher
     and ((e.class_id is null and e.student_id = p_student)
          or (e.class_id is not null and exists (
                select 1 from public.class_members m
                 where m.class_id = e.class_id and m.student_id = p_student
                   and e.date >= m.joined_at and (m.left_at is null or e.date <= m.left_at))))
$$;

-- Atividades: atribuídas (aluno/turma ativa) OU ligadas a uma aula publicada visível.
create or replace function public.bloom_student_visible_activities(p_student uuid, p_teacher uuid)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select a.id from public.student_activities a
   where a.teacher_id = p_teacher and a.status = 'published'
     and (exists (
            select 1 from public.student_activity_assignments x
             where x.activity_id = a.id
               and (x.student_id = p_student
                    or exists (select 1 from public.class_members m
                                where m.class_id = x.class_id and m.student_id = p_student
                                  and m.status = 'active' and m.left_at is null)))
          or exists (
            select 1 from public.student_lesson_links l
             where l.activity_id = a.id and l.teacher_id = p_teacher
               and l.event_id in (select public.bloom_student_visible_events(p_student, p_teacher))))
$$;

create or replace function public.bloom_student_visible_library(p_student uuid, p_teacher uuid)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select i.id from public.student_library_items i
   where i.teacher_id = p_teacher and i.status = 'published'
     and (i.audience = 'all_my_students'
          or exists (select 1 from public.student_library_assignments x
                      where x.item_id = i.id
                        and (x.student_id = p_student
                             or exists (select 1 from public.class_members m
                                         where m.class_id = x.class_id and m.student_id = p_student
                                           and m.status = 'active' and m.left_at is null)))
          or exists (select 1 from public.student_lesson_links l
                      where l.library_item_id = i.id and l.teacher_id = p_teacher
                        and l.event_id in (select public.bloom_student_visible_events(p_student, p_teacher))))
$$;

create or replace function public.bloom_student_visible_games(p_student uuid, p_teacher uuid)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select g.id from public.student_games g
   where g.teacher_id = p_teacher and g.status = 'published'
     and (exists (select 1 from public.student_game_assignments x
                   where x.game_id = g.id
                     and (x.student_id = p_student
                          or exists (select 1 from public.class_members m
                                      where m.class_id = x.class_id and m.student_id = p_student
                                        and m.status = 'active' and m.left_at is null)))
          or exists (select 1 from public.student_lesson_links l
                      where l.game_id = g.id and l.teacher_id = p_teacher
                        and l.event_id in (select public.bloom_student_visible_events(p_student, p_teacher))))
$$;

-- Planos publicados visíveis (do aluno, ou de turma da qual participa/participou).
create or replace function public.bloom_student_visible_plans(p_student uuid, p_teacher uuid)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select pl.id from public.student_learning_plans pl
   where pl.teacher_id = p_teacher and pl.status = 'published'
     and (pl.student_id = p_student
          or (pl.class_id is not null and exists (
                select 1 from public.class_members m where m.class_id = pl.class_id and m.student_id = p_student)))
$$;

-- Lições de um plano = linhas existentes de lesson_plans (ativo: sem documento; concluído: do documento).
create or replace function public.bloom_student_plan_events(p_plan uuid)
returns table (event_id uuid, lesson_number integer) language sql stable security definer set search_path = '' as $$
  select lp.event_id, lp.lesson_number
    from public.student_learning_plans pl
    join public.lesson_plans lp on lp.teacher_id = pl.teacher_id
   where pl.id = p_plan
     and ((pl.document_id is null and lp.archived_document_id is null
           and ((pl.student_id is not null and lp.student_id = pl.student_id)
                or (pl.class_id is not null and lp.class_id = pl.class_id)))
          or (pl.document_id is not null and lp.archived_document_id = pl.document_id))
$$;

-- Agora no fuso do professor (profiles.timezone; inválido/vazio → America/Sao_Paulo). As datas e
-- horários de calendar_events são locais do professor; comparar com o UTC do banco erraria aulas
-- perto da meia-noite.
create or replace function public.bloom_student_local_now(p_teacher uuid)
returns timestamp language plpgsql stable security definer set search_path = '' as $$
declare v_tz text;
begin
  select nullif(btrim(p.timezone), '') into v_tz from public.profiles p where p.id = p_teacher;
  begin
    return now() at time zone coalesce(v_tz, 'America/Sao_Paulo');
  exception when invalid_parameter_value then
    return now() at time zone 'America/Sao_Paulo';
  end;
end $$;

-- Fim local da aula: data + término (término <= início → atravessa a meia-noite); sem término → fim do dia.
create or replace function public.bloom_student_lesson_end(p_date date, p_start time, p_end time)
returns timestamp language sql immutable set search_path = '' as $$
  select case
    when p_date is null then null
    when p_end is null then (p_date + 1)::timestamp
    when p_start is not null and p_end <= p_start then (p_date + 1) + p_end
    else p_date + p_end end
$$;

-- Situação da aula: realizada só por calendar_events.status ou lesson_plans.completed; "próxima"
-- enquanto a aula não terminou no horário local do professor (p_now = bloom_student_local_now).
create or replace function public.bloom_student_lesson_state(p_status text, p_date date, p_start time, p_end time,
                                                             p_completed boolean, p_now timestamp)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_status in ('Cancelled', 'Canceled') then 'cancelled'
    when p_status in ('Completed', 'Closed') or coalesce(p_completed, false) then 'held'
    when p_now < public.bloom_student_lesson_end(p_date, p_start, p_end) then 'upcoming'
    else 'not_confirmed' end
$$;

-- Presença do aluno numa aula (somente leitura). Oculta → null; sem registro → not_recorded.
create or replace function public.bloom_student_attendance(p_event uuid, p_student uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case when not coalesce((select p.show_attendance from public.student_lesson_publications p where p.event_id = p_event), true) then null
              else coalesce((select r.status from public.attendance_records r where r.event_id = p_event and r.student_id = p_student),
                            'not_recorded') end
$$;

-- Resumo de uma aula visível (usado na jornada e no detalhe).
create or replace function public.bloom_student_lesson_summary(p_event uuid, p_student uuid, p_teacher uuid, p_now timestamp)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'event_id', e.id, 'lesson_number', lp.lesson_number, 'date', e.date, 'start_time', e.start_time, 'end_time', e.end_time,
    'title', p.title, 'objectives', p.objectives, 'content_covered', p.content_covered,
    'class_name', cl.name,
    'state', public.bloom_student_lesson_state(e.status, e.date, e.start_time, e.end_time, lp.completed, p_now),
    'attendance', public.bloom_student_attendance(e.id, p_student),
    'materials', jsonb_array_length(p.materials)
                 + (select count(*) from public.student_lesson_links l where l.event_id = e.id and l.kind = 'library'
                     and l.library_item_id in (select public.bloom_student_visible_library(p_student, p_teacher))),
    'activities', (select count(*) from public.student_lesson_links l where l.event_id = e.id and l.kind = 'activity'
                    and l.activity_id in (select public.bloom_student_visible_activities(p_student, p_teacher))),
    'activities_done', (select count(*) from public.student_lesson_links l
                          join public.student_activity_submissions s on s.activity_id = l.activity_id and s.student_id = p_student
                         where l.event_id = e.id and l.kind = 'activity' and s.status in ('submitted', 'graded')
                           and l.activity_id in (select public.bloom_student_visible_activities(p_student, p_teacher))),
    'games', (select count(*) from public.student_lesson_links l where l.event_id = e.id and l.kind = 'game'
               and l.game_id in (select public.bloom_student_visible_games(p_student, p_teacher))),
    'games_done', (select count(distinct l.game_id) from public.student_lesson_links l
                     join public.student_game_attempts t on t.game_id = l.game_id and t.student_id = p_student and t.status = 'completed'
                    where l.event_id = e.id and l.kind = 'game'
                      and l.game_id in (select public.bloom_student_visible_games(p_student, p_teacher))))
    from public.calendar_events e
    join public.student_lesson_publications p on p.event_id = e.id
    left join public.lesson_plans lp on lp.event_id = e.id
    left join public.classes cl on cl.id = e.class_id
   where e.id = p_event
$$;

-- 5. Motor de jogos (montagem e correção no servidor) ----------------------------------------
create or replace function public.bloom_student_token()
returns text language sql volatile set search_path = '' as $$
  select substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)
$$;

-- Embaralha um array jsonb.
create or replace function public.bloom_student_shuffle(p jsonb)
returns jsonb language sql volatile set search_path = '' as $$
  select coalesce(jsonb_agg(x order by random()), '[]'::jsonb) from jsonb_array_elements(p) x
$$;

create or replace function public.bloom_student_norm(p text)
returns text language sql immutable set search_path = '' as $$
  select lower(regexp_replace(btrim(coalesce(p, '')), '\s+', ' ', 'g'))
$$;

-- Monta uma tentativa: {"type", "payload" (vai ao aluno), "key" (gabarito, fica no servidor), "total"}.
create or replace function public.bloom_student_game_build(p_type text, p_kind text, p_items jsonb, p_settings jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  v_limit int := coalesce((p_settings ->> 'item_limit')::int, case when p_type = 'memory' then 8 else 20 end);
  it jsonb; v_payload jsonb := '[]'::jsonb; v_left jsonb := '[]'::jsonb; v_right jsonb := '[]'::jsonb;
  v_key jsonb := '{}'::jsonb; v_review jsonb := '{}'::jsonb; t1 text; t2 text; v_opts jsonb; v_idx int;
  v_letters jsonb; v_tokens jsonb; v_word text; v_try int; v_n int := 0;
begin
  if p_type = 'memory' then v_limit := least(v_limit, 12); end if;
  -- quiz de pares: só pares com resposta em texto (par só com imagem não vira alternativa vazia)
  if p_type = 'quiz' and p_kind = 'pairs' then
    select coalesce(jsonb_agg(x), '[]'::jsonb) into p_items from jsonb_array_elements(p_items) x
     where length(btrim(coalesce(x ->> 'match', ''))) > 0;
    if public.bloom_student_game_publish_error(p_type, p_kind, p_items) is not null then
      p_items := '[]'::jsonb;  -- sem alternativas suficientes: tentativa vazia (game_empty)
    end if;
  end if;
  for it in select x from jsonb_array_elements(p_items) x order by random() limit v_limit loop
    v_n := v_n + 1;
    t1 := public.bloom_student_token(); t2 := public.bloom_student_token();
    if p_type = 'memory' then
      v_payload := v_payload || jsonb_build_array(
        jsonb_build_object('id', t1, 'text', it ->> 'term'),
        jsonb_build_object('id', t2, 'text', nullif(it ->> 'match', ''), 'image_url', nullif(it ->> 'image_url', '')));
      v_key := v_key || jsonb_build_object(t1, it ->> 'id', t2, it ->> 'id');
      v_review := v_review || jsonb_build_object(it ->> 'id', jsonb_build_object('prompt', it ->> 'term', 'answer', coalesce(nullif(it ->> 'match', ''), '🖼')));
    elsif p_type = 'matching' then
      v_left := v_left || jsonb_build_array(jsonb_build_object('id', t1, 'text', it ->> 'term'));
      v_right := v_right || jsonb_build_array(jsonb_build_object('id', t2, 'text', nullif(it ->> 'match', ''), 'image_url', nullif(it ->> 'image_url', '')));
      v_key := v_key || jsonb_build_object(t1, it ->> 'id', t2, it ->> 'id');
      v_review := v_review || jsonb_build_object(it ->> 'id', jsonb_build_object('prompt', it ->> 'term', 'answer', coalesce(nullif(it ->> 'match', ''), '🖼')));
    elsif p_type = 'quiz' then
      if p_kind = 'pairs' then
        select coalesce(jsonb_agg(o order by random()), '[]'::jsonb) into v_opts from (
          select btrim(it ->> 'match') as o
          union all
          (select m from (select distinct on (public.bloom_student_norm(x ->> 'match')) btrim(x ->> 'match') as m
                            from jsonb_array_elements(p_items) x
                           where public.bloom_student_norm(x ->> 'match') <> public.bloom_student_norm(it ->> 'match')
                           order by public.bloom_student_norm(x ->> 'match')) d
            order by random() limit 3)) s;
        select (ord - 1)::int into v_idx from jsonb_array_elements_text(v_opts) with ordinality t(o, ord) where o = btrim(it ->> 'match') limit 1;
        v_payload := v_payload || jsonb_build_array(jsonb_build_object('id', t1, 'prompt', it ->> 'term', 'image_url', nullif(it ->> 'image_url', ''), 'options', v_opts));
        v_review := v_review || jsonb_build_object(t1, jsonb_build_object('prompt', it ->> 'term', 'answer', btrim(it ->> 'match')));
      else
        v_opts := public.bloom_student_shuffle(it -> 'options');
        select (ord - 1)::int into v_idx from jsonb_array_elements_text(v_opts) with ordinality t(o, ord)
         where o = (it -> 'options' ->> (it ->> 'correct')::int) limit 1;
        v_payload := v_payload || jsonb_build_array(jsonb_build_object('id', t1, 'prompt', it ->> 'prompt', 'image_url', nullif(it ->> 'image_url', ''), 'options', v_opts));
        v_review := v_review || jsonb_build_object(t1, jsonb_build_object('prompt', it ->> 'prompt', 'answer', it -> 'options' ->> (it ->> 'correct')::int));
      end if;
      v_key := v_key || jsonb_build_object(t1, v_idx);
    elsif p_type = 'unscramble' then
      v_word := regexp_replace(btrim(it ->> 'term'), '\s+', '', 'g');
      v_try := 0;
      loop
        select coalesce(jsonb_agg(ch order by random()), '[]'::jsonb) into v_letters from regexp_split_to_table(v_word, '') ch;
        v_try := v_try + 1;
        exit when length(v_word) < 2 or v_try >= 6
          or (select string_agg(x, '' order by ord) from jsonb_array_elements_text(v_letters) with ordinality t(x, ord)) <> v_word;
      end loop;
      v_payload := v_payload || jsonb_build_array(jsonb_build_object('id', t1, 'letters', v_letters,
        'hint', nullif(it ->> 'match', ''), 'image_url', nullif(it ->> 'image_url', '')));
      v_key := v_key || jsonb_build_object(t1, lower(v_word));
      v_review := v_review || jsonb_build_object(t1, jsonb_build_object('prompt', coalesce(nullif(it ->> 'match', ''), '…'), 'answer', btrim(it ->> 'term')));
    elsif p_type = 'word_order' then
      v_try := 0;
      loop
        select coalesce(jsonb_agg(w order by random()), '[]'::jsonb) into v_tokens from regexp_split_to_table(btrim(it ->> 'text'), '\s+') w;
        v_try := v_try + 1;
        exit when jsonb_array_length(v_tokens) < 2 or v_try >= 6
          or (select string_agg(x, ' ' order by ord) from jsonb_array_elements_text(v_tokens) with ordinality t(x, ord)) <> regexp_replace(btrim(it ->> 'text'), '\s+', ' ', 'g');
      end loop;
      v_payload := v_payload || jsonb_build_array(jsonb_build_object('id', t1, 'tokens', v_tokens, 'hint', nullif(it ->> 'hint', '')));
      v_key := v_key || jsonb_build_object(t1, public.bloom_student_norm(it ->> 'text'));
      v_review := v_review || jsonb_build_object(t1, jsonb_build_object('prompt', coalesce(nullif(it ->> 'hint', ''), '…'), 'answer', btrim(it ->> 'text')));
    elsif p_type = 'true_false' then
      v_payload := v_payload || jsonb_build_array(jsonb_build_object('id', t1, 'text', it ->> 'text'));
      v_key := v_key || jsonb_build_object(t1, (it ->> 'value')::boolean);
      v_review := v_review || jsonb_build_object(t1, jsonb_build_object('prompt', it ->> 'text', 'answer', (it ->> 'value')::boolean));
    end if;
  end loop;
  if p_type = 'memory' then
    return jsonb_build_object('type', p_type, 'total', v_n, 'key', v_key, 'review', v_review,
      'payload', jsonb_build_object('cards', public.bloom_student_shuffle(v_payload), 'pairs', v_n));
  elsif p_type = 'matching' then
    return jsonb_build_object('type', p_type, 'total', v_n, 'key', v_key, 'review', v_review,
      'payload', jsonb_build_object('left', public.bloom_student_shuffle(v_left), 'right', public.bloom_student_shuffle(v_right)));
  end if;
  return jsonb_build_object('type', p_type, 'total', v_n, 'key', v_key, 'review', v_review,
    'payload', jsonb_build_object('items', v_payload));
end $$;

-- Resumo das tentativas concluídas de um aluno num jogo: primeira, última e melhor nota, número de
-- tentativas e se a melhor nota veio de uma tentativa feita depois de o gabarito ter sido liberado
-- (best_with_answers) — nesse caso ela não representa o desempenho de primeira tentativa.
create or replace function public.bloom_student_game_stats(p_game uuid, p_student uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'attempts', count(*),
    'first_score', (array_agg(t.score order by t.attempt_no))[1],
    'last_score', (array_agg(t.score order by t.finished_at desc, t.attempt_no desc))[1],
    'best_score', max(t.score),
    'best_with_answers', coalesce((array_agg(t.answers_known order by t.score desc, t.attempt_no))[1], false),
    'last_at', max(t.finished_at))
    from public.student_game_attempts t
   where t.game_id = p_game and t.student_id = p_student and t.status = 'completed'
$$;

-- Resultado de uma tentativa concluída (gabarito só se o professor permitir; padrão: não).
create or replace function public.bloom_student_attempt_result(p_attempt uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare a record; g record; v_show boolean; v_review jsonb := '[]'::jsonb; k text; v jsonb;
begin
  select * into a from public.student_game_attempts where id = p_attempt;
  select * into g from public.student_games where id = a.game_id;
  v_show := a.status = 'completed' and coalesce((g.settings ->> 'show_answers')::boolean, false);
  if v_show then
    for k, v in select * from jsonb_each(a.state -> 'review') loop
      v_review := v_review || jsonb_build_array(jsonb_build_object(
        'prompt', v ->> 'prompt', 'answer', v -> 'answer',
        'your_answer', a.responses -> 'answers' -> k -> 'response',
        'correct', case when a.state ->> 'type' in ('memory', 'matching')
                        then coalesce(a.responses -> 'matched', '[]'::jsonb) ? k
                        else (a.responses -> 'answers' -> k ->> 'correct')::boolean end));
    end loop;
  end if;
  return jsonb_build_object('attempt_id', a.id, 'attempt_no', a.attempt_no, 'status', a.status,
    'total', a.total_items, 'correct', a.correct_count, 'errors', a.error_count, 'score', a.score,
    'started_at', a.started_at, 'finished_at', a.finished_at, 'answers_known', a.answers_known,
    'review', case when v_show then v_review end);
end $$;

-- 6. RPCs do aluno -----------------------------------------------------------------------------
-- Planos publicados, com o resumo da jornada.
create or replace function public.student_portal_plans()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record; v_now timestamp;
begin
  select * into c from public.bloom_student_context();
  v_now := public.bloom_student_local_now(c.teacher_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'plan_id', pl.id, 'title', pl.title, 'description', pl.description,
      'class_name', cl.name, 'concluded', pl.document_id is not null,
      'lessons', (select count(*) from public.bloom_student_plan_events(pl.id) pe
                   where pe.event_id in (select public.bloom_student_visible_events(c.student_id, c.teacher_id))),
      'held', (select count(*) from public.bloom_student_plan_events(pl.id) pe
                 join public.calendar_events e on e.id = pe.event_id
                 left join public.lesson_plans lp on lp.event_id = e.id
                where pe.event_id in (select public.bloom_student_visible_events(c.student_id, c.teacher_id))
                  and public.bloom_student_lesson_state(e.status, e.date, e.start_time, e.end_time, lp.completed, v_now) = 'held'),
      'next_date', (select min(e.date) from public.bloom_student_plan_events(pl.id) pe
                      join public.calendar_events e on e.id = pe.event_id
                     where pe.event_id in (select public.bloom_student_visible_events(c.student_id, c.teacher_id))
                       and v_now < public.bloom_student_lesson_end(e.date, e.start_time, e.end_time)
                       and coalesce(e.status, '') not in ('Cancelled', 'Canceled')))
      order by pl.document_id is not null, pl.published_at desc)
      from public.student_learning_plans pl left join public.classes cl on cl.id = pl.class_id
     where pl.id in (select public.bloom_student_visible_plans(c.student_id, c.teacher_id))), '[]'::jsonb);
end $$;

-- Jornada de um plano: só as lições publicadas e visíveis, em ordem.
create or replace function public.student_portal_plan(p_plan uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record; pl record; v_now timestamp;
begin
  select * into c from public.bloom_student_context();
  v_now := public.bloom_student_local_now(c.teacher_id);
  if p_plan is null or p_plan not in (select public.bloom_student_visible_plans(c.student_id, c.teacher_id)) then
    raise exception 'plan_not_found' using errcode = '42501';
  end if;
  select x.*, cl.name as class_name into pl from public.student_learning_plans x left join public.classes cl on cl.id = x.class_id where x.id = p_plan;
  return jsonb_build_object(
    'plan', jsonb_build_object('plan_id', pl.id, 'title', pl.title, 'description', pl.description,
                               'class_name', pl.class_name, 'concluded', pl.document_id is not null),
    'lessons', coalesce((
      select jsonb_agg(public.bloom_student_lesson_summary(pe.event_id, c.student_id, c.teacher_id, v_now)
                       order by e.date, e.start_time, pe.lesson_number)
        from public.bloom_student_plan_events(p_plan) pe join public.calendar_events e on e.id = pe.event_id
       where pe.event_id in (select public.bloom_student_visible_events(c.student_id, c.teacher_id))), '[]'::jsonb));
end $$;

-- Tudo o que foi publicado numa aula.
create or replace function public.student_portal_lesson(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record; p record; e record; v_plan jsonb; v_now timestamp;
begin
  select * into c from public.bloom_student_context();
  v_now := public.bloom_student_local_now(c.teacher_id);
  if p_event is null or p_event not in (select public.bloom_student_visible_events(c.student_id, c.teacher_id)) then
    raise exception 'lesson_not_found' using errcode = '42501';
  end if;
  select * into p from public.student_lesson_publications where event_id = p_event;
  select * into e from public.calendar_events where id = p_event;
  select jsonb_build_object('plan_id', pl.id, 'title', pl.title) into v_plan
    from public.student_learning_plans pl
   where pl.id in (select public.bloom_student_visible_plans(c.student_id, c.teacher_id))
     and exists (select 1 from public.bloom_student_plan_events(pl.id) pe where pe.event_id = p_event)
   limit 1;
  return public.bloom_student_lesson_summary(p_event, c.student_id, c.teacher_id, v_now) || jsonb_build_object(
    'plan', v_plan,
    'summary', p.summary, 'homework', p.homework, 'published_at', p.published_at,
    'delivery_mode', e.delivery_mode,
    -- link só enquanto a aula não terminou (horário local do professor) e não foi cancelada
    'location_link', case when v_now < public.bloom_student_lesson_end(e.date, e.start_time, e.end_time)
                           and coalesce(e.status, '') not in ('Cancelled', 'Canceled') then e.location_link end,
    'links', p.materials,
    'library', coalesce((
      select jsonb_agg(jsonb_build_object('item_id', i.id, 'title', i.title, 'category', i.category,
                                          'resource_type', i.resource_type, 'estimated_minutes', i.estimated_minutes,
                                          'cover_image_url', i.cover_image_url) order by l.position, l.created_at)
        from public.student_lesson_links l join public.student_library_items i on i.id = l.library_item_id
       where l.event_id = p_event and l.kind = 'library'
         and i.id in (select public.bloom_student_visible_library(c.student_id, c.teacher_id))), '[]'::jsonb),
    'activity_items', coalesce((
      select jsonb_agg(jsonb_build_object('activity_id', a.id, 'title', a.title, 'due_at', a.due_at,
                                          'status', coalesce(s.status, 'not_started'),
                                          'feedback_released', coalesce(s.feedback_released, false)) order by l.position, l.created_at)
        from public.student_lesson_links l join public.student_activities a on a.id = l.activity_id
        left join public.student_activity_submissions s on s.activity_id = a.id and s.student_id = c.student_id
       where l.event_id = p_event and l.kind = 'activity'
         and a.id in (select public.bloom_student_visible_activities(c.student_id, c.teacher_id))), '[]'::jsonb),
    'game_items', coalesce((
      select jsonb_agg(jsonb_build_object('game_id', g.id, 'title', g.title, 'game_type', g.game_type, 'due_at', g.due_at)
                       || public.bloom_student_game_stats(g.id, c.student_id)
                       order by l.position, l.created_at)
        from public.student_lesson_links l join public.student_games g on g.id = l.game_id
       where l.event_id = p_event and l.kind = 'game'
         and g.id in (select public.bloom_student_visible_games(c.student_id, c.teacher_id))), '[]'::jsonb));
end $$;

-- Biblioteca autorizada, com marcações pessoais (salvo, favorito, pastas, último acesso).
create or replace function public.student_portal_library_items()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record;
begin
  select * into c from public.bloom_student_context();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'item_id', i.id, 'title', i.title, 'description', i.description, 'category', i.category,
      'resource_type', i.resource_type, 'content_type', i.content_type, 'cover_image_url', i.cover_image_url,
      'cefr_level', i.cefr_level, 'age_range', i.age_range, 'skills', i.skills, 'topic', i.topic,
      'language', i.language, 'estimated_minutes', i.estimated_minutes, 'published_at', i.published_at,
      'teacher_name', pr.full_name,
      'saved', coalesce(sv.saved, false), 'favorite', coalesce(sv.favorite, false),
      'last_viewed_at', vw.last_viewed_at,
      'folders', coalesce((select jsonb_agg(fi.folder_id) from public.student_library_folder_items fi
                            where fi.item_id = i.id and fi.student_id = c.student_id), '[]'::jsonb))
      order by i.published_at desc nulls last, i.title)
      from public.student_library_items i
      left join public.profiles pr on pr.id = i.teacher_id
      left join public.student_library_saves sv on sv.item_id = i.id and sv.student_id = c.student_id
      left join public.student_library_views vw on vw.item_id = i.id and vw.student_id = c.student_id
     where i.id in (select public.bloom_student_visible_library(c.student_id, c.teacher_id))), '[]'::jsonb);
end $$;

-- Abre um material autorizado (registra o histórico) e devolve o conteúdo.
create or replace function public.student_portal_library_open(p_item uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c record; i record;
begin
  select * into c from public.bloom_student_context();
  if p_item is null or p_item not in (select public.bloom_student_visible_library(c.student_id, c.teacher_id)) then
    raise exception 'item_not_found' using errcode = '42501';
  end if;
  select * into i from public.student_library_items where id = p_item;
  insert into public.student_library_views (student_id, item_id, teacher_id) values (c.student_id, p_item, c.teacher_id)
  on conflict (student_id, item_id) do update set last_viewed_at = now(),
    view_count = least(public.student_library_views.view_count + 1, 100000);
  return jsonb_build_object('item_id', i.id, 'title', i.title, 'description', i.description, 'category', i.category,
    'resource_type', i.resource_type, 'content_type', i.content_type, 'url', i.url, 'body_text', i.body_text,
    'cover_image_url', i.cover_image_url, 'cefr_level', i.cefr_level, 'age_range', i.age_range, 'skills', i.skills,
    'topic', i.topic, 'language', i.language, 'estimated_minutes', i.estimated_minutes, 'published_at', i.published_at);
end $$;

-- Salvar na biblioteca pessoal / favoritar (null = não muda).
create or replace function public.student_portal_library_mark(p_item uuid, p_saved boolean, p_favorite boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c record; r record;
begin
  select * into c from public.bloom_student_context();
  if p_item is null or p_item not in (select public.bloom_student_visible_library(c.student_id, c.teacher_id)) then
    raise exception 'item_not_found' using errcode = '42501';
  end if;
  insert into public.student_library_saves as s (student_id, item_id, teacher_id, saved, favorite)
  values (c.student_id, p_item, c.teacher_id, coalesce(p_saved, false), coalesce(p_favorite, false))
  on conflict (student_id, item_id) do update set
    saved = coalesce(p_saved, s.saved), favorite = coalesce(p_favorite, s.favorite)
  returning saved, favorite into r;
  return jsonb_build_object('saved', r.saved, 'favorite', r.favorite);
end $$;

-- Pastas do aluno (somente as próprias), com os itens ainda autorizados.
create or replace function public.student_portal_folders()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record;
begin
  select * into c from public.bloom_student_context();
  return coalesce((
    select jsonb_agg(jsonb_build_object('folder_id', f.id, 'name', f.name, 'created_at', f.created_at,
      'items', coalesce((select jsonb_agg(fi.item_id order by fi.added_at) from public.student_library_folder_items fi
                          where fi.folder_id = f.id
                            and fi.item_id in (select public.bloom_student_visible_library(c.student_id, c.teacher_id))), '[]'::jsonb))
      order by lower(f.name))
      from public.student_library_folders f where f.student_id = c.student_id), '[]'::jsonb);
end $$;

-- Cria (p_folder null) ou renomeia uma pasta própria.
create or replace function public.student_portal_folder_save(p_folder uuid, p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare c record; v_name text := btrim(coalesce(p_name, '')); v_id uuid;
begin
  select * into c from public.bloom_student_context();
  if length(v_name) not between 1 and 80 then raise exception 'folder_name_invalid' using errcode = '22023'; end if;
  if exists (select 1 from public.student_library_folders f where f.student_id = c.student_id
              and lower(btrim(f.name)) = lower(v_name) and f.id is distinct from p_folder) then
    raise exception 'folder_name_taken' using errcode = '23505';
  end if;
  if p_folder is null then
    if (select count(*) from public.student_library_folders f where f.student_id = c.student_id) >= 50 then
      raise exception 'folder_limit' using errcode = '22023';
    end if;
    insert into public.student_library_folders (student_id, teacher_id, name) values (c.student_id, c.teacher_id, v_name) returning id into v_id;
  else
    update public.student_library_folders set name = v_name where id = p_folder and student_id = c.student_id returning id into v_id;
    if v_id is null then raise exception 'folder_not_found' using errcode = '42501'; end if;
  end if;
  return v_id;
end $$;

-- Exclui só a pasta (os materiais originais não mudam).
create or replace function public.student_portal_folder_delete(p_folder uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare c record; v_id uuid;
begin
  select * into c from public.bloom_student_context();
  delete from public.student_library_folders where id = p_folder and student_id = c.student_id returning id into v_id;
  if v_id is null then raise exception 'folder_not_found' using errcode = '42501'; end if;
end $$;

create or replace function public.student_portal_folder_item(p_folder uuid, p_item uuid, p_add boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare c record;
begin
  select * into c from public.bloom_student_context();
  if not exists (select 1 from public.student_library_folders f where f.id = p_folder and f.student_id = c.student_id) then
    raise exception 'folder_not_found' using errcode = '42501';
  end if;
  if coalesce(p_add, false) then
    if p_item is null or p_item not in (select public.bloom_student_visible_library(c.student_id, c.teacher_id)) then
      raise exception 'item_not_found' using errcode = '42501';
    end if;
    if (select count(*) from public.student_library_folder_items fi where fi.folder_id = p_folder) >= 500 then
      raise exception 'folder_full' using errcode = '22023';
    end if;
    insert into public.student_library_folder_items (folder_id, item_id, student_id) values (p_folder, p_item, c.student_id)
    on conflict (folder_id, item_id) do nothing;
  else
    delete from public.student_library_folder_items where folder_id = p_folder and item_id = p_item and student_id = c.student_id;
  end if;
end $$;

-- Jogos publicados para o aluno.
create or replace function public.student_portal_games()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record;
begin
  select * into c from public.bloom_student_context();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'game_id', g.id, 'title', g.title, 'game_type', g.game_type, 'instructions', g.instructions, 'due_at', g.due_at,
      'max_attempts', (g.settings ->> 'max_attempts')::int, 'published_at', g.published_at,
      'show_answers', coalesce((g.settings ->> 'show_answers')::boolean, false),
      'in_progress', exists (select 1 from public.student_game_attempts t where t.game_id = g.id and t.student_id = c.student_id and t.status = 'in_progress'),
      'last_played_at', (select max(t.finished_at) from public.student_game_attempts t where t.game_id = g.id and t.student_id = c.student_id))
      || public.bloom_student_game_stats(g.id, c.student_id)
      order by g.due_at nulls last, g.published_at desc)
      from public.student_games g
     where g.id in (select public.bloom_student_visible_games(c.student_id, c.teacher_id))), '[]'::jsonb);
end $$;

-- Detalhe de um jogo (sem gabarito) e histórico das tentativas do próprio aluno.
create or replace function public.student_portal_game(p_game uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record; g record;
begin
  select * into c from public.bloom_student_context();
  if p_game is null or p_game not in (select public.bloom_student_visible_games(c.student_id, c.teacher_id)) then
    raise exception 'game_not_found' using errcode = '42501';
  end if;
  select * into g from public.student_games where id = p_game;
  return jsonb_build_object('game_id', g.id, 'title', g.title, 'game_type', g.game_type, 'instructions', g.instructions,
    'due_at', g.due_at, 'max_attempts', (g.settings ->> 'max_attempts')::int, 'pair_mode', g.settings ->> 'pair_mode',
    'show_answers', coalesce((g.settings ->> 'show_answers')::boolean, false),
    'attempts', coalesce((select jsonb_agg(jsonb_build_object('attempt_id', t.id, 'attempt_no', t.attempt_no, 'status', t.status,
                                    'score', t.score, 'correct', t.correct_count, 'errors', t.error_count, 'total', t.total_items,
                                    'answers_known', t.answers_known,
                                    'started_at', t.started_at, 'finished_at', t.finished_at) order by t.attempt_no desc)
                          from public.student_game_attempts t where t.game_id = g.id and t.student_id = c.student_id), '[]'::jsonb));
end $$;

-- Inicia (ou retoma) uma tentativa. Devolve só o necessário para jogar: nunca o gabarito.
create or replace function public.student_portal_game_start(p_game uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c record; g record; s record; a record; v_built jsonb; v_done int; v_max int;
begin
  select * into c from public.bloom_student_context();
  if p_game is null or p_game not in (select public.bloom_student_visible_games(c.student_id, c.teacher_id)) then
    raise exception 'game_not_found' using errcode = '42501';
  end if;
  select * into g from public.student_games where id = p_game;
  perform pg_advisory_xact_lock(hashtext('bloom_game:' || p_game::text || ':' || c.student_id::text));
  select * into a from public.student_game_attempts t
   where t.game_id = p_game and t.student_id = c.student_id and t.status = 'in_progress' order by attempt_no desc limit 1;
  if a.id is null then
    select count(*) into v_done from public.student_game_attempts t where t.game_id = p_game and t.student_id = c.student_id;
    v_max := (g.settings ->> 'max_attempts')::int;
    if v_max is not null and v_done >= v_max then raise exception 'no_attempts_left' using errcode = '42501'; end if;
    select * into s from public.student_game_sets where id = g.set_id;
    v_built := public.bloom_student_game_build(g.game_type, s.kind, s.items, g.settings);
    if coalesce((v_built ->> 'total')::int, 0) = 0 then raise exception 'game_empty' using errcode = '22023'; end if;
    -- o aluno já pode conhecer o gabarito se concluiu uma tentativa com gabarito liberado (agora ou antes)
    insert into public.student_game_attempts (game_id, teacher_id, student_id, attempt_no, state, total_items, answers_known, responses)
    values (p_game, g.teacher_id, c.student_id, v_done + 1, v_built, (v_built ->> 'total')::int,
            exists (select 1 from public.student_game_attempts t
                     where t.game_id = p_game and t.student_id = c.student_id and t.status = 'completed'
                       and (t.answers_revealed or coalesce((g.settings ->> 'show_answers')::boolean, false))),
            case when g.game_type in ('memory', 'matching') then '{"matched": [], "moves": 0}'::jsonb else '{"answers": {}}'::jsonb end)
    returning * into a;
  end if;
  return jsonb_build_object('attempt_id', a.id, 'attempt_no', a.attempt_no, 'game_type', g.game_type,
    'title', g.title, 'instructions', g.instructions, 'pair_mode', g.settings ->> 'pair_mode',
    'total', a.total_items, 'payload', a.state -> 'payload',
    'progress', jsonb_build_object('correct', a.correct_count, 'errors', a.error_count,
      'answered', case when g.game_type in ('memory', 'matching') then null
                       else (select coalesce(jsonb_object_agg(k, v -> 'correct'), '{}'::jsonb) from jsonb_each(a.responses -> 'answers') e(k, v)) end,
      'matched', case when g.game_type = 'memory' then
                        (select coalesce(jsonb_agg(card), '[]'::jsonb) from jsonb_each_text(a.state -> 'key') kv(card, pair)
                          where coalesce(a.responses -> 'matched', '[]'::jsonb) ? pair)
                      when g.game_type = 'matching' then
                        (select coalesce(jsonb_agg(card), '[]'::jsonb) from jsonb_each_text(a.state -> 'key') kv(card, pair)
                          where coalesce(a.responses -> 'matched', '[]'::jsonb) ? pair) end));
end $$;

-- Confere uma resposta no servidor. Durante o jogo só diz certo/errado (sem revelar o gabarito).
create or replace function public.student_portal_game_answer(p_attempt uuid, p_item text, p_response jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c record; a record; v_type text; v_key jsonb; v_correct boolean; v_pa text; v_pb text; v_done boolean;
  v_text text; v_order jsonb; v_tokens jsonb; v_matched jsonb; v_answers jsonb;
begin
  select * into c from public.bloom_student_context();
  select * into a from public.student_game_attempts where id = p_attempt and student_id = c.student_id for update;
  if a.id is null or a.status <> 'in_progress'
     or a.game_id not in (select public.bloom_student_visible_games(c.student_id, c.teacher_id)) then
    raise exception 'attempt_not_found' using errcode = '42501';
  end if;
  if p_response is null or jsonb_typeof(p_response) <> 'object' or length(p_response::text) > 2000 then
    raise exception 'invalid_response' using errcode = '22023';
  end if;
  v_type := a.state ->> 'type'; v_key := a.state -> 'key';
  if v_type in ('memory', 'matching') then
    v_pa := v_key ->> (p_response ->> 'a'); v_pb := v_key ->> (p_response ->> 'b');
    v_matched := coalesce(a.responses -> 'matched', '[]'::jsonb);
    if v_pa is null or v_pb is null or (p_response ->> 'a') = (p_response ->> 'b')
       or v_matched ? v_pa or v_matched ? v_pb then
      raise exception 'invalid_response' using errcode = '22023';
    end if;
    if v_type = 'matching' and not ((a.state -> 'payload' -> 'left') @> jsonb_build_array(jsonb_build_object('id', p_response ->> 'a'))) then
      raise exception 'invalid_response' using errcode = '22023';  -- "a" precisa ser da coluna da esquerda
    end if;
    v_correct := v_pa = v_pb;
    if v_correct then v_matched := v_matched || to_jsonb(v_pa); end if;
    v_done := jsonb_array_length(v_matched) >= a.total_items;
    update public.student_game_attempts set
      responses = jsonb_build_object('matched', v_matched, 'moves', coalesce((a.responses ->> 'moves')::int, 0) + 1),
      correct_count = jsonb_array_length(v_matched),
      error_count = a.error_count + case when v_correct then 0 else 1 end
     where id = a.id;
    return jsonb_build_object('correct', v_correct, 'done', v_done);
  end if;
  if p_item is null or not (v_key ? p_item) then raise exception 'invalid_response' using errcode = '22023'; end if;
  v_answers := coalesce(a.responses -> 'answers', '{}'::jsonb);
  if v_answers ? p_item then raise exception 'already_answered' using errcode = '42501'; end if;
  if v_type = 'quiz' then
    if jsonb_typeof(p_response -> 'option') <> 'number' then raise exception 'invalid_response' using errcode = '22023'; end if;
    v_correct := (p_response -> 'option') = (v_key -> p_item);
  elsif v_type = 'true_false' then
    if jsonb_typeof(p_response -> 'value') <> 'boolean' then raise exception 'invalid_response' using errcode = '22023'; end if;
    v_correct := (p_response -> 'value') = (v_key -> p_item);
  elsif v_type = 'unscramble' then
    if jsonb_typeof(p_response -> 'text') <> 'string' then raise exception 'invalid_response' using errcode = '22023'; end if;
    v_correct := lower(regexp_replace(p_response ->> 'text', '\s+', '', 'g')) = (v_key ->> p_item);
  elsif v_type = 'word_order' then
    v_order := p_response -> 'order';
    select x -> 'tokens' into v_tokens from jsonb_array_elements(a.state -> 'payload' -> 'items') x where x ->> 'id' = p_item;
    if jsonb_typeof(v_order) <> 'array' or jsonb_array_length(v_order) <> jsonb_array_length(v_tokens)
       or exists (select 1 from jsonb_array_elements(v_order) o where jsonb_typeof(o) <> 'number' or (o #>> '{}') !~ '^[0-9]+$'
                     or (o #>> '{}')::int >= jsonb_array_length(v_tokens))
       or (select count(distinct o #>> '{}') from jsonb_array_elements(v_order) o) <> jsonb_array_length(v_tokens) then
      raise exception 'invalid_response' using errcode = '22023';
    end if;
    select string_agg(v_tokens ->> (o #>> '{}')::int, ' ' order by ord) into v_text
      from jsonb_array_elements(v_order) with ordinality t(o, ord);
    v_correct := public.bloom_student_norm(v_text) = (v_key ->> p_item);
    p_response := jsonb_build_object('text', v_text);
  end if;
  v_answers := v_answers || jsonb_build_object(p_item, jsonb_build_object('response', p_response, 'correct', v_correct));
  update public.student_game_attempts set
    responses = jsonb_build_object('answers', v_answers),
    correct_count = a.correct_count + case when v_correct then 1 else 0 end,
    error_count = a.error_count + case when v_correct then 0 else 1 end
   where id = a.id;
  return jsonb_build_object('correct', v_correct, 'done', (select count(*) from jsonb_object_keys(v_answers)) >= a.total_items);
end $$;

-- Conclui a tentativa: a pontuação é calculada aqui, nunca recebida do navegador.
create or replace function public.student_portal_game_finish(p_attempt uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c record; a record; v_score numeric;
begin
  select * into c from public.bloom_student_context();
  select * into a from public.student_game_attempts where id = p_attempt and student_id = c.student_id for update;
  if a.id is null or a.game_id not in (select public.bloom_student_visible_games(c.student_id, c.teacher_id)) then
    raise exception 'attempt_not_found' using errcode = '42501';
  end if;
  if a.status = 'in_progress' then
    v_score := case when a.total_items = 0 then 0
                    when a.state ->> 'type' in ('memory', 'matching')
                      then round(100.0 * a.correct_count / greatest(a.total_items + a.error_count, 1), 2)
                    else round(100.0 * a.correct_count / a.total_items, 2) end;
    update public.student_game_attempts set status = 'completed', finished_at = now(), score = least(v_score, 100),
           answers_revealed = coalesce((select (g.settings ->> 'show_answers')::boolean from public.student_games g where g.id = a.game_id), false)
     where id = a.id;
  end if;
  return public.bloom_student_attempt_result(a.id);
end $$;

-- Resultado de uma tentativa própria concluída.
create or replace function public.student_portal_game_attempt(p_attempt uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record; a record;
begin
  select * into c from public.bloom_student_context();
  select * into a from public.student_game_attempts where id = p_attempt and student_id = c.student_id;
  if a.id is null or a.status <> 'completed'
     or a.game_id not in (select public.bloom_student_visible_games(c.student_id, c.teacher_id)) then
    raise exception 'attempt_not_found' using errcode = '42501';
  end if;
  return public.bloom_student_attempt_result(a.id);
end $$;

-- Progresso do aluno (mesmo nome e retorno da versão anterior, com mais contagens reais).
create or replace function public.student_portal_progress()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record; v_ids uuid[]; v_events uuid[]; v_games uuid[]; v_now timestamp;
begin
  select * into c from public.bloom_student_context();
  v_now := public.bloom_student_local_now(c.teacher_id);
  select coalesce(array_agg(x), '{}') into v_ids from public.bloom_student_visible_activities(c.student_id, c.teacher_id) x;
  select coalesce(array_agg(x), '{}') into v_events from public.bloom_student_visible_events(c.student_id, c.teacher_id) x;
  select coalesce(array_agg(x), '{}') into v_games from public.bloom_student_visible_games(c.student_id, c.teacher_id) x;
  return jsonb_build_object(
    'assigned', cardinality(v_ids),
    'completed', (select count(*) from public.student_activity_submissions s
                   where s.student_id = c.student_id and s.activity_id = any(v_ids) and s.status in ('submitted', 'graded')),
    'pending', (select count(*) from unnest(v_ids) a(id)
                 where not exists (select 1 from public.student_activity_submissions s
                                    where s.activity_id = a.id and s.student_id = c.student_id and s.status in ('submitted', 'graded'))),
    'overdue', (select count(*) from public.student_activities a
                 where a.id = any(v_ids) and a.due_at < now()
                   and not exists (select 1 from public.student_activity_submissions s
                                    where s.activity_id = a.id and s.student_id = c.student_id and s.status in ('submitted', 'graded'))),
    'lessons_published', cardinality(v_events),
    'lessons_held', (select count(*) from public.calendar_events e left join public.lesson_plans lp on lp.event_id = e.id
                      where e.id = any(v_events) and public.bloom_student_lesson_state(e.status, e.date, e.start_time, e.end_time, lp.completed, v_now) = 'held'),
    'attendance', (select jsonb_build_object(
                     'present', count(*) filter (where x = 'present'), 'late', count(*) filter (where x = 'late'),
                     'absent', count(*) filter (where x = 'absent'), 'excused', count(*) filter (where x = 'excused'),
                     'not_recorded', count(*) filter (where x = 'not_recorded'))
                     from (select public.bloom_student_attendance(e.id, c.student_id) as x
                             from public.calendar_events e left join public.lesson_plans lp on lp.event_id = e.id
                            where e.id = any(v_events) and public.bloom_student_lesson_state(e.status, e.date, e.start_time, e.end_time, lp.completed, v_now) in ('held', 'not_confirmed')) q
                    where x is not null),
    'games', jsonb_build_object(
      'available', cardinality(v_games),
      'played', (select count(distinct t.game_id) from public.student_game_attempts t
                  where t.student_id = c.student_id and t.game_id = any(v_games) and t.status = 'completed'),
      'attempts', (select count(*) from public.student_game_attempts t
                    where t.student_id = c.student_id and t.game_id = any(v_games) and t.status = 'completed'),
      'results', coalesce((select jsonb_agg(jsonb_build_object('game_id', g.id, 'title', g.title, 'game_type', g.game_type) || r.st
                                   order by r.st ->> 'last_at' desc)
                             from public.student_games g
                             cross join lateral (select public.bloom_student_game_stats(g.id, c.student_id) as st) r
                            where g.id = any(v_games) and (r.st ->> 'attempts')::int > 0), '[]'::jsonb)),
    'materials_viewed', (select count(*) from public.student_library_views v
                          where v.student_id = c.student_id
                            and v.item_id in (select public.bloom_student_visible_library(c.student_id, c.teacher_id))),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
               'activity_id', s.activity_id, 'title', a.title, 'status', s.status, 'submitted_at', s.submitted_at,
               'feedback_released', s.feedback_released,
               'feedback', case when s.feedback_released then s.feedback end,
               'score', case when s.feedback_released then s.score end,
               'max_score', case when s.feedback_released then s.max_score end)
             order by s.submitted_at desc)
        from public.student_activity_submissions s join public.student_activities a on a.id = s.activity_id
       where s.student_id = c.student_id and s.teacher_id = c.teacher_id and s.status in ('submitted', 'graded')), '[]'::jsonb));
end $$;

-- Lista de aulas publicadas (mesma assinatura de 20261208120000): o link da aula agora segue o
-- horário local do professor (antes: current_date do banco, em UTC, que escondia o link durante
-- aulas noturnas no Brasil). O rollback restaura o corpo original.
create or replace function public.student_portal_lessons()
returns table (event_id uuid, lesson_date date, start_time time, end_time time, status text,
               delivery_mode text, location_link text, class_name text, title text, summary text,
               objectives text, content_covered text, homework text, materials jsonb, published_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare c record; v_now timestamp;
begin
  select * into c from public.bloom_student_context();
  v_now := public.bloom_student_local_now(c.teacher_id);
  return query
  select e.id, e.date, e.start_time, e.end_time, e.status, e.delivery_mode,
         case when v_now < public.bloom_student_lesson_end(e.date, e.start_time, e.end_time)
                   and coalesce(e.status, '') not in ('Cancelled', 'Canceled') then e.location_link end,
         cl.name, p.title, p.summary, p.objectives, p.content_covered, p.homework, p.materials, p.published_at
    from public.student_lesson_publications p
    join public.calendar_events e on e.id = p.event_id and e.teacher_id = c.teacher_id
    left join public.classes cl on cl.id = e.class_id
   where p.published and p.teacher_id = c.teacher_id
     and ((e.class_id is null and e.student_id = c.student_id)
          or (e.class_id is not null and exists (
                select 1 from public.class_members m
                 where m.class_id = e.class_id and m.student_id = c.student_id
                   and e.date >= m.joined_at and (m.left_at is null or e.date <= m.left_at))))
   order by e.date desc, e.start_time desc;
end $$;

-- 7. RPC do professor: acompanhamento por aluno ---------------------------------------------
create or replace function public.student_portal_teacher_progress(p_student uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_me uuid := auth.uid(); v_events uuid[]; v_ids uuid[]; v_games uuid[]; v_now timestamp;
begin
  if v_me is null or public.bloom_is_student() then raise exception 'not_allowed' using errcode = '42501'; end if;
  v_now := public.bloom_student_local_now(v_me);
  if not exists (select 1 from public.students s where s.id = p_student and s.teacher_id = v_me) then
    raise exception 'student_not_found' using errcode = '42501';
  end if;
  select coalesce(array_agg(x), '{}') into v_events from public.bloom_student_visible_events(p_student, v_me) x;
  select coalesce(array_agg(x), '{}') into v_ids from public.bloom_student_visible_activities(p_student, v_me) x;
  select coalesce(array_agg(x), '{}') into v_games from public.bloom_student_visible_games(p_student, v_me) x;
  return jsonb_build_object(
    'attendance', (select jsonb_build_object(
                     'present', count(*) filter (where r.status = 'present'), 'late', count(*) filter (where r.status = 'late'),
                     'absent', count(*) filter (where r.status = 'absent'), 'excused', count(*) filter (where r.status = 'excused'))
                     from public.attendance_records r where r.student_id = p_student and r.teacher_id = v_me),
    'lessons_published', cardinality(v_events),
    'lessons_held', (select count(*) from public.calendar_events e left join public.lesson_plans lp on lp.event_id = e.id
                      where e.id = any(v_events) and public.bloom_student_lesson_state(e.status, e.date, e.start_time, e.end_time, lp.completed, v_now) = 'held'),
    'activities', jsonb_build_object(
      'assigned', cardinality(v_ids),
      'submitted', (select count(*) from public.student_activity_submissions s where s.student_id = p_student and s.activity_id = any(v_ids) and s.status in ('submitted', 'graded')),
      'graded', (select count(*) from public.student_activity_submissions s where s.student_id = p_student and s.activity_id = any(v_ids) and s.status = 'graded'),
      'released', (select count(*) from public.student_activity_submissions s where s.student_id = p_student and s.activity_id = any(v_ids) and s.feedback_released)),
    'games', jsonb_build_object(
      'available', cardinality(v_games),
      'played', (select count(distinct t.game_id) from public.student_game_attempts t where t.student_id = p_student and t.teacher_id = v_me and t.status = 'completed'),
      'attempts', (select count(*) from public.student_game_attempts t where t.student_id = p_student and t.teacher_id = v_me and t.status = 'completed'),
      'results', coalesce((select jsonb_agg(jsonb_build_object('game_id', g.id, 'title', g.title, 'game_type', g.game_type,
                                   'show_answers', coalesce((g.settings ->> 'show_answers')::boolean, false)) || r.st
                                   order by r.st ->> 'last_at' desc)
                             from public.student_games g
                             cross join lateral (select public.bloom_student_game_stats(g.id, p_student) as st) r
                            where g.teacher_id = v_me and (r.st ->> 'attempts')::int > 0), '[]'::jsonb)),
    'materials', jsonb_build_object(
      'available', (select count(*) from public.bloom_student_visible_library(p_student, v_me)),
      'viewed', (select count(*) from public.student_library_views v where v.student_id = p_student and v.teacher_id = v_me)),
    'plans', coalesce((select jsonb_agg(jsonb_build_object('plan_id', pl.id, 'title', pl.title, 'status', pl.status,
                                'lessons_published', (select count(*) from public.bloom_student_plan_events(pl.id) pe where pe.event_id = any(v_events)),
                                'lessons_held', (select count(*) from public.bloom_student_plan_events(pl.id) pe
                                                   join public.calendar_events e on e.id = pe.event_id left join public.lesson_plans lp on lp.event_id = e.id
                                                  where pe.event_id = any(v_events) and public.bloom_student_lesson_state(e.status, e.date, e.start_time, e.end_time, lp.completed, v_now) = 'held'))
                                order by pl.created_at)
                         from public.student_learning_plans pl
                        where pl.teacher_id = v_me
                          and (pl.student_id = p_student or (pl.class_id is not null and exists (
                                 select 1 from public.class_members m where m.class_id = pl.class_id and m.student_id = p_student)))), '[]'::jsonb));
end $$;

-- 8. Permissões de execução e allowlist do papel do aluno -----------------------------------
do $$
declare f text;
begin
  -- Funções internas: ninguém executa pela API.
  foreach f in array array[
    'public.bloom_student_visible_events(uuid, uuid)', 'public.bloom_student_visible_library(uuid, uuid)',
    'public.bloom_student_visible_games(uuid, uuid)', 'public.bloom_student_visible_plans(uuid, uuid)',
    'public.bloom_student_plan_events(uuid)', 'public.bloom_student_attendance(uuid, uuid)',
    'public.bloom_student_lesson_summary(uuid, uuid, uuid, timestamp)', 'public.bloom_student_attempt_result(uuid)',
    'public.bloom_student_local_now(uuid)', 'public.bloom_student_game_stats(uuid, uuid)',
    'public.bloom_student_game_publish_error(text, text, jsonb)',
    'public.bloom_student_game_build(text, text, jsonb, jsonb)', 'public.bloom_student_token()',
    'public.bloom_student_shuffle(jsonb)', 'public.bloom_student_plan_guard()', 'public.bloom_student_link_guard()',
    'public.bloom_student_game_set_guard()', 'public.bloom_student_game_guard()', 'public.bloom_student_game_delete_guard()',
    'public.bloom_student_game_assignment_guard()', 'public.bloom_student_visible_activities(uuid, uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, bloom_student', f);
  end loop;
  -- Usadas em CHECK (quem grava precisa executar).
  foreach f in array array['public.bloom_student_valid_game_items(text, jsonb)', 'public.bloom_student_valid_game_settings(jsonb)',
                           'public.bloom_student_game_compatible(text, text)',
                           'public.bloom_student_lesson_state(text, date, time, time, boolean, timestamp)',
                           'public.bloom_student_lesson_end(date, time, time)', 'public.bloom_student_norm(text)'] loop
    execute format('revoke all on function %s from public, anon, bloom_student', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
  execute 'revoke all on function public.student_portal_teacher_progress(uuid) from public, anon, bloom_student';
  execute 'grant execute on function public.student_portal_teacher_progress(uuid) to authenticated, service_role';
end $$;

-- Allowlist: as 8 RPCs originais + as do ecossistema (substitui a versão de 20261208120000).
create or replace function public.bloom_student_rpcs()
returns setof regprocedure language sql stable set search_path = '' as $$
  select unnest(array[
    'public.student_portal_me()', 'public.student_portal_lessons()', 'public.student_portal_activities()',
    'public.student_portal_activity(uuid)', 'public.student_portal_save_answers(uuid, jsonb)',
    'public.student_portal_submit(uuid, jsonb)', 'public.student_portal_library()',
    'public.student_portal_progress()',
    'public.student_portal_plans()', 'public.student_portal_plan(uuid)', 'public.student_portal_lesson(uuid)',
    'public.student_portal_library_items()', 'public.student_portal_library_open(uuid)',
    'public.student_portal_library_mark(uuid, boolean, boolean)', 'public.student_portal_folders()',
    'public.student_portal_folder_save(uuid, text)', 'public.student_portal_folder_delete(uuid)',
    'public.student_portal_folder_item(uuid, uuid, boolean)', 'public.student_portal_games()',
    'public.student_portal_game(uuid)', 'public.student_portal_game_start(uuid)',
    'public.student_portal_game_answer(uuid, text, jsonb)', 'public.student_portal_game_finish(uuid)',
    'public.student_portal_game_attempt(uuid)']::regprocedure[])
$$;
revoke all on function public.bloom_student_rpcs() from public, anon, authenticated;

do $$
declare f text;
begin
  foreach f in array array(select x::text from public.bloom_student_rpcs() x) loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to bloom_student', f);
  end loop;
end $$;

-- 9. Isolamento do aluno e bloqueio por assinatura ------------------------------------------
-- Tabelas que o aluno grava (sempre por RPC): fora do gatilho de bloqueio de gravação de aluno.
create or replace function public.bloom_student_write_allowed_tables()
returns setof text language sql immutable set search_path = '' as $$
  select unnest(array['student_activity_submissions', 'student_game_attempts', 'student_library_saves',
                      'student_library_folders', 'student_library_folder_items', 'student_library_views'])
$$;
revoke all on function public.bloom_student_write_allowed_tables() from public, anon, bloom_student;

do $$
declare t text;
begin
  foreach t in array array['student_learning_plans', 'student_lesson_links', 'student_game_sets', 'student_games',
                           'student_game_assignments', 'student_game_attempts', 'student_library_saves',
                           'student_library_folders', 'student_library_folder_items', 'student_library_views'] loop
    perform public.bloom_student_isolate(('public.' || t)::regclass);
  end loop;
end $$;

-- Conteúdo do professor: protegido. Dados do aluno (gravados por RPC, sem assinatura própria): isentos.
do $$
begin
  if to_regclass('public.bloom_write_gate_exemptions') is not null then
    insert into public.bloom_write_gate_exemptions (table_name, reason) values
      ('student_game_attempts', 'tentativas do aluno (papel bloom_student, sem assinatura), gravadas só por RPC'),
      ('student_library_saves', 'biblioteca pessoal do aluno (referências), gravada só por RPC'),
      ('student_library_folders', 'pastas pessoais do aluno, gravadas só por RPC'),
      ('student_library_folder_items', 'itens das pastas pessoais do aluno, gravados só por RPC'),
      ('student_library_views', 'histórico de acesso do aluno, gravado só por RPC')
    on conflict (table_name) do nothing;
  end if;
  if to_regprocedure('public.bloom_write_gate_protect(regclass)') is not null then
    perform public.bloom_write_gate_protect('public.student_learning_plans');
    perform public.bloom_write_gate_protect('public.student_lesson_links');
    perform public.bloom_write_gate_protect('public.student_game_sets');
    perform public.bloom_write_gate_protect('public.student_games');
    perform public.bloom_write_gate_protect('public.student_game_assignments');
  end if;
end $$;

select count(*) as funcoes_ajustadas from public.bloom_student_lock_functions();

-- 10. Conferência final -----------------------------------------------------------------------
do $$
declare v_bad text;
begin
  select string_agg(table_name || '=' || status, ', ') into v_bad
    from public.bloom_student_isolation_status() where status <> 'ok';
  if v_bad is not null then raise exception 'Ecossistema: isolamento incompleto: %', v_bad; end if;
  select string_agg(kind || ' ' || object_name, ', ') into v_bad from public.bloom_student_exposure();
  if v_bad is not null then raise exception 'Ecossistema: o papel do aluno ainda alcança: %', v_bad; end if;
  if to_regprocedure('public.bloom_write_gate_unclassified()') is not null then
    select string_agg(table_name, ', ') into v_bad from public.bloom_write_gate_unclassified() where table_name like 'student%';
    if v_bad is not null then raise exception 'Ecossistema: tabelas sem classificação no bloqueio por assinatura: %', v_bad; end if;
  end if;
end $$;

commit;
