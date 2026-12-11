-- =========================================================================================
-- ROLLBACK de 20261226120000_legal_minors_declaration_manual.sql
-- Restaura as funções de 20261216120000 e os Termos 2026-12-08 (faça junto com o rollback do código).
-- PRESERVA os registros: as colunas minors_declaration_* de legal_acceptances e seus valores ficam
-- (prova da declaração); só deixam de ser lidos. Reexecutar é seguro.
-- =========================================================================================
begin;

drop function if exists public.accept_legal_documents(text, text, text, text);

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

drop function if exists public.legal_has_minors_declaration(uuid);
alter table public.legal_settings drop constraint if exists legal_settings_minors_version_format;
alter table public.legal_settings drop column if exists minors_declaration_version;
update public.legal_settings set terms_version = '2026-12-08', updated_at = now() where id and terms_version = '2026-12-11';

revoke all on function public.my_legal_status() from public, anon;
revoke all on function public.accept_legal_documents(text, text, text) from public, anon;
revoke all on function public.legal_record_signup_acceptance() from public, anon, authenticated;
revoke all on function public.legal_onboarding_guard() from public, anon, authenticated;
grant execute on function public.my_legal_status() to authenticated;
grant execute on function public.accept_legal_documents(text, text, text) to authenticated;

commit;
