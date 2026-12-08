-- =========================================================================================
-- Aceite obrigatório dos Termos de Uso e da Política de Privacidade (cadastro de professores)
-- Aplicação MANUAL no SQL Editor do Supabase. Não usar ferramentas de migração gerenciadas.
-- Nome sugerido para salvar a consulta: "Bloom — Aceite dos documentos legais (aplicação)"
--
-- O QUE FAZ
--   1. legal_settings (uma linha): versões vigentes dos Termos e da Política e a data a partir da
--      qual contas novas precisam do aceite (required_since = momento da aplicação). Contas
--      anteriores não são afetadas (o login delas não muda).
--   2. legal_acceptances: um registro por usuário e versão (id do usuário, versões, data/hora do
--      servidor, origem). Professores só LEEM os próprios registros; nenhuma escrita pelo cliente.
--   3. Registro do aceite somente pelo banco:
--      - cadastro por e-mail: trigger em auth.users lê as versões declaradas no signUp e grava o
--        aceite apenas se forem exatamente as vigentes (data e usuário vêm do servidor);
--      - Google e convites: accept_legal_documents (auth.uid(), versões conferidas, now()).
--   4. Travas no servidor: com o aceite exigido e ausente, o banco recusa concluir ou pular o
--      onboarding (profiles.onboarding_completed / onboarding.answers.status) — sem isso a conta não
--      chega ao app. O app mostra o aceite antes de qualquer tela (LegalAcceptanceGate).
--
-- O QUE NÃO MUDA
--   Autenticação, confirmação de e-mail, Turnstile, contas existentes, cobrança/AbacatePay,
--   bloqueio de gravações e Bloom Student (contas de aluno nunca precisam do aceite de professor).
--
-- NOVA VERSÃO DOS DOCUMENTOS (junto com o deploy do texto novo, src/lib/legal-documents.ts):
--   update public.legal_settings set terms_version = '<nova>', privacy_version = '<nova>', updated_at = now();
--
-- ROLLBACK: docs/migrations/20261216120000_legal_acceptance_rollback.sql
-- Reexecutar o arquivo é seguro (idempotente). Tudo roda em uma transação.
-- =========================================================================================

begin;

do $$
begin
  if to_regclass('public.profiles') is null or to_regclass('public.bloom_write_gate_exemptions') is null then
    raise exception 'PRECHECK: public.profiles e o bloqueio de gravações (20261207120000) são necessários';
  end if;
end $$;

-- 1. Versões vigentes ---------------------------------------------------------------------
create table if not exists public.legal_settings (
  id              boolean primary key default true check (id),
  terms_version   text not null check (terms_version ~ '^[A-Za-z0-9._-]{1,40}$'),
  privacy_version text not null check (privacy_version ~ '^[A-Za-z0-9._-]{1,40}$'),
  required_since  timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
insert into public.legal_settings (id, terms_version, privacy_version)
values (true, '2026-12-08', '2026-12-08')
on conflict (id) do nothing;

alter table public.legal_settings enable row level security;
revoke all on public.legal_settings from public, anon, authenticated;
grant select on public.legal_settings to anon, authenticated;
grant all on public.legal_settings to service_role;
drop policy if exists legal_settings_read on public.legal_settings;
create policy legal_settings_read on public.legal_settings for select to anon, authenticated using (true);

-- 2. Aceites --------------------------------------------------------------------------------------
create table if not exists public.legal_acceptances (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users(id) on delete cascade,
  terms_version   text not null,
  privacy_version text not null,
  accepted_at     timestamptz not null default now(),
  source          text not null check (source in ('signup', 'oauth', 'invite', 'app')),
  unique (user_id, terms_version, privacy_version)
);
create index if not exists idx_legal_acceptances_user on public.legal_acceptances(user_id, accepted_at desc);

comment on table public.legal_acceptances is
  'Aceite dos Termos de Uso e da Política de Privacidade por versão. Gravado somente por funções do banco (data do servidor).';

alter table public.legal_acceptances enable row level security;
revoke all on public.legal_acceptances from public, anon, authenticated;
grant select on public.legal_acceptances to authenticated;
grant all on public.legal_acceptances to service_role;
drop policy if exists legal_acceptances_own on public.legal_acceptances;
create policy legal_acceptances_own on public.legal_acceptances for select to authenticated
  using (user_id = auth.uid());

insert into public.bloom_write_gate_exemptions (table_name, reason) values
  ('legal_settings',    'documentos legais: versões vigentes (somente leitura para clientes)'),
  ('legal_acceptances', 'documentos legais: o aceite é gravado só por funções do banco, mesmo sem assinatura')
on conflict (table_name) do nothing;

do $$
begin
  if to_regprocedure('public.bloom_student_isolate(regclass)') is not null then
    perform public.bloom_student_isolate('public.legal_settings');
    perform public.bloom_student_isolate('public.legal_acceptances');
  end if;
end $$;

-- 3. Regras -----------------------------------------------------------------------------------------
-- Conta de professor criada depois da exigência (contas de aluno nunca).
create or replace function public.legal_acceptance_required(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.users u, public.legal_settings s
     where u.id = p_user_id
       and coalesce(u.created_at, now()) >= s.required_since
       and coalesce(u.raw_app_meta_data ->> 'bloom_account', '') <> 'student')
$$;

create or replace function public.legal_has_current_acceptance(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.legal_acceptances a, public.legal_settings s
     where a.user_id = p_user_id
       and a.terms_version = s.terms_version
       and a.privacy_version = s.privacy_version)
$$;

-- Estado do próprio professor (o app decide se mostra o aceite).
create or replace function public.my_legal_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  s public.legal_settings%rowtype;
begin
  if v_uid is null then
    raise exception 'LEGAL_AUTH_REQUIRED' using errcode = '42501';
  end if;
  select * into s from public.legal_settings where id;
  return jsonb_build_object(
    'required', public.legal_acceptance_required(v_uid),
    'accepted', public.legal_has_current_acceptance(v_uid),
    'terms_version', s.terms_version,
    'privacy_version', s.privacy_version);
end;
$$;

-- Aceite pelo próprio usuário autenticado (Google, convite, ou conta sem aceite registrado).
-- Usuário = auth.uid(), data = now(); as versões precisam ser exatamente as vigentes.
create or replace function public.accept_legal_documents(p_terms_version text, p_privacy_version text, p_source text default 'app')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  s public.legal_settings%rowtype;
begin
  if v_uid is null then
    raise exception 'LEGAL_AUTH_REQUIRED' using errcode = '42501';
  end if;
  if exists (select 1 from auth.users u where u.id = v_uid
               and coalesce(u.raw_app_meta_data ->> 'bloom_account', '') = 'student') then
    raise exception 'LEGAL_NOT_TEACHER' using errcode = '42501';
  end if;
  if p_source is null or p_source not in ('oauth', 'invite', 'app') then
    raise exception 'LEGAL_INVALID_SOURCE' using errcode = '22023';
  end if;
  select * into s from public.legal_settings where id;
  if p_terms_version is distinct from s.terms_version or p_privacy_version is distinct from s.privacy_version then
    raise exception 'LEGAL_VERSION_MISMATCH' using errcode = '22023';
  end if;
  insert into public.legal_acceptances (user_id, terms_version, privacy_version, source)
  values (v_uid, s.terms_version, s.privacy_version, p_source)
  on conflict (user_id, terms_version, privacy_version) do nothing;
  return jsonb_build_object('accepted', true, 'terms_version', s.terms_version, 'privacy_version', s.privacy_version);
end;
$$;

-- Cadastro por e-mail: o signUp declara as versões aceitas em user_metadata.bloom_legal; o aceite
-- só é gravado se forem as vigentes. Nunca bloqueia a criação do usuário (convites, contas criadas
-- pelo servidor e alunos seguem como antes); sem aceite gravado, o app exige o aceite no 1º acesso.
create or replace function public.legal_record_signup_acceptance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.legal_settings%rowtype;
  v_legal jsonb := new.raw_user_meta_data -> 'bloom_legal';
begin
  if v_legal is null or jsonb_typeof(v_legal) <> 'object'
     or coalesce(new.raw_app_meta_data ->> 'bloom_account', '') = 'student' then
    return new;
  end if;
  select * into s from public.legal_settings where id;
  if v_legal ->> 'terms_version' = s.terms_version and v_legal ->> 'privacy_version' = s.privacy_version
     and (v_legal ->> 'accepted') = 'true' then
    insert into public.legal_acceptances (user_id, terms_version, privacy_version, source)
    values (new.id, s.terms_version, s.privacy_version, 'signup')
    on conflict (user_id, terms_version, privacy_version) do nothing;
  end if;
  return new;
exception when others then
  return new; -- o cadastro nunca falha por causa do registro; o app pede o aceite no 1º acesso
end;
$$;

drop trigger if exists legal_acceptance_on_signup on auth.users;
create trigger legal_acceptance_on_signup
  after insert on auth.users
  for each row execute function public.legal_record_signup_acceptance();

-- Trava: sem o aceite exigido, um usuário autenticado não conclui nem pula o onboarding.
-- service_role e chamadas internas (SQL Editor) não são afetados.
create or replace function public.legal_onboarding_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '');
  v_user uuid;
  v_finishing boolean;
begin
  if v_role <> 'authenticated' then
    return new;
  end if;
  if tg_table_name = 'profiles' then
    v_user := new.id;
    v_finishing := coalesce(new.onboarding_completed, false)
                   and not (tg_op = 'UPDATE' and coalesce(old.onboarding_completed, false));
  else
    v_user := new.teacher_id;
    v_finishing := coalesce(new.answers ->> 'status', '') in ('completed', 'skipped')
                   and not (tg_op = 'UPDATE' and coalesce(old.answers ->> 'status', '') in ('completed', 'skipped'));
  end if;
  if v_finishing and public.legal_acceptance_required(v_user) and not public.legal_has_current_acceptance(v_user) then
    raise exception 'LEGAL_ACCEPTANCE_REQUIRED' using errcode = '42501',
      hint = 'Aceite os Termos de Uso e a Política de Privacidade para continuar.';
  end if;
  return new;
end;
$$;

do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'profiles' and column_name = 'onboarding_completed') then
    execute 'drop trigger if exists legal_onboarding_guard on public.profiles';
    execute 'create trigger legal_onboarding_guard before insert or update of onboarding_completed on public.profiles
             for each row execute function public.legal_onboarding_guard()';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'onboarding' and column_name = 'answers')
     and exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'onboarding' and column_name = 'teacher_id') then
    execute 'drop trigger if exists legal_onboarding_guard on public.onboarding';
    execute 'create trigger legal_onboarding_guard before insert or update of answers on public.onboarding
             for each row execute function public.legal_onboarding_guard()';
  end if;
end $$;

-- 4. Permissões ------------------------------------------------------------------------------------
revoke all on function public.legal_acceptance_required(uuid) from public, anon, authenticated;
revoke all on function public.legal_has_current_acceptance(uuid) from public, anon, authenticated;
revoke all on function public.legal_record_signup_acceptance() from public, anon, authenticated;
revoke all on function public.legal_onboarding_guard() from public, anon, authenticated;
revoke all on function public.my_legal_status() from public, anon;
revoke all on function public.accept_legal_documents(text, text, text) from public, anon;
grant execute on function public.my_legal_status() to authenticated;
grant execute on function public.accept_legal_documents(text, text, text) to authenticated;
grant execute on function public.legal_acceptance_required(uuid) to service_role;
grant execute on function public.legal_has_current_acceptance(uuid) to service_role;

commit;
