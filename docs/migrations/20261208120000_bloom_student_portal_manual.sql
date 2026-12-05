-- =========================================================================================
-- BLOOM STUDENT (MVP) — Portal do aluno                                     20261208120000
-- Nome sugerido no SQL Editor: "Bloom Student — portal do aluno (MVP)"
--
-- Aplicação MANUAL. Revisar antes. Idempotente (pode ser reexecutada). Rollback completo:
-- 20261208120000_bloom_student_portal_rollback.sql. Verificação somente leitura:
-- 20261208120000_bloom_student_portal_verify.sql. Ordem: aplicar DEPOIS do bloqueio de
-- gravações (20261207120000), se ele já estiver em produção; sem ele a classificação é pulada.
--
-- O módulo nasce DESLIGADO: student_portal_settings.enabled = false. Com ele desligado, só
-- super_admin consegue emitir acessos (piloto controlado). Nenhum dado existente é alterado.
--
-- IDENTIDADE DO ALUNO (decisão de arquitetura)
--   * Cada aluno ativado é um usuário do Supabase Auth criado SOMENTE pelo backend (service
--     role), depois de apresentar um código individual de uso único emitido pelo professor.
--     Não existe cadastro público. O código tem ~244 bits aleatórios; só o sha256 fica salvo.
--   * O aluno é marcado por DOIS sinais gravados só pelo backend (service role): o papel do Auth
--     role = 'bloom_student' (claim "role" do JWT → papel Postgres usado pelo PostgREST) e
--     app_metadata.bloom_account = 'student'. O aluno não altera nenhum dos dois. A ativação só
--     conclui se auth.users.role = 'bloom_student' (senão o backend apaga o usuário).
--   * Cobrança/papéis: um auth.users novo dispararia a criação de perfil de professor,
--     teacher_subscriptions (plano free) e user_roles 'teacher'. O GoTrue grava app_metadata
--     depois do INSERT em auth.users, então o sinal usado na criação é uma RESERVA de curta
--     duração (student_portal_accounts.provisioning_until) gravada pelo backend para aquele
--     e-mail logo antes de criar o usuário. Guardas BEFORE INSERT em profiles,
--     teacher_subscriptions, user_roles e em toda tabela que os gatilhos de auth.users gravam
--     descartam a linha quando o usuário é aluno (ou está reservado). Assim o aluno nunca vira
--     professor, não ganha plano, não conta como conta de professor e não aparece em painéis.
--   * Verificação fail-closed: a ativação só termina se o usuário não tiver NENHUMA linha em
--     tabelas de public ligada ao seu id (bloom_student_footprint). Senão o backend apaga o
--     usuário criado e a ativação falha.
--
-- ISOLAMENTO (camadas, todas no banco)
--   1. PAPEL PRÓPRIO: o aluno não usa o papel "authenticated" dos professores. O backend cria a
--      conta com role = 'bloom_student' (claim "role" do JWT); o PostgREST executa as chamadas
--      do aluno como o papel Postgres bloom_student (NOLOGIN, sem herança, sem atributos), que
--      não tem NENHUM privilégio em tabelas, views ou sequências e só executa as 8 RPCs
--      student_portal_* do aluno. Tudo que o Teacher's Hub concede a "authenticated" (tabelas,
--      RPCs de diretório, comunidade, Workspace, financeiro, cobrança, admin) fica fora do alcance.
--      Storage e Realtime também recusam o papel (não têm permissão nele).
--   2. RPCs SECURITY DEFINER de public executáveis por PUBLIC (o padrão do Postgres) são
--      convertidas em concessões explícitas aos papéis já existentes (anon, authenticated,
--      service_role e papéis internos do Supabase): para eles nada muda, mas bloom_student deixa
--      de executá-las. A lista original fica em bloom_student_public_execute_backup (rollback).
--      Novas funções: public.bloom_student_lock_functions() aplica a mesma regra.
--   3. Política RESTRICTIVE "bloom_student_deny" em todas as tabelas de public (exceto as do
--      Workspace, que têm pré-checagem própria) e em storage.objects, e gatilho BEFORE … FOR EACH
--      STATEMENT "bloom_student_write_block" (exceto student_activity_submissions): segunda
--      barreira caso um JWT de aluno chegue com o papel authenticated.
--   4. O aluno só lê pelas RPCs student_portal_* (SECURITY DEFINER), que exigem JWT de aluno
--      (role e app_metadata) e conta ATIVA a cada chamada, projetam só campos publicados para ele
--      e nunca devolvem gabarito antes da liberação do feedback.
--   Conferência final: a migration ABORTA se bloom_student puder ler qualquer tabela/view de
--   public ou storage, ou executar qualquer função SECURITY DEFINER de public fora das 8 RPCs.
-- =========================================================================================
begin;

-- 0. Pré-checagens -------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.students') is null or to_regclass('public.calendar_events') is null
     or to_regclass('public.classes') is null or to_regclass('public.class_members') is null
     or to_regclass('public.profiles') is null or to_regclass('public.teacher_subscriptions') is null
     or to_regclass('public.user_roles') is null or to_regclass('auth.users') is null then
    raise exception 'Bloom Student: tabelas esperadas ausentes (students, calendar_events, classes, class_members, profiles, teacher_subscriptions, user_roles, auth.users)';
  end if;
  if to_regprocedure('public.has_role(uuid, public.app_role)') is null then
    raise exception 'Bloom Student: public.has_role(uuid, app_role) ausente';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = 'raw_app_meta_data')
     or not exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = 'email')
     or not exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = 'created_at') then
    raise exception 'Bloom Student: auth.users sem raw_app_meta_data/email/created_at';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = 'role') then
    raise exception 'Bloom Student: auth.users sem a coluna role (claim role do JWT)';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticator') then
    raise exception 'Bloom Student: papel authenticator (PostgREST) ausente';
  end if;
  -- Supabase hospedado: o supautils só permite "GRANT <papel> TO authenticator" (papel reservado)
  -- a quem tem os privilégios do papel privilegiado (supabase_privileged_role, do qual o postgres
  -- é membro nas imagens atuais). Sem isso, aborta aqui com mensagem clara, antes de alterar algo.
  if nullif(current_setting('supautils.privileged_role', true), '') is not null
     and not exists (select 1 from pg_roles r where r.rolname = current_setting('supautils.privileged_role', true)
                       and pg_has_role(current_user, r.oid, 'USAGE')) then
    raise exception 'Bloom Student: % não tem os privilégios de % (supautils); não poderá conceder bloom_student ao authenticator. Rode no SQL Editor como postgres ou atualize o projeto antes de aplicar',
      current_user, current_setting('supautils.privileged_role', true);
  end if;
  if not (select rolsuper or rolcreaterole from pg_roles where rolname = current_user) then
    raise exception 'Bloom Student: % precisa de CREATEROLE para criar o papel bloom_student', current_user;
  end if;
  -- Se o papel já existir, precisa ser exatamente o esperado: sem atributos e sem herdar outro papel.
  if exists (select 1 from pg_roles r where r.rolname = 'bloom_student'
               and (r.rolsuper or r.rolcreaterole or r.rolcreatedb or r.rolcanlogin or r.rolreplication or r.rolbypassrls
                    or exists (select 1 from pg_auth_members m where m.member = r.oid))) then
    raise exception 'Bloom Student: o papel bloom_student já existe com atributos ou herança; revisar antes de aplicar';
  end if;
end $$;

-- Gatilhos de auth.users: só são aceitos corpos estáticos que gravem em public. Qualquer SQL
-- dinâmico ou escrita fora de public aborta (não dá para provar que o aluno ficaria isolado).
do $$
declare r record;
begin
  for r in
    select t.tgname, p.oid as fn, p.prosrc
      from pg_trigger t join pg_proc p on p.oid = t.tgfoid
     where t.tgrelid = 'auth.users'::regclass and not t.tgisinternal
  loop
    if r.prosrc ~* '\mexecute\M' then
      raise exception 'Bloom Student: o gatilho % em auth.users usa SQL dinâmico; revisar antes de aplicar', r.tgname;
    end if;
    if exists (
      select 1 from regexp_matches(r.prosrc, 'insert\s+into\s+("?[a-z_][a-z0-9_]*"?\s*\.\s*)?"?([a-z_][a-z0-9_]*)"?', 'gi') m
       where m[1] is not null and lower(replace(replace(m[1], '"', ''), ' ', '')) <> 'public.'
    ) then
      raise exception 'Bloom Student: o gatilho % em auth.users grava fora de public; revisar antes de aplicar', r.tgname;
    end if;
  end loop;
end $$;

-- 1. Papel do aluno e funções base ---------------------------------------------------------
-- Papel Postgres do aluno: NOLOGIN (só o PostgREST troca para ele, a partir do claim "role"),
-- sem atributos, sem herdar outro papel e sem privilégios além dos concedidos abaixo.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'bloom_student') then
    create role bloom_student nologin noinherit;
  end if;
end $$;
-- Postgres 16+: quem cria o papel (CREATEROLE) recebe ADMIN OPTION nele automaticamente, o que
-- permite esta concessão; o supautils exige ainda o papel privilegiado (conferido acima).
do $$
begin
  grant bloom_student to authenticator;
exception when insufficient_privilege then
  raise exception 'Bloom Student: sem permissão para "grant bloom_student to authenticator" (%). Nada foi alterado.', sqlerrm;
end $$;
grant usage on schema public to bloom_student;

-- Aluno = claim role 'bloom_student', app_metadata.bloom_account = 'student' (só o service role
-- grava os dois) ou sessão no papel bloom_student. Qualquer um dos sinais basta para negar.
create or replace function public.bloom_is_student()
returns boolean language sql stable set search_path = '' as $$
  select coalesce(c ->> 'role', '') = 'bloom_student'
      or coalesce(c -> 'app_metadata' ->> 'bloom_account', '') = 'student'
      or coalesce(current_setting('role', true), '') = 'bloom_student'
    from (select nullif(current_setting('request.jwt.claims', true), '')::jsonb as c) x
$$;
revoke all on function public.bloom_is_student() from public;
grant execute on function public.bloom_is_student() to anon, authenticated, service_role;

-- Funções SECURITY DEFINER cuja execução por PUBLIC foi trocada por concessões explícitas
-- (bloom_student_lock_functions). O rollback devolve o EXECUTE a PUBLIC a partir desta lista.
create table if not exists public.bloom_student_public_execute_backup (
  function_signature text primary key,
  revoked_at timestamptz not null default now()
);
alter table public.bloom_student_public_execute_backup enable row level security;
revoke all on public.bloom_student_public_execute_backup from public, anon, authenticated;

-- 2. Tabelas ---------------------------------------------------------------------------------
create table if not exists public.student_portal_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into public.student_portal_settings (id) values (true) on conflict (id) do nothing;

create table if not exists public.student_portal_accounts (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  student_id uuid not null unique references public.students(id) on delete cascade,
  email text not null,
  user_id uuid unique references auth.users(id) on delete set null,
  status text not null default 'invited' check (status in ('invited', 'active', 'disabled')),
  code_hash text unique check (code_hash is null or code_hash ~ '^[0-9a-f]{64}$'),
  code_purpose text check (code_purpose in ('activate', 'reset')),
  code_expires_at timestamptz,
  provisioning_until timestamptz,
  last_code_issued_at timestamptz,
  activated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint student_portal_accounts_email_ck check (
    email = lower(btrim(email)) and length(email) <= 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  constraint student_portal_accounts_code_ck check (
    (code_hash is null and code_purpose is null and code_expires_at is null)
    or (code_hash is not null and code_purpose is not null and code_expires_at is not null))
);
create unique index if not exists student_portal_accounts_email_uq on public.student_portal_accounts (email);
create index if not exists student_portal_accounts_teacher_idx on public.student_portal_accounts (teacher_id);

-- Lição publicada para o aluno: cópia escolhida pelo professor (notas privadas não entram).
create table if not exists public.student_lesson_publications (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  event_id uuid not null unique references public.calendar_events(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 200),
  summary text check (length(summary) <= 4000),
  objectives text check (length(objectives) <= 4000),
  content_covered text check (length(content_covered) <= 8000),
  homework text check (length(homework) <= 4000),
  materials jsonb not null default '[]'::jsonb,
  origin text not null default 'manual' check (origin in ('manual', 'lesson_plan', 'template', 'library', 'ai')),
  published boolean not null default false,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists student_lesson_publications_teacher_idx on public.student_lesson_publications (teacher_id);

create table if not exists public.student_activities (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 200),
  instructions text check (length(instructions) <= 8000),
  origin text not null default 'manual' check (origin in ('manual', 'template', 'library', 'ai')),
  origin_ref text check (length(origin_ref) <= 200),
  status text not null default 'draft' check (status in ('draft', 'published', 'unpublished')),
  due_at timestamptz,
  auto_release boolean not null default false,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists student_activities_teacher_idx on public.student_activities (teacher_id, status);

create table if not exists public.student_activity_questions (
  id uuid primary key default gen_random_uuid(),
  activity_id uuid not null references public.student_activities(id) on delete cascade,
  teacher_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  position integer not null default 0,
  kind text not null check (kind in ('multiple_choice', 'true_false', 'short_text', 'open', 'external_link')),
  prompt text not null check (length(btrim(prompt)) between 1 and 4000),
  options jsonb,
  answer_key jsonb,
  url text,
  points numeric(6,2) not null default 1 check (points >= 0 and points <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists student_activity_questions_activity_idx on public.student_activity_questions (activity_id, position);

create table if not exists public.student_activity_assignments (
  id uuid primary key default gen_random_uuid(),
  activity_id uuid not null references public.student_activities(id) on delete cascade,
  teacher_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  student_id uuid references public.students(id) on delete cascade,
  class_id uuid references public.classes(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint student_activity_assignments_target_ck check ((student_id is null) <> (class_id is null))
);
create unique index if not exists student_activity_assignments_student_uq on public.student_activity_assignments (activity_id, student_id) where student_id is not null;
create unique index if not exists student_activity_assignments_class_uq on public.student_activity_assignments (activity_id, class_id) where class_id is not null;
create index if not exists student_activity_assignments_student_idx on public.student_activity_assignments (student_id);
create index if not exists student_activity_assignments_class_idx on public.student_activity_assignments (class_id);

create table if not exists public.student_activity_submissions (
  id uuid primary key default gen_random_uuid(),
  activity_id uuid not null references public.student_activities(id) on delete cascade,
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  status text not null default 'in_progress' check (status in ('in_progress', 'submitted', 'graded')),
  answers jsonb not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object'),
  question_results jsonb not null default '{}'::jsonb,
  manual_scores jsonb not null default '{}'::jsonb,
  auto_score numeric(8,2),
  score numeric(8,2),
  max_score numeric(8,2),
  feedback text check (length(feedback) <= 8000),
  feedback_released boolean not null default false,
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  graded_at timestamptz,
  released_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint student_activity_submissions_uq unique (activity_id, student_id),
  constraint student_activity_submissions_release_ck check (not feedback_released or status = 'graded')
);
create index if not exists student_activity_submissions_teacher_idx on public.student_activity_submissions (teacher_id, status);
create index if not exists student_activity_submissions_student_idx on public.student_activity_submissions (student_id);

create table if not exists public.student_library_items (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 200),
  description text check (length(description) <= 4000),
  category text not null check (category in ('reading', 'listening', 'vocabulary', 'grammar', 'games', 'videos', 'useful_links')),
  content_type text not null default 'link' check (content_type in ('link', 'text')),
  url text,
  body_text text check (length(body_text) <= 20000),
  cefr_level text check (cefr_level in ('A1', 'A2', 'B1', 'B2', 'C1', 'C2')),
  age_range text check (age_range in ('kids', 'teens', 'adults', 'all')),
  skills text[] not null default '{}' check (skills <@ array['reading', 'listening', 'speaking', 'writing', 'vocabulary', 'grammar']::text[]),
  topic text check (length(topic) <= 120),
  language text check (length(language) <= 60),
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  audience text not null default 'assigned' check (audience in ('assigned', 'all_my_students')),
  origin text not null default 'manual' check (origin in ('manual', 'template', 'library', 'ai')),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint student_library_items_content_ck check (
    (content_type = 'link' and url is not null) or (content_type = 'text' and body_text is not null and length(btrim(body_text)) > 0))
);
create index if not exists student_library_items_teacher_idx on public.student_library_items (teacher_id, status);

create table if not exists public.student_library_assignments (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.student_library_items(id) on delete cascade,
  teacher_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  student_id uuid references public.students(id) on delete cascade,
  class_id uuid references public.classes(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint student_library_assignments_target_ck check ((student_id is null) <> (class_id is null))
);
create unique index if not exists student_library_assignments_student_uq on public.student_library_assignments (item_id, student_id) where student_id is not null;
create unique index if not exists student_library_assignments_class_uq on public.student_library_assignments (item_id, class_id) where class_id is not null;

-- 3. Validações (gatilhos, valem também para funções SECURITY DEFINER) ---------------------
create or replace function public.bloom_student_safe_url(p_url text)
returns boolean language sql immutable set search_path = '' as $$
  select p_url is not null and length(p_url) <= 2000 and p_url ~* '^https?://[^[:space:]<>"]+$'
$$;

create or replace function public.bloom_student_valid_materials(p jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select jsonb_typeof(p) = 'array' and jsonb_array_length(p) <= 30
     and not exists (
       select 1 from jsonb_array_elements(p) m
        where jsonb_typeof(m) <> 'object'
           or length(coalesce(m ->> 'title', '')) not between 1 and 200
           or not public.bloom_student_safe_url(m ->> 'url'))
$$;

-- Formato da questão por tipo. answer_key nunca sai pelas RPCs do aluno antes da liberação.
create or replace function public.bloom_student_valid_question(p_kind text, p_options jsonb, p_key jsonb, p_url text)
returns boolean language sql immutable set search_path = '' as $$
  select case p_kind
    when 'multiple_choice' then
      jsonb_typeof(p_options) = 'array' and jsonb_array_length(p_options) between 2 and 8
      and not exists (select 1 from jsonb_array_elements(p_options) o
                       where jsonb_typeof(o) <> 'string' or length(btrim(o #>> '{}')) not between 1 and 500)
      and jsonb_typeof(p_key -> 'index') = 'number'
      and (p_key ->> 'index') ~ '^[0-9]+$' and (p_key ->> 'index')::int < jsonb_array_length(p_options)
    when 'true_false' then p_options is null and jsonb_typeof(p_key -> 'value') = 'boolean'
    when 'short_text' then
      p_options is null and jsonb_typeof(p_key -> 'accepted') = 'array'
      and jsonb_array_length(p_key -> 'accepted') between 1 and 20
      and not exists (select 1 from jsonb_array_elements(p_key -> 'accepted') a
                       where jsonb_typeof(a) <> 'string' or length(btrim(a #>> '{}')) not between 1 and 300)
    when 'open' then p_options is null and p_key is null
    when 'external_link' then p_options is null and p_key is null and public.bloom_student_safe_url(p_url)
    else false end
$$;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'student_lesson_publications_materials_ck') then
    alter table public.student_lesson_publications add constraint student_lesson_publications_materials_ck
      check (public.bloom_student_valid_materials(materials));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'student_activity_questions_shape_ck') then
    alter table public.student_activity_questions add constraint student_activity_questions_shape_ck
      check (public.bloom_student_valid_question(kind, options, answer_key, url));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'student_library_items_url_ck') then
    alter table public.student_library_items add constraint student_library_items_url_ck
      check (url is null or public.bloom_student_safe_url(url));
  end if;
end $$;

create or replace function public.bloom_student_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- Publicação: o evento precisa ser do mesmo professor.
create or replace function public.bloom_student_publication_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.calendar_events e where e.id = new.event_id and e.teacher_id = new.teacher_id) then
    raise exception 'event_not_found' using errcode = '42501';
  end if;
  if new.published and (tg_op = 'INSERT' or not old.published) then new.published_at := now(); end if;
  if not new.published then new.published_at := null; end if;
  return new;
end $$;

-- Atividade: conteúdo só muda em rascunho; transições de estado controladas.
create or replace function public.bloom_student_activity_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_has_submissions boolean;
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then raise exception 'activity_must_start_as_draft' using errcode = '22023'; end if;
    return new;
  end if;
  if new.teacher_id <> old.teacher_id then raise exception 'activity_owner_locked' using errcode = '42501'; end if;
  if old.status <> 'draft' and (new.title, new.instructions, new.origin, new.origin_ref, new.auto_release)
       is distinct from (old.title, old.instructions, old.origin, old.origin_ref, old.auto_release) then
    raise exception 'activity_locked' using errcode = '42501';
  end if;
  if new.status <> old.status then
    if new.status = 'published' then
      if not exists (select 1 from public.student_activity_questions q where q.activity_id = new.id) then
        raise exception 'activity_without_questions' using errcode = '22023';
      end if;
      new.published_at := coalesce(old.published_at, now());
    elsif new.status = 'draft' then
      select exists (select 1 from public.student_activity_submissions s where s.activity_id = new.id) into v_has_submissions;
      if v_has_submissions then raise exception 'activity_has_submissions' using errcode = '42501'; end if;
    elsif new.status = 'unpublished' and old.status <> 'published' then
      raise exception 'activity_invalid_transition' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;

create or replace function public.bloom_student_activity_delete_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- Exclusão em cascata (professor/aluno removido) não é bloqueada: só a exclusão direta.
  if pg_trigger_depth() > 1 then return old; end if;
  if exists (select 1 from public.student_activity_submissions s where s.activity_id = old.id) then
    raise exception 'activity_has_submissions' using errcode = '42501';
  end if;
  return old;
end $$;

-- Questões: só em atividade rascunho do mesmo professor.
create or replace function public.bloom_student_question_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_activity uuid := coalesce(new.activity_id, old.activity_id); v_status text; v_teacher uuid;
begin
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then return old; end if;  -- cascata
  if tg_op = 'UPDATE' and new.activity_id <> old.activity_id then raise exception 'question_activity_locked' using errcode = '42501'; end if;
  select a.status, a.teacher_id into v_status, v_teacher from public.student_activities a where a.id = v_activity;
  if v_status is null then
    return coalesce(new, old);  -- atividade sendo excluída em cascata
  end if;
  if tg_op <> 'DELETE' and new.teacher_id <> v_teacher then raise exception 'question_owner_mismatch' using errcode = '42501'; end if;
  if v_status <> 'draft' then raise exception 'activity_locked' using errcode = '42501'; end if;
  return coalesce(new, old);
end $$;

-- Atribuições (atividade e biblioteca): alvo precisa ser do mesmo professor.
create or replace function public.bloom_student_assignment_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_parent_teacher uuid;
begin
  if tg_table_name = 'student_activity_assignments' then
    select a.teacher_id into v_parent_teacher from public.student_activities a where a.id = new.activity_id;
  else
    select i.teacher_id into v_parent_teacher from public.student_library_items i where i.id = new.item_id;
  end if;
  if v_parent_teacher is distinct from new.teacher_id then raise exception 'assignment_owner_mismatch' using errcode = '42501'; end if;
  if new.student_id is not null and not exists (
       select 1 from public.students s where s.id = new.student_id and s.teacher_id = new.teacher_id) then
    raise exception 'student_not_found' using errcode = '42501';
  end if;
  if new.class_id is not null and not exists (
       select 1 from public.classes c where c.id = new.class_id and c.teacher_id = new.teacher_id) then
    raise exception 'class_not_found' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function public.bloom_student_library_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.teacher_id <> old.teacher_id then raise exception 'library_owner_locked' using errcode = '42501'; end if;
  if new.status = 'published' and (tg_op = 'INSERT' or old.status <> 'published') then new.published_at := now(); end if;
  return new;
end $$;

drop trigger if exists bloom_student_touch on public.student_portal_accounts;
create trigger bloom_student_touch before update on public.student_portal_accounts for each row execute function public.bloom_student_touch();
drop trigger if exists bloom_student_touch on public.student_lesson_publications;
create trigger bloom_student_touch before update on public.student_lesson_publications for each row execute function public.bloom_student_touch();
drop trigger if exists bloom_student_touch on public.student_activities;
create trigger bloom_student_touch before update on public.student_activities for each row execute function public.bloom_student_touch();
drop trigger if exists bloom_student_touch on public.student_activity_questions;
create trigger bloom_student_touch before update on public.student_activity_questions for each row execute function public.bloom_student_touch();
drop trigger if exists bloom_student_touch on public.student_activity_submissions;
create trigger bloom_student_touch before update on public.student_activity_submissions for each row execute function public.bloom_student_touch();
drop trigger if exists bloom_student_touch on public.student_library_items;
create trigger bloom_student_touch before update on public.student_library_items for each row execute function public.bloom_student_touch();

drop trigger if exists bloom_student_publication_guard on public.student_lesson_publications;
create trigger bloom_student_publication_guard before insert or update on public.student_lesson_publications
  for each row execute function public.bloom_student_publication_guard();
drop trigger if exists bloom_student_activity_guard on public.student_activities;
create trigger bloom_student_activity_guard before insert or update on public.student_activities
  for each row execute function public.bloom_student_activity_guard();
drop trigger if exists bloom_student_activity_delete_guard on public.student_activities;
create trigger bloom_student_activity_delete_guard before delete on public.student_activities
  for each row execute function public.bloom_student_activity_delete_guard();
drop trigger if exists bloom_student_question_guard on public.student_activity_questions;
create trigger bloom_student_question_guard before insert or update or delete on public.student_activity_questions
  for each row execute function public.bloom_student_question_guard();
drop trigger if exists bloom_student_assignment_guard on public.student_activity_assignments;
create trigger bloom_student_assignment_guard before insert or update on public.student_activity_assignments
  for each row execute function public.bloom_student_assignment_guard();
drop trigger if exists bloom_student_assignment_guard on public.student_library_assignments;
create trigger bloom_student_assignment_guard before insert or update on public.student_library_assignments
  for each row execute function public.bloom_student_assignment_guard();
drop trigger if exists bloom_student_library_guard on public.student_library_items;
create trigger bloom_student_library_guard before insert or update on public.student_library_items
  for each row execute function public.bloom_student_library_guard();

-- 4. RLS e permissões do professor -----------------------------------------------------------
alter table public.student_portal_settings enable row level security;
alter table public.student_portal_accounts enable row level security;
alter table public.student_lesson_publications enable row level security;
alter table public.student_activities enable row level security;
alter table public.student_activity_questions enable row level security;
alter table public.student_activity_assignments enable row level security;
alter table public.student_activity_submissions enable row level security;
alter table public.student_library_items enable row level security;
alter table public.student_library_assignments enable row level security;

revoke all on public.student_portal_settings, public.student_portal_accounts, public.student_lesson_publications,
  public.student_activities, public.student_activity_questions, public.student_activity_assignments,
  public.student_activity_submissions, public.student_library_items, public.student_library_assignments
  from anon, authenticated;
grant all on public.student_portal_settings, public.student_portal_accounts, public.student_lesson_publications,
  public.student_activities, public.student_activity_questions, public.student_activity_assignments,
  public.student_activity_submissions, public.student_library_items, public.student_library_assignments
  to service_role;

-- Conta do aluno: professor só lê (sem code_hash); tudo muda por RPC.
grant select (id, teacher_id, student_id, email, user_id, status, code_purpose, code_expires_at,
              last_code_issued_at, activated_at, created_at, updated_at)
  on public.student_portal_accounts to authenticated;
drop policy if exists student_portal_accounts_teacher_select on public.student_portal_accounts;
create policy student_portal_accounts_teacher_select on public.student_portal_accounts
  for select to authenticated using (teacher_id = (select auth.uid()));

grant select, insert, update, delete on public.student_lesson_publications, public.student_activities,
  public.student_activity_questions, public.student_activity_assignments,
  public.student_library_items, public.student_library_assignments to authenticated;
-- Envios: professor lê; correção e liberação só pela RPC student_portal_grade_submission.
grant select on public.student_activity_submissions to authenticated;

do $$
declare t text;
begin
  foreach t in array array['student_lesson_publications', 'student_activities', 'student_activity_questions',
                           'student_activity_assignments', 'student_library_items', 'student_library_assignments'] loop
    execute format('drop policy if exists %I on public.%I', t || '_teacher_all', t);
    execute format('create policy %I on public.%I for all to authenticated
                      using (teacher_id = (select auth.uid())) with check (teacher_id = (select auth.uid()))',
                   t || '_teacher_all', t);
  end loop;
end $$;
drop policy if exists student_activity_submissions_teacher_select on public.student_activity_submissions;
create policy student_activity_submissions_teacher_select on public.student_activity_submissions
  for select to authenticated using (teacher_id = (select auth.uid()));

-- 5. Identidade: guardas que impedem o aluno de virar professor ---------------------------
-- true se algum dos ids pertence a um aluno (app_metadata) ou a um e-mail reservado agora
-- pela ativação (o GoTrue grava app_metadata depois do INSERT em auth.users).
create or replace function public.bloom_student_is_student_user(p_ids uuid[])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.users u
     where u.id = any(p_ids)
       and (coalesce(u.raw_app_meta_data ->> 'bloom_account', '') = 'student'
            or coalesce(u.role, '') = 'bloom_student'
            or exists (select 1 from public.student_portal_accounts a
                        where a.email = lower(u.email) and a.user_id is null
                          and a.provisioning_until is not null and a.provisioning_until > now()
                          and u.created_at > now() - interval '15 minutes')))
$$;
revoke all on function public.bloom_student_is_student_user(uuid[]) from public, anon, authenticated;

create or replace function public.bloom_student_identity_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare j jsonb := to_jsonb(new); v_ids uuid[];
begin
  select array_agg((j ->> k)::uuid) into v_ids
    from unnest(array['id', 'user_id', 'teacher_id']) k
   where (j ->> k) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  if v_ids is not null and public.bloom_student_is_student_user(v_ids) then
    return null;  -- linha descartada: aluno não ganha perfil, plano nem papel de professor
  end if;
  return new;
end $$;
revoke all on function public.bloom_student_identity_guard() from public, anon, authenticated;

-- Tabelas guardadas: perfil, plano, papéis e tudo que os gatilhos de auth.users gravam.
create or replace function public.bloom_student_identity_tables()
returns setof regclass language sql stable set search_path = '' as $$
  select distinct c.oid::regclass
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p')
     and (c.relname in ('profiles', 'teacher_subscriptions', 'user_roles')
          or c.relname in (
            select lower(m[2])
              from pg_trigger t join pg_proc p on p.oid = t.tgfoid
              cross join lateral regexp_matches(p.prosrc, 'insert\s+into\s+("?[a-z_][a-z0-9_]*"?\s*\.\s*)?"?([a-z_][a-z0-9_]*)"?', 'gi') m
             where t.tgrelid = 'auth.users'::regclass and not t.tgisinternal))
$$;
revoke all on function public.bloom_student_identity_tables() from public, anon, authenticated;

do $$
declare r regclass;
begin
  for r in select * from public.bloom_student_identity_tables() loop
    if not exists (select 1 from pg_attribute a where a.attrelid = r and a.attnum > 0 and not a.attisdropped
                     and a.attname in ('id', 'user_id', 'teacher_id') and a.atttypid = 'uuid'::regtype) then
      raise exception 'Bloom Student: % (gravada por gatilho de auth.users) não tem coluna uuid id/user_id/teacher_id; revisar', r;
    end if;
    -- "aaa_" faz este gatilho rodar antes dos demais BEFORE INSERT (ordem alfabética).
    execute format('drop trigger if exists aaa_bloom_student_identity_guard on %s', r);
    execute format('create trigger aaa_bloom_student_identity_guard before insert on %s
                      for each row execute function public.bloom_student_identity_guard()', r);
  end loop;
end $$;

-- Rastro do usuário em public: qualquer linha com id/user_id/teacher_id = usuário.
create or replace function public.bloom_student_footprint(p_user uuid)
returns setof text language plpgsql stable security definer set search_path = '' as $$
declare r record; v_found boolean;
begin
  for r in
    select c.oid::regclass as tbl, a.attname as col
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
     where n.nspname = 'public' and c.relkind in ('r', 'p')
       and a.attname in ('id', 'user_id', 'teacher_id') and a.atttypid = 'uuid'::regtype
       and c.relname not in ('student_portal_accounts')
       and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
  loop
    execute format('select exists (select 1 from %s where %I = $1)', r.tbl, r.col) into v_found using p_user;
    if v_found then return next r.tbl::text || '.' || r.col; end if;
  end loop;
end $$;
revoke all on function public.bloom_student_footprint(uuid) from public, anon, authenticated;
grant execute on function public.bloom_student_footprint(uuid) to service_role;

-- 6. Isolamento do aluno ---------------------------------------------------------------------
create or replace function public.bloom_student_write_block()
returns trigger language plpgsql set search_path = '' as $$
begin
  if public.bloom_is_student() then
    raise exception 'STUDENT_WRITE_DENIED' using errcode = '42501', hint = 'student_write_denied';
  end if;
  return null;
end $$;
revoke all on function public.bloom_student_write_block() from public;
grant execute on function public.bloom_student_write_block() to anon, authenticated, service_role;

-- Tabelas onde o aluno grava (sempre por RPC): fora do bloqueio de gravação.
create or replace function public.bloom_student_write_allowed_tables()
returns setof text language sql immutable set search_path = '' as $$
  select unnest(array['student_activity_submissions'])
$$;
-- Tabelas do Workspace têm pré-checagem própria de RESTRICTIVE (20261115180000): ficam sem a
-- política de leitura, mas mantêm o bloqueio de gravação. O aluno não é dono nem participante.
create or replace function public.bloom_student_policy_skipped(p_name text)
returns boolean language sql immutable set search_path = '' as $$
  select p_name like 'workspace\_%'
$$;

create or replace function public.bloom_student_isolate(p_table regclass)
returns void language plpgsql security definer set search_path = '' as $$
declare v_name text; v_schema text;
begin
  select c.relname, n.nspname into v_name, v_schema
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.oid = p_table;
  if v_schema <> 'public' then raise exception 'bloom_student_isolate: só tabelas de public (%)', p_table; end if;
  if exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = p_table and d.deptype = 'e') then
    raise exception 'bloom_student_isolate: % pertence a uma extensão', p_table;
  end if;
  if not public.bloom_student_policy_skipped(v_name) then
    execute format('drop policy if exists bloom_student_deny on %s', p_table);
    execute format('create policy bloom_student_deny on %s as restrictive for all to authenticated
                      using (not (select public.bloom_is_student())) with check (not (select public.bloom_is_student()))', p_table);
  end if;
  execute format('drop trigger if exists bloom_student_write_block on %s', p_table);
  if v_name not in (select public.bloom_student_write_allowed_tables()) then
    execute format('create trigger bloom_student_write_block before insert or update or delete or truncate on %s
                      for each statement execute function public.bloom_student_write_block()', p_table);
  end if;
end $$;
revoke all on function public.bloom_student_isolate(regclass) from public, anon, authenticated;

-- Situação por tabela (verificação). ok | SEM_POLITICA | SEM_BLOQUEIO | RLS_DESLIGADA
create or replace function public.bloom_student_isolation_status()
returns table (table_name text, status text) language sql stable security definer set search_path = '' as $$
  select c.relname::text,
         case
           when not c.relrowsecurity then 'RLS_DESLIGADA'
           when not public.bloom_student_policy_skipped(c.relname)
                and not exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = 'bloom_student_deny' and not p.polpermissive)
             then 'SEM_POLITICA'
           when c.relname not in (select public.bloom_student_write_allowed_tables())
                and not exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'bloom_student_write_block' and not t.tgisinternal)
             then 'SEM_BLOQUEIO'
           else 'ok' end
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
     and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
$$;
revoke all on function public.bloom_student_isolation_status() from public, anon, authenticated;
grant execute on function public.bloom_student_isolation_status() to service_role;

do $$
declare v_bad text;
begin
  select string_agg(c.relname || ' (dono ' || pg_get_userbyid(c.relowner) || ')', ', ') into v_bad
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
     and not pg_has_role(current_user, c.relowner, 'USAGE')
     and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e');
  if v_bad is not null then
    raise exception 'Bloom Student: sem permissão de dono para isolar: %', v_bad;
  end if;
end $$;

do $$
declare r record;
begin
  for r in
    select c.oid::regclass as tbl
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
       and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
  loop
    perform public.bloom_student_isolate(r.tbl);
  end loop;
end $$;

drop policy if exists bloom_student_deny_storage on storage.objects;
create policy bloom_student_deny_storage on storage.objects as restrictive for all to authenticated
  using (not (select public.bloom_is_student())) with check (not (select public.bloom_is_student()));

-- 7. Funções de apoio ------------------------------------------------------------------------
create or replace function public.student_portal_enabled_for(p_teacher uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select s.enabled from public.student_portal_settings s where s.id), false)
      or public.has_role(p_teacher, 'super_admin'::public.app_role)
$$;
revoke all on function public.student_portal_enabled_for(uuid) from public, anon, authenticated;

-- Para a interface do professor: o portal está liberado para mim? (não revela nada além disso)
create or replace function public.student_portal_available()
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and not public.bloom_is_student() and public.student_portal_enabled_for(auth.uid())
$$;

-- Contexto do aluno autenticado: conta ativa ligada ao usuário do JWT de aluno.
create or replace function public.bloom_student_context(out account_id uuid, out student_id uuid, out teacher_id uuid)
language plpgsql stable security definer set search_path = '' as $$
declare v_claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
begin
  -- Exige os dois sinais do JWT de aluno (papel e app_metadata) e conta ativa a cada chamada.
  if auth.uid() is null or coalesce(v_claims ->> 'role', '') <> 'bloom_student'
     or coalesce(v_claims -> 'app_metadata' ->> 'bloom_account', '') <> 'student' then
    raise exception 'student_access_denied' using errcode = '42501';
  end if;
  select a.id, a.student_id, a.teacher_id into account_id, student_id, teacher_id
    from public.student_portal_accounts a
   where a.user_id = auth.uid() and a.status = 'active';
  if account_id is null then raise exception 'student_access_denied' using errcode = '42501'; end if;
end $$;
revoke all on function public.bloom_student_context() from public, anon, authenticated;

-- Atividades visíveis: publicadas e atribuídas ao aluno ou a turma em que ele está ativo.
create or replace function public.bloom_student_visible_activities(p_student uuid, p_teacher uuid)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select a.id from public.student_activities a
   where a.teacher_id = p_teacher and a.status = 'published'
     and exists (
       select 1 from public.student_activity_assignments x
        where x.activity_id = a.id
          and (x.student_id = p_student
               or exists (select 1 from public.class_members m
                           where m.class_id = x.class_id and m.student_id = p_student
                             and m.status = 'active' and m.left_at is null)))
$$;
revoke all on function public.bloom_student_visible_activities(uuid, uuid) from public, anon, authenticated;

-- Correção determinística. Sem efeitos colaterais.
create or replace function public.bloom_student_grade(p_activity uuid, p_answers jsonb, p_manual jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  q record; v_answer jsonb; v_correct boolean; v_points numeric; v_results jsonb := '{}'::jsonb;
  v_auto numeric := 0; v_total numeric := 0; v_max numeric := 0; v_pending boolean := false; v_manual numeric;
begin
  for q in select * from public.student_activity_questions where activity_id = p_activity order by position, created_at loop
    v_answer := p_answers -> q.id::text;
    v_correct := null; v_points := null;
    if q.kind = 'multiple_choice' then
      v_correct := jsonb_typeof(v_answer) = 'number' and v_answer = q.answer_key -> 'index';
    elsif q.kind = 'true_false' then
      v_correct := jsonb_typeof(v_answer) = 'boolean' and v_answer = q.answer_key -> 'value';
    elsif q.kind = 'short_text' then
      v_correct := jsonb_typeof(v_answer) = 'string' and exists (
        select 1 from jsonb_array_elements_text(q.answer_key -> 'accepted') a
         where lower(regexp_replace(btrim(a), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(v_answer #>> '{}'), '\s+', ' ', 'g')));
    end if;
    if q.kind in ('multiple_choice', 'true_false', 'short_text') then
      v_correct := coalesce(v_correct, false);
      v_points := case when coalesce(v_correct, false) then q.points else 0 end;
      v_auto := v_auto + v_points;
    end if;
    if q.kind in ('short_text', 'open') and jsonb_typeof(p_manual -> q.id::text) = 'number' then
      v_manual := least(greatest((p_manual ->> q.id::text)::numeric, 0), q.points);
      v_points := v_manual;
    elsif q.kind = 'open' then
      v_pending := true;
    end if;
    if q.kind <> 'external_link' then
      v_max := v_max + q.points;
      v_total := v_total + coalesce(v_points, 0);
    end if;
    v_results := v_results || jsonb_build_object(q.id::text, jsonb_build_object('correct', v_correct, 'points', v_points));
  end loop;
  return jsonb_build_object('results', v_results, 'auto_score', v_auto, 'score', v_total, 'max_score', v_max, 'pending_manual', v_pending);
end $$;
revoke all on function public.bloom_student_grade(uuid, jsonb, jsonb) from public, anon, authenticated;

-- Respostas aceitas: só ids de questões da atividade, valores do tipo certo e tamanho limitado.
create or replace function public.bloom_student_clean_answers(p_activity uuid, p_answers jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_clean jsonb := '{}'::jsonb; q record; v jsonb;
begin
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' then raise exception 'invalid_answers' using errcode = '22023'; end if;
  if length(p_answers::text) > 100000 then raise exception 'answers_too_large' using errcode = '22023'; end if;
  for q in select id, kind, options from public.student_activity_questions where activity_id = p_activity loop
    v := p_answers -> q.id::text;
    continue when v is null or jsonb_typeof(v) = 'null';
    if (q.kind = 'multiple_choice' and jsonb_typeof(v) = 'number' and (v #>> '{}') ~ '^[0-9]+$'
          and (v #>> '{}')::int < jsonb_array_length(q.options))
       or (q.kind = 'true_false' and jsonb_typeof(v) = 'boolean')
       or (q.kind = 'short_text' and jsonb_typeof(v) = 'string' and length(v #>> '{}') <= 500)
       or (q.kind = 'open' and jsonb_typeof(v) = 'string' and length(v #>> '{}') <= 10000)
       or (q.kind = 'external_link' and jsonb_typeof(v) = 'boolean') then
      v_clean := v_clean || jsonb_build_object(q.id::text, v);
    else
      raise exception 'invalid_answer' using errcode = '22023';
    end if;
  end loop;
  return v_clean;
end $$;
revoke all on function public.bloom_student_clean_answers(uuid, jsonb) from public, anon, authenticated;

-- 8. RPCs do aluno (somente o próprio aluno, só campos publicados) ---------------------------
create or replace function public.student_portal_me()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record; v jsonb;
begin
  select * into c from public.bloom_student_context();
  select jsonb_build_object(
           'student_name', s.full_name,
           'language_studied', s.language_studied,
           'level', s.level,
           'teacher_name', p.full_name)
    into v
    from public.students s left join public.profiles p on p.id = c.teacher_id
   where s.id = c.student_id;
  return v;
end $$;

create or replace function public.student_portal_lessons()
returns table (event_id uuid, lesson_date date, start_time time, end_time time, status text,
               delivery_mode text, location_link text, class_name text, title text, summary text,
               objectives text, content_covered text, homework text, materials jsonb, published_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare c record;
begin
  select * into c from public.bloom_student_context();
  return query
  select e.id, e.date, e.start_time, e.end_time, e.status, e.delivery_mode,
         case when e.date >= current_date then e.location_link end,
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

create or replace function public.student_portal_activities()
returns table (activity_id uuid, title text, instructions text, due_at timestamptz, question_count integer,
               submission_status text, submitted_at timestamptz, feedback_released boolean,
               score numeric, max_score numeric)
language plpgsql stable security definer set search_path = '' as $$
declare c record;
begin
  select * into c from public.bloom_student_context();
  return query
  select a.id, a.title, a.instructions, a.due_at,
         (select count(*)::int from public.student_activity_questions q where q.activity_id = a.id),
         coalesce(s.status, 'not_started'), s.submitted_at, coalesce(s.feedback_released, false),
         case when s.feedback_released then s.score end,
         case when s.feedback_released then s.max_score end
    from public.student_activities a
    left join public.student_activity_submissions s on s.activity_id = a.id and s.student_id = c.student_id
   where a.id in (select public.bloom_student_visible_activities(c.student_id, c.teacher_id))
   order by a.due_at nulls last, a.published_at desc;
end $$;

-- Detalhe: gabarito e correção só aparecem depois que o professor libera o feedback.
create or replace function public.student_portal_activity(p_activity uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record; a record; s record; v_released boolean;
begin
  select * into c from public.bloom_student_context();
  if p_activity is null or p_activity not in (select public.bloom_student_visible_activities(c.student_id, c.teacher_id)) then
    raise exception 'activity_not_found' using errcode = '42501';
  end if;
  select * into a from public.student_activities where id = p_activity;
  select * into s from public.student_activity_submissions where activity_id = p_activity and student_id = c.student_id;
  v_released := coalesce(s.feedback_released, false);
  return jsonb_build_object(
    'activity', jsonb_build_object('id', a.id, 'title', a.title, 'instructions', a.instructions, 'due_at', a.due_at),
    'questions', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', q.id, 'position', q.position, 'kind', q.kind, 'prompt', q.prompt,
               'options', q.options, 'url', q.url, 'points', q.points,
               'answer_key', case when v_released then q.answer_key end,
               'result', case when v_released then s.question_results -> q.id::text end)
             order by q.position, q.created_at)
        from public.student_activity_questions q where q.activity_id = p_activity), '[]'::jsonb),
    'submission', case when s.id is null then null else jsonb_build_object(
      'status', s.status, 'answers', s.answers, 'started_at', s.started_at, 'submitted_at', s.submitted_at,
      'feedback_released', v_released,
      'feedback', case when v_released then s.feedback end,
      'score', case when v_released then s.score end,
      'max_score', case when v_released then s.max_score end) end);
end $$;

create or replace function public.student_portal_save_answers(p_activity uuid, p_answers jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c record; v_clean jsonb; v_status text;
begin
  select * into c from public.bloom_student_context();
  if p_activity is null or p_activity not in (select public.bloom_student_visible_activities(c.student_id, c.teacher_id)) then
    raise exception 'activity_not_found' using errcode = '42501';
  end if;
  v_clean := public.bloom_student_clean_answers(p_activity, p_answers);
  select status into v_status from public.student_activity_submissions
   where activity_id = p_activity and student_id = c.student_id for update;
  if v_status is not null and v_status <> 'in_progress' then
    raise exception 'already_submitted' using errcode = '42501';
  end if;
  insert into public.student_activity_submissions (activity_id, teacher_id, student_id, answers)
  values (p_activity, c.teacher_id, c.student_id, v_clean)
  on conflict (activity_id, student_id) do update set answers = excluded.answers
   where public.student_activity_submissions.status = 'in_progress';
  return jsonb_build_object('status', 'in_progress');
end $$;

create or replace function public.student_portal_submit(p_activity uuid, p_answers jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c record; v_clean jsonb; v_grade jsonb; v_status text; v_auto_release boolean; v_final text; v_release boolean;
begin
  select * into c from public.bloom_student_context();
  if p_activity is null or p_activity not in (select public.bloom_student_visible_activities(c.student_id, c.teacher_id)) then
    raise exception 'activity_not_found' using errcode = '42501';
  end if;
  v_clean := public.bloom_student_clean_answers(p_activity, p_answers);
  select status into v_status from public.student_activity_submissions
   where activity_id = p_activity and student_id = c.student_id for update;
  if v_status is not null and v_status <> 'in_progress' then
    raise exception 'already_submitted' using errcode = '42501';
  end if;
  v_grade := public.bloom_student_grade(p_activity, v_clean, '{}'::jsonb);
  select auto_release into v_auto_release from public.student_activities where id = p_activity;
  v_final := case when (v_grade ->> 'pending_manual')::boolean then 'submitted' else 'graded' end;
  v_release := v_final = 'graded' and v_auto_release;
  insert into public.student_activity_submissions as s
    (activity_id, teacher_id, student_id, answers, status, submitted_at, question_results, auto_score, score, max_score,
     graded_at, feedback_released, released_at)
  values (p_activity, c.teacher_id, c.student_id, v_clean, v_final, now(), v_grade -> 'results',
          (v_grade ->> 'auto_score')::numeric, (v_grade ->> 'score')::numeric, (v_grade ->> 'max_score')::numeric,
          case when v_final = 'graded' then now() end, v_release, case when v_release then now() end)
  on conflict (activity_id, student_id) do update set
    answers = excluded.answers, status = excluded.status, submitted_at = excluded.submitted_at,
    question_results = excluded.question_results, auto_score = excluded.auto_score, score = excluded.score,
    max_score = excluded.max_score, graded_at = excluded.graded_at,
    feedback_released = excluded.feedback_released, released_at = excluded.released_at
   where s.status = 'in_progress';
  return jsonb_build_object('status', v_final, 'feedback_released', v_release);
end $$;

create or replace function public.student_portal_library()
returns table (item_id uuid, title text, description text, category text, content_type text, url text,
               body_text text, cefr_level text, age_range text, skills text[], topic text, language text,
               published_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare c record;
begin
  select * into c from public.bloom_student_context();
  return query
  select i.id, i.title, i.description, i.category, i.content_type, i.url, i.body_text, i.cefr_level,
         i.age_range, i.skills, i.topic, i.language, i.published_at
    from public.student_library_items i
   where i.teacher_id = c.teacher_id and i.status = 'published'
     and (i.audience = 'all_my_students'
          or exists (select 1 from public.student_library_assignments x
                      where x.item_id = i.id
                        and (x.student_id = c.student_id
                             or exists (select 1 from public.class_members m
                                         where m.class_id = x.class_id and m.student_id = c.student_id
                                           and m.status = 'active' and m.left_at is null))))
   order by i.published_at desc nulls last, i.title;
end $$;

-- Progresso: só contagens reais e histórico com feedback liberado.
create or replace function public.student_portal_progress()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record; v_ids uuid[];
begin
  select * into c from public.bloom_student_context();
  select coalesce(array_agg(x), '{}') into v_ids from public.bloom_student_visible_activities(c.student_id, c.teacher_id) x;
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
    'lessons_published', (select count(*) from public.student_portal_lessons()),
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

-- 9. RPCs do professor -----------------------------------------------------------------------
-- Emite um código individual de uso único (ativação ou nova senha). Devolve o código UMA vez.
create or replace function public.student_portal_issue_code(p_student uuid, p_email text)
returns table (code text, purpose text, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid(); v_email text := lower(btrim(coalesce(p_email, ''))); v_acc record;
  v_code text; v_purpose text; v_expires timestamptz := now() + interval '7 days';
begin
  if v_me is null or public.bloom_is_student() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if not public.student_portal_enabled_for(v_me) then raise exception 'portal_disabled' using errcode = '42501'; end if;
  if not exists (select 1 from public.students s where s.id = p_student and s.teacher_id = v_me) then
    raise exception 'student_not_found' using errcode = '42501';
  end if;
  select * into v_acc from public.student_portal_accounts where student_id = p_student for update;
  if v_acc.id is not null and v_acc.teacher_id <> v_me then raise exception 'student_not_found' using errcode = '42501'; end if;
  if v_acc.status = 'disabled' then raise exception 'access_disabled' using errcode = '42501'; end if;
  if v_acc.last_code_issued_at > now() - interval '20 seconds' then raise exception 'too_many_requests' using errcode = '42501'; end if;
  v_code := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  if v_acc.id is null or v_acc.user_id is null then
    if length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
      raise exception 'invalid_email' using errcode = '22023';
    end if;
    if exists (select 1 from public.student_portal_accounts a where a.email = v_email and a.student_id <> p_student) then
      raise exception 'email_in_use' using errcode = '23505';
    end if;
    v_purpose := 'activate';
    insert into public.student_portal_accounts (teacher_id, student_id, email, status, code_hash, code_purpose,
                                                code_expires_at, last_code_issued_at, provisioning_until)
    values (v_me, p_student, v_email, 'invited', encode(sha256(convert_to(v_code, 'UTF8')), 'hex'), v_purpose, v_expires, now(), null)
    on conflict (student_id) do update set
      email = excluded.email, status = 'invited', code_hash = excluded.code_hash, code_purpose = excluded.code_purpose,
      code_expires_at = excluded.code_expires_at, last_code_issued_at = excluded.last_code_issued_at, provisioning_until = null;
  else
    v_purpose := 'reset';
    v_expires := now() + interval '2 days';
    update public.student_portal_accounts set code_hash = encode(sha256(convert_to(v_code, 'UTF8')), 'hex'),
           code_purpose = v_purpose, code_expires_at = v_expires, last_code_issued_at = now()
     where id = v_acc.id;
  end if;
  return query select v_code, v_purpose, v_expires;
end $$;

-- Liga/desliga o acesso. Desligar invalida códigos; a sessão do aluno perde acesso às RPCs na hora.
create or replace function public.student_portal_set_access(p_student uuid, p_enabled boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare v_me uuid := auth.uid(); v_acc record; v_status text;
begin
  if v_me is null or public.bloom_is_student() then raise exception 'not_allowed' using errcode = '42501'; end if;
  select * into v_acc from public.student_portal_accounts where student_id = p_student and teacher_id = v_me for update;
  if v_acc.id is null then raise exception 'account_not_found' using errcode = '42501'; end if;
  if p_enabled and not public.student_portal_enabled_for(v_me) then raise exception 'portal_disabled' using errcode = '42501'; end if;
  v_status := case when not p_enabled then 'disabled' when v_acc.user_id is null then 'invited' else 'active' end;
  update public.student_portal_accounts
     set status = v_status,
         code_hash = case when p_enabled then code_hash end,
         code_purpose = case when p_enabled then code_purpose end,
         code_expires_at = case when p_enabled then code_expires_at end,
         provisioning_until = null
   where id = v_acc.id;
  return v_status;
end $$;

-- Corrige questões abertas/curtas, escreve o feedback e (opcionalmente) libera ao aluno.
create or replace function public.student_portal_grade_submission(p_submission uuid, p_manual_scores jsonb, p_feedback text, p_release boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_me uuid := auth.uid(); s record; v_grade jsonb; v_manual jsonb := coalesce(p_manual_scores, '{}'::jsonb); v_status text; v_allowed boolean;
begin
  if v_me is null or public.bloom_is_student() then raise exception 'not_allowed' using errcode = '42501'; end if;
  -- Envios são isentos do bloqueio por assinatura (o aluno grava neles); a correção do
  -- professor segue o portão normal (20261207120000), quando ele existir.
  if to_regprocedure('public.app_write_allowed()') is not null then
    execute 'select public.app_write_allowed()' into v_allowed;
    if not v_allowed then
      raise exception 'ACCESS_SUBSCRIPTION_REQUIRED' using errcode = '42501', hint = 'subscription_required';
    end if;
  end if;
  select * into s from public.student_activity_submissions where id = p_submission and teacher_id = v_me for update;
  if s.id is null then raise exception 'submission_not_found' using errcode = '42501'; end if;
  if s.status = 'in_progress' then raise exception 'submission_not_submitted' using errcode = '22023'; end if;
  if jsonb_typeof(v_manual) <> 'object' then raise exception 'invalid_scores' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_each(v_manual) e
              where jsonb_typeof(e.value) not in ('number', 'null')
                 or not exists (select 1 from public.student_activity_questions q
                                 where q.activity_id = s.activity_id and q.id::text = e.key and q.kind in ('short_text', 'open'))) then
    raise exception 'invalid_scores' using errcode = '22023';
  end if;
  if length(coalesce(p_feedback, '')) > 8000 then raise exception 'feedback_too_long' using errcode = '22023'; end if;
  v_manual := (select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from jsonb_each(s.manual_scores || v_manual) where jsonb_typeof(value) = 'number');
  v_grade := public.bloom_student_grade(s.activity_id, s.answers, v_manual);
  v_status := case when (v_grade ->> 'pending_manual')::boolean then 'submitted' else 'graded' end;
  if coalesce(p_release, false) and v_status <> 'graded' then raise exception 'grading_incomplete' using errcode = '22023'; end if;
  update public.student_activity_submissions set
    manual_scores = v_manual, question_results = v_grade -> 'results', auto_score = (v_grade ->> 'auto_score')::numeric,
    score = (v_grade ->> 'score')::numeric, max_score = (v_grade ->> 'max_score')::numeric,
    feedback = nullif(btrim(coalesce(p_feedback, '')), ''), status = v_status,
    graded_at = case when v_status = 'graded' then now() end,
    feedback_released = coalesce(p_release, false) or (feedback_released and v_status = 'graded'),
    released_at = case when coalesce(p_release, false) then now()
                       when feedback_released and v_status = 'graded' then released_at end
   where id = s.id;
  return jsonb_build_object('status', v_status, 'score', v_grade -> 'score', 'max_score', v_grade -> 'max_score');
end $$;

-- 10. RPCs do backend (service role) para ativação e nova senha ------------------------------
-- Reserva a ativação: valida o código e marca o e-mail por 10 minutos (sinal das guardas).
create or replace function public.student_portal_claim_code(p_code_hash text)
returns table (account_id uuid, email text, purpose text, user_id uuid)
language plpgsql security definer set search_path = '' as $$
declare v record;
begin
  select * into v from public.student_portal_accounts a
   where a.code_hash = p_code_hash and a.code_expires_at > now() and a.status in ('invited', 'active')
   for update;
  if v.id is null or not public.student_portal_enabled_for(v.teacher_id) then
    raise exception 'invalid_code' using errcode = '42501';
  end if;
  if v.code_purpose = 'activate' then
    if v.user_id is not null then raise exception 'invalid_code' using errcode = '42501'; end if;
    -- E-mail que já tem conta no Bloom não é reservado: a reserva só pode valer para o usuário
    -- que o backend vai criar agora (as guardas de identidade dependem disso).
    if exists (select 1 from auth.users x where lower(x.email) = v.email) then
      raise exception 'email_unavailable' using errcode = '42501';
    end if;
    update public.student_portal_accounts set provisioning_until = now() + interval '10 minutes' where id = v.id;
  elsif v.user_id is null then
    raise exception 'invalid_code' using errcode = '42501';
  end if;
  return query select v.id, v.email, v.code_purpose, v.user_id;
end $$;

-- Conclui a ativação só se o usuário criado é exatamente o esperado e não tem rastro em public.
create or replace function public.student_portal_finish_activation(p_code_hash text, p_user uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v record; u record; v_footprint text;
begin
  select * into v from public.student_portal_accounts a
   where a.code_hash = p_code_hash and a.code_purpose = 'activate' and a.code_expires_at > now()
     and a.status = 'invited' and a.user_id is null and a.provisioning_until > now()
   for update;
  if v.id is null then raise exception 'invalid_code' using errcode = '42501'; end if;
  select x.id, lower(x.email) as email, x.raw_app_meta_data as meta, x.role into u from auth.users x where x.id = p_user;
  if u.id is null or u.email is distinct from v.email
     or coalesce(u.role, '') <> 'bloom_student'
     or coalesce(u.meta ->> 'bloom_account', '') <> 'student'
     or coalesce(u.meta ->> 'student_portal_account_id', '') <> v.id::text then
    raise exception 'activation_mismatch' using errcode = '42501';
  end if;
  select string_agg(f, ', ') into v_footprint from public.bloom_student_footprint(p_user) f;
  if v_footprint is not null then
    raise exception 'activation_footprint' using errcode = '42501', detail = v_footprint;
  end if;
  update public.student_portal_accounts set user_id = p_user, status = 'active', activated_at = now(),
         code_hash = null, code_purpose = null, code_expires_at = null, provisioning_until = null
   where id = v.id;
  return v.id;
end $$;

-- Libera a reserva se a criação do usuário falhou (o código continua válido até expirar).
create or replace function public.student_portal_release_claim(p_code_hash text)
returns void language sql security definer set search_path = '' as $$
  update public.student_portal_accounts set provisioning_until = null
   where code_hash = p_code_hash and user_id is null
$$;

-- Consome um código de nova senha (uso único) e devolve o usuário do aluno.
create or replace function public.student_portal_consume_reset(p_code_hash text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v record;
begin
  select a.* into v from public.student_portal_accounts a
   where a.code_hash = p_code_hash and a.code_purpose = 'reset' and a.code_expires_at > now()
     and a.status = 'active' and a.user_id is not null
     and exists (select 1 from auth.users x where x.id = a.user_id and coalesce(x.role, '') = 'bloom_student'
                   and coalesce(x.raw_app_meta_data ->> 'bloom_account', '') = 'student')
   for update of a;
  if v.id is null or not public.student_portal_enabled_for(v.teacher_id) then
    raise exception 'invalid_code' using errcode = '42501';
  end if;
  update public.student_portal_accounts set code_hash = null, code_purpose = null, code_expires_at = null where id = v.id;
  return v.user_id;
end $$;

-- 11. Permissões de execução -----------------------------------------------------------------
-- As únicas funções que o papel bloom_student pode executar.
create or replace function public.bloom_student_rpcs()
returns setof regprocedure language sql stable set search_path = '' as $$
  select unnest(array[
    'public.student_portal_me()', 'public.student_portal_lessons()', 'public.student_portal_activities()',
    'public.student_portal_activity(uuid)', 'public.student_portal_save_answers(uuid, jsonb)',
    'public.student_portal_submit(uuid, jsonb)', 'public.student_portal_library()',
    'public.student_portal_progress()']::regprocedure[])
$$;
revoke all on function public.bloom_student_rpcs() from public, anon, authenticated;

do $$
declare f text;
begin
  foreach f in array array[
    'public.bloom_student_safe_url(text)', 'public.bloom_student_valid_materials(jsonb)',
    'public.bloom_student_valid_question(text, jsonb, jsonb, text)', 'public.bloom_student_touch()',
    'public.bloom_student_publication_guard()', 'public.bloom_student_activity_guard()',
    'public.bloom_student_activity_delete_guard()', 'public.bloom_student_question_guard()',
    'public.bloom_student_assignment_guard()', 'public.bloom_student_library_guard()',
    'public.bloom_student_write_allowed_tables()', 'public.bloom_student_policy_skipped(text)',
    'public.student_portal_available()',
    'public.student_portal_me()', 'public.student_portal_lessons()', 'public.student_portal_activities()',
    'public.student_portal_activity(uuid)', 'public.student_portal_save_answers(uuid, jsonb)',
    'public.student_portal_submit(uuid, jsonb)', 'public.student_portal_library()', 'public.student_portal_progress()',
    'public.student_portal_issue_code(uuid, text)', 'public.student_portal_set_access(uuid, boolean)',
    'public.student_portal_grade_submission(uuid, jsonb, text, boolean)',
    'public.student_portal_claim_code(text)', 'public.student_portal_finish_activation(text, uuid)',
    'public.student_portal_release_claim(text)', 'public.student_portal_consume_reset(text)'] loop
    execute format('revoke all on function %s from public, anon, bloom_student', f);
  end loop;
  -- funções usadas em CHECK/RLS precisam de EXECUTE para quem grava; RPCs do professor
  foreach f in array array['public.bloom_student_safe_url(text)', 'public.bloom_student_valid_materials(jsonb)',
                           'public.bloom_student_valid_question(text, jsonb, jsonb, text)',
                           'public.student_portal_available()',
                           'public.student_portal_issue_code(uuid, text)', 'public.student_portal_set_access(uuid, boolean)',
                           'public.student_portal_grade_submission(uuid, jsonb, text, boolean)'] loop
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
  -- RPCs do aluno: SOMENTE o papel bloom_student (professores e anon não executam)
  foreach f in array array(select x::text from public.bloom_student_rpcs() x) loop
    execute format('revoke all on function %s from authenticated', f);
    execute format('grant execute on function %s to bloom_student', f);
  end loop;
  foreach f in array array['public.student_portal_claim_code(text)', 'public.student_portal_finish_activation(text, uuid)',
                           'public.student_portal_release_claim(text)', 'public.student_portal_consume_reset(text)'] loop
    execute format('revoke all on function %s from authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
revoke all on function public.student_portal_enabled_for(uuid) from public, anon, authenticated;
revoke all on function public.bloom_student_context() from public, anon, authenticated;
revoke all on function public.bloom_student_visible_activities(uuid, uuid) from public, anon, authenticated;
revoke all on function public.bloom_student_grade(uuid, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.bloom_student_clean_answers(uuid, jsonb) from public, anon, authenticated;

-- 12. Bloqueio de gravações por assinatura (20261207120000), se já aplicado ------------------
-- Configuração global e registro interno: isentos. Envios: isentos, porque quem grava é o
-- aluno (papel bloom_student, sem assinatura própria) e só por RPC; a correção do professor
-- confere app_write_allowed() dentro de student_portal_grade_submission. Conteúdo: protegido.
do $$
begin
  if to_regclass('public.bloom_write_gate_exemptions') is not null then
    insert into public.bloom_write_gate_exemptions (table_name, reason) values
      ('student_portal_settings', 'configuração global do portal do aluno; só service role/SQL Editor grava'),
      ('student_activity_submissions', 'respostas do aluno (papel bloom_student, sem assinatura), gravadas só por RPC; a correção do professor confere app_write_allowed()'),
      ('bloom_student_public_execute_backup', 'registro interno da migration do portal do aluno; sem acesso pela API')
    on conflict (table_name) do nothing;
    drop trigger if exists bloom_write_gate_ins on public.student_activity_submissions;
    drop trigger if exists bloom_write_gate_upd on public.student_activity_submissions;
    drop trigger if exists bloom_write_gate_del on public.student_activity_submissions;
  end if;
  if to_regprocedure('public.bloom_write_gate_protect(regclass)') is not null then
    perform public.bloom_write_gate_protect('public.student_portal_accounts');
    perform public.bloom_write_gate_protect('public.student_lesson_publications');
    perform public.bloom_write_gate_protect('public.student_activities');
    perform public.bloom_write_gate_protect('public.student_activity_questions');
    perform public.bloom_write_gate_protect('public.student_activity_assignments');
    perform public.bloom_write_gate_protect('public.student_library_items');
    perform public.bloom_write_gate_protect('public.student_library_assignments');
  end if;
end $$;

-- 13. Funções SECURITY DEFINER antigas fora do alcance do aluno ------------------------------
-- Papéis que recebem, explicitamente, o EXECUTE que antes vinha de PUBLIC (só os que existem).
create or replace function public.bloom_student_regrant_roles()
returns setof text language sql stable set search_path = '' as $$
  select r.rolname::text from pg_roles r
   where r.rolname in ('anon', 'authenticated', 'service_role', 'postgres', 'supabase_auth_admin',
                       'supabase_storage_admin', 'supabase_realtime_admin', 'supabase_functions_admin',
                       'dashboard_user', 'authenticator')
$$;
revoke all on function public.bloom_student_regrant_roles() from public, anon, authenticated;

-- Para cada função SECURITY DEFINER de public que bloom_student consegue executar (fora das RPCs
-- do aluno): troca o EXECUTE de PUBLIC por concessões explícitas aos papéis existentes e revoga
-- qualquer concessão direta ao aluno. Idempotente. Novas migrations que criarem funções SECURITY
-- DEFINER devem chamar: select public.bloom_student_lock_functions();
create or replace function public.bloom_student_lock_functions()
returns setof text language plpgsql set search_path = '' as $$
declare r record; v_role text;
begin
  if to_regrole('bloom_student') is null then return; end if;
  for r in
    select p.oid, p.oid::regprocedure as fn, p.proacl
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef and p.prokind in ('f', 'p')
       and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
       and p.oid not in (select f::oid from public.bloom_student_rpcs() f)
       and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
       and pg_has_role(current_user, p.proowner, 'USAGE')
       and has_function_privilege('bloom_student', p.oid, 'EXECUTE')
  loop
    if r.proacl is null or exists (select 1 from aclexplode(r.proacl) a where a.grantee = 0 and a.privilege_type = 'EXECUTE') then
      insert into public.bloom_student_public_execute_backup (function_signature) values (r.fn::text)
        on conflict (function_signature) do nothing;
      for v_role in select * from public.bloom_student_regrant_roles() loop
        execute format('grant execute on function %s to %I', r.fn, v_role);
      end loop;
      execute format('revoke execute on function %s from public', r.fn);
    end if;
    execute format('revoke execute on function %s from bloom_student', r.fn);
    return next r.fn::text;
  end loop;
end $$;
revoke all on function public.bloom_student_lock_functions() from public, anon, authenticated;

-- O que o papel do aluno alcança fora do permitido (deve ser vazio): tabelas, views e sequências
-- de public/storage com qualquer privilégio; funções SECURITY DEFINER de public executáveis.
create or replace function public.bloom_student_exposure()
returns table (kind text, object_name text) language sql stable security definer set search_path = '' as $$
  select 'tabela'::text, n.nspname || '.' || c.relname
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('public', 'storage') and c.relkind in ('r', 'p', 'v', 'm', 'f')
     and to_regrole('bloom_student') is not null
     and case when c.relkind in ('r', 'p', 'v', 'm', 'f')
              then has_table_privilege('bloom_student', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
              else false end
  union all
  select 'sequencia', n.nspname || '.' || c.relname
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('public', 'storage') and c.relkind = 'S'
     and to_regrole('bloom_student') is not null
     and case when c.relkind = 'S' then has_sequence_privilege('bloom_student', c.oid, 'USAGE, SELECT, UPDATE') else false end
  union all
  select 'funcao', p.oid::regprocedure::text
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef and p.prokind in ('f', 'p')
     and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
     and p.oid not in (select f::oid from public.bloom_student_rpcs() f)
     and to_regrole('bloom_student') is not null
     and has_function_privilege('bloom_student', p.oid, 'EXECUTE')
  union all
  select 'papel', 'bloom_student herda ' || pg_get_userbyid(m.roleid)
    from pg_auth_members m where m.member = to_regrole('bloom_student')
$$;
revoke all on function public.bloom_student_exposure() from public, anon, authenticated;
grant execute on function public.bloom_student_exposure() to service_role;

select count(*) as funcoes_ajustadas from public.bloom_student_lock_functions();

-- 14. Conferência final ----------------------------------------------------------------------
do $$
declare v_bad text;
begin
  select string_agg(table_name || '=' || status, ', ') into v_bad
    from public.bloom_student_isolation_status() where status <> 'ok';
  if v_bad is not null then raise exception 'Bloom Student: isolamento incompleto: %', v_bad; end if;
  select string_agg(kind || ' ' || object_name, ', ') into v_bad from public.bloom_student_exposure();
  if v_bad is not null then raise exception 'Bloom Student: o papel do aluno ainda alcança: %', v_bad; end if;
  if not pg_has_role('authenticator', 'bloom_student', 'MEMBER') then
    raise exception 'Bloom Student: authenticator não consegue assumir o papel bloom_student';
  end if;
end $$;

commit;
