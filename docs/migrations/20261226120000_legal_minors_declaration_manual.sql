-- =========================================================================================
-- Declaração única sobre alunos menores de idade (aceite jurídico do professor)
-- Aplicação MANUAL no SQL Editor do Supabase, DEPOIS de 20261216120000_legal_acceptance_manual.sql
-- e logo após o deploy do código desta versão. Não usar ferramentas de migração gerenciadas.
-- Nome sugerido para salvar a consulta: "Bloom — Declaração sobre alunos menores (aplicação)"
--
-- O QUE FAZ (reaproveita o aceite jurídico existente; nenhuma tabela nova)
--   1. legal_settings ganha minors_declaration_version (versão vigente da declaração) e os Termos
--      de Uso passam para a versão 2026-12-11 (cláusula "Alunos menores de idade" na seção 6).
--   2. legal_acceptances ganha minors_declaration_version + minors_declaration_accepted_at: o aceite
--      da declaração fica na mesma linha de auditoria (usuário, versões, data do servidor, origem).
--   3. A declaração é exigida UMA vez de todo professor (contas antigas inclusive; nunca alunos):
--      vale enquanto existir QUALQUER registro do professor com a versão vigente da declaração.
--      Uma nova versão dos Termos pede um novo aceite dos Termos, mas NÃO reapresenta a declaração
--      (a versão dela só muda se o conteúdo/obrigação mudar; nesse caso, mude-a junto com os Termos).
--   4. accept_legal_documents ganha p_minors_declaration_version (opcional): o app envia a versão
--      só quando a declaração está pendente; o banco confere a versão e grava a data com now().
--      O cadastro por e-mail declara a versão em user_metadata.bloom_legal e o trigger a registra.
--   5. A trava de onboarding também exige a declaração das contas sujeitas ao aceite.
--   É uma declaração do PROFESSOR (compromisso de informar pais/responsáveis); não é, nem registra,
--   autorização dos pais ou responsáveis.
--
-- O QUE NÃO MUDA
--   Cobrança/AbacatePay (legal_has_current_acceptance continua igual), autenticação, Bloom Student,
--   Jogos, bloqueios de leitura/gravação e os registros de aceite já existentes.
--
-- ROLLBACK: docs/migrations/20261226120000_legal_minors_declaration_rollback.sql
-- Reexecutar o arquivo é seguro (idempotente). Tudo roda em uma transação.
-- =========================================================================================

begin;

do $$
begin
  if to_regclass('public.legal_settings') is null or to_regclass('public.legal_acceptances') is null then
    raise exception 'PRECHECK: aplique antes 20261216120000_legal_acceptance_manual.sql';
  end if;
end $$;

-- 1. Versões vigentes ---------------------------------------------------------------------
alter table public.legal_settings
  add column if not exists minors_declaration_version text not null default '2026-12-11';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'legal_settings_minors_version_format') then
    alter table public.legal_settings add constraint legal_settings_minors_version_format
      check (minors_declaration_version ~ '^[A-Za-z0-9._-]{1,40}$');
  end if;
end $$;
-- Termos 2026-12-11 (cláusula sobre alunos menores). Só avança: reexecutar não volta versões.
update public.legal_settings
   set terms_version = '2026-12-11', updated_at = now()
 where id and terms_version < '2026-12-11';

-- 2. Registro da declaração na trilha de auditoria existente --------------------------------
alter table public.legal_acceptances
  add column if not exists minors_declaration_version text,
  add column if not exists minors_declaration_accepted_at timestamptz;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'legal_acceptances_minors_pair') then
    alter table public.legal_acceptances add constraint legal_acceptances_minors_pair
      check ((minors_declaration_version is null) = (minors_declaration_accepted_at is null));
  end if;
end $$;
create index if not exists idx_legal_acceptances_minors
  on public.legal_acceptances(user_id, minors_declaration_version)
  where minors_declaration_version is not null;

comment on column public.legal_acceptances.minors_declaration_version is
  'Versão da declaração do professor sobre alunos menores (compromisso de informar pais/responsáveis; não é autorização deles).';

-- 3. Regras -----------------------------------------------------------------------------------------
create or replace function public.legal_has_minors_declaration(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.legal_acceptances a, public.legal_settings s
     where a.user_id = p_user_id
       and a.minors_declaration_version = s.minors_declaration_version)
$$;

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
  v_teacher boolean;
begin
  if v_uid is null then
    raise exception 'LEGAL_AUTH_REQUIRED' using errcode = '42501';
  end if;
  select * into s from public.legal_settings where id;
  select coalesce(u.raw_app_meta_data ->> 'bloom_account', '') <> 'student' into v_teacher
    from auth.users u where u.id = v_uid;
  return jsonb_build_object(
    'required', public.legal_acceptance_required(v_uid),
    'accepted', public.legal_has_current_acceptance(v_uid),
    'terms_version', s.terms_version,
    'privacy_version', s.privacy_version,
    'minors_required', coalesce(v_teacher, false),
    'minors_accepted', public.legal_has_minors_declaration(v_uid),
    'minors_declaration_version', s.minors_declaration_version);
end;
$$;

-- A assinatura muda (novo parâmetro opcional): a antiga sai para o PostgREST não ficar ambíguo.
drop function if exists public.accept_legal_documents(text, text, text);
create or replace function public.accept_legal_documents(
  p_terms_version text,
  p_privacy_version text,
  p_source text default 'app',
  p_minors_declaration_version text default null)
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
  if p_terms_version is distinct from s.terms_version or p_privacy_version is distinct from s.privacy_version
     or (p_minors_declaration_version is not null
         and p_minors_declaration_version is distinct from s.minors_declaration_version) then
    raise exception 'LEGAL_VERSION_MISMATCH' using errcode = '22023';
  end if;
  insert into public.legal_acceptances (user_id, terms_version, privacy_version, source)
  values (v_uid, s.terms_version, s.privacy_version, p_source)
  on conflict (user_id, terms_version, privacy_version) do nothing;
  -- A declaração é gravada uma única vez; um registro anterior nunca é sobrescrito.
  if p_minors_declaration_version is not null and not public.legal_has_minors_declaration(v_uid) then
    update public.legal_acceptances
       set minors_declaration_version = s.minors_declaration_version,
           minors_declaration_accepted_at = now()
     where user_id = v_uid and terms_version = s.terms_version and privacy_version = s.privacy_version
       and minors_declaration_version is null;
    if not public.legal_has_minors_declaration(v_uid) then
      raise exception 'LEGAL_VERSION_MISMATCH' using errcode = '22023',
        hint = 'Uma nova versão da declaração deve acompanhar uma nova versão dos Termos.';
    end if;
  end if;
  return jsonb_build_object(
    'accepted', true,
    'terms_version', s.terms_version,
    'privacy_version', s.privacy_version,
    'minors_accepted', public.legal_has_minors_declaration(v_uid));
end;
$$;

-- Cadastro por e-mail: a declaração vem junto do aceite (mesma caixa) e só é gravada na versão vigente.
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
    insert into public.legal_acceptances
      (user_id, terms_version, privacy_version, source, minors_declaration_version, minors_declaration_accepted_at)
    select new.id, s.terms_version, s.privacy_version, 'signup', d.version, d.at
      from (select case when v_legal ->> 'minors_declaration_version' = s.minors_declaration_version
                        then s.minors_declaration_version end as version,
                   case when v_legal ->> 'minors_declaration_version' = s.minors_declaration_version
                        then now() end as at) d
    on conflict (user_id, terms_version, privacy_version) do nothing;
  end if;
  return new;
exception when others then
  return new; -- o cadastro nunca falha por causa do registro; o app pede o aceite no 1º acesso
end;
$$;

-- Trava de onboarding: contas sujeitas ao aceite também precisam da declaração.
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
  if v_finishing and public.legal_acceptance_required(v_user)
     and (not public.legal_has_current_acceptance(v_user) or not public.legal_has_minors_declaration(v_user)) then
    raise exception 'LEGAL_ACCEPTANCE_REQUIRED' using errcode = '42501',
      hint = 'Aceite os Termos de Uso e a Política de Privacidade para continuar.';
  end if;
  return new;
end;
$$;

-- 4. Permissões ------------------------------------------------------------------------------------
revoke all on function public.legal_has_minors_declaration(uuid) from public, anon, authenticated;
revoke all on function public.my_legal_status() from public, anon;
revoke all on function public.accept_legal_documents(text, text, text, text) from public, anon;
revoke all on function public.legal_record_signup_acceptance() from public, anon, authenticated;
revoke all on function public.legal_onboarding_guard() from public, anon, authenticated;
grant execute on function public.my_legal_status() to authenticated;
grant execute on function public.accept_legal_documents(text, text, text, text) to authenticated;
grant execute on function public.legal_has_minors_declaration(uuid) to service_role;

commit;
