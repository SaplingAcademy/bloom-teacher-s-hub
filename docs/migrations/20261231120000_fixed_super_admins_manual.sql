-- =========================================================================================
-- Bloom — Administradores fixos por e-mail (super_admin automático após verificação)
-- Nome sugerido no SQL Editor: "Bloom — Administradores fixos por e-mail"
-- Aplicação MANUAL no SQL Editor do Supabase. Nada aqui apaga papéis, contas ou dados.
--
-- O QUE FAZ
--   Reutiliza o sistema existente (public.user_roles + public.has_role, 20261105040000): nenhum
--   segundo sistema de administradores, nenhuma tabela, política ou RPC nova.
--   1. public.bloom_fixed_super_admin_emails(): a lista fixa (minúsculas) de e-mails autorizados.
--   2. public.bloom_fixed_super_admin_sync(uuid): concede 'super_admin' (insert … on conflict do
--      nothing) somente quando TODAS as condições valem para a conta em auth.users:
--        - e-mail (sem diferenciar maiúsculas) está na lista;
--        - email_confirmed_at preenchido pelo Supabase Auth;
--        - a verificação foi real: um e-mail de confirmação foi enviado (confirmation_sent_at) e
--          depois confirmado, OU existe identidade Google com email_verified = true para o mesmo
--          e-mail. Assim uma confirmação automática (autoconfirm) nunca basta sozinha;
--        - não é conta de aluno (app_metadata.bloom_account = 'student').
--      Nunca lê raw_user_meta_data nem parâmetros do cadastro. Nunca remove papéis.
--   3. Gatilhos em auth.users (insert / update de email, email_confirmed_at, confirmation_sent_at)
--      e em auth.identities (insert / update): cadastro por e-mail é promovido no momento da
--      confirmação; login Google, quando a identidade verificada é gravada.
--      Uma falha ao conceder nunca bloqueia o cadastro/login (vira WARNING).
--   4. Regularização: aplica a regra às contas já existentes com esses e-mails.
--
-- SEGURANÇA
--   - authenticated/anon continuam sem INSERT/UPDATE/DELETE em user_roles (grants de 20261105040000):
--     nenhum professor atribui papel a si mesmo. As funções novas não podem ser executadas por
--     PUBLIC/anon/authenticated (só pelos gatilhos, como SECURITY DEFINER).
--   - Conta excluída: user_roles.user_id tem FK on delete cascade para auth.users, então os
--     privilégios do user_id antigo somem com a conta. Uma conta recriada com o mesmo e-mail só
--     recebe o papel depois de verificar o e-mail de novo.
--   - super_admin já é tratado pelo paywall (billing_access_gate → 'ok'), Academy, Placement e
--     painel admin; nada disso é alterado aqui.
--   - Trocar o e-mail de um admin para outro endereço não remove o papel automaticamente (remoção
--     é manual, como hoje). Para tirar alguém da lista, edite a função e remova o papel à mão.
--
-- ANTES DE APLICAR: nada. Pode ser aplicada mais de uma vez.
-- VERIFICAÇÃO: 20261231120000_fixed_super_admins_verify.sql
-- ROLLBACK:    20261231120000_fixed_super_admins_rollback.sql
-- =========================================================================================
begin;

-- 1. Lista fixa ------------------------------------------------------------------------------
create or replace function public.bloom_fixed_super_admin_emails()
returns text[]
language sql
immutable
set search_path = public
as $$
  select array[
    'nataliasantos.ingles@gmail.com',
    'teachergiovanabotelho@gmail.com'
  ]::text[]
$$;

revoke all on function public.bloom_fixed_super_admin_emails() from public, anon, authenticated;

-- 2. Regra de concessão ---------------------------------------------------------------------
create or replace function public.bloom_fixed_super_admin_sync(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_user auth.users%rowtype;
  v_email text;
  v_verified boolean;
begin
  select * into v_user from auth.users where id = p_user_id;
  if not found then
    return false;
  end if;

  v_email := lower(btrim(coalesce(v_user.email, '')));
  if v_email = '' or not (v_email = any (public.bloom_fixed_super_admin_emails())) then
    return false;
  end if;
  if v_user.email_confirmed_at is null then
    return false;
  end if;
  if coalesce(v_user.raw_app_meta_data ->> 'bloom_account', '') = 'student' then
    return false;
  end if;

  -- Verificação real: e-mail de confirmação enviado e confirmado depois, ou Google verificado.
  v_verified :=
    (v_user.confirmation_sent_at is not null and v_user.email_confirmed_at >= v_user.confirmation_sent_at)
    or exists (
      select 1
      from auth.identities i
      where i.user_id = p_user_id
        and i.provider = 'google'
        and lower(btrim(coalesce(i.identity_data ->> 'email', ''))) = v_email
        and lower(coalesce(i.identity_data ->> 'email_verified', 'false')) = 'true'
    );
  if not v_verified then
    return false;
  end if;

  insert into public.user_roles (user_id, role)
  values (p_user_id, 'super_admin'::public.app_role)
  on conflict (user_id, role) do nothing;
  return public.has_role(p_user_id, 'super_admin'::public.app_role);
end;
$$;

revoke all on function public.bloom_fixed_super_admin_sync(uuid) from public, anon, authenticated;

-- 3. Gatilhos -------------------------------------------------------------------------------
create or replace function public.bloom_fixed_super_admin_on_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  begin
    perform public.bloom_fixed_super_admin_sync(new.id);
  exception when others then
    raise warning 'bloom_fixed_super_admin: concessão ignorada (%)', sqlstate;
  end;
  return new;
end;
$$;

create or replace function public.bloom_fixed_super_admin_on_identity()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  begin
    perform public.bloom_fixed_super_admin_sync(new.user_id);
  exception when others then
    raise warning 'bloom_fixed_super_admin: concessão ignorada (%)', sqlstate;
  end;
  return new;
end;
$$;

revoke all on function public.bloom_fixed_super_admin_on_user() from public, anon, authenticated;
revoke all on function public.bloom_fixed_super_admin_on_identity() from public, anon, authenticated;

drop trigger if exists bloom_fixed_super_admin_on_user on auth.users;
create trigger bloom_fixed_super_admin_on_user
  after insert or update of email, email_confirmed_at, confirmation_sent_at on auth.users
  for each row
  when (new.email_confirmed_at is not null)
  execute function public.bloom_fixed_super_admin_on_user();

drop trigger if exists bloom_fixed_super_admin_on_identity on auth.identities;
create trigger bloom_fixed_super_admin_on_identity
  after insert or update of identity_data on auth.identities
  for each row
  execute function public.bloom_fixed_super_admin_on_identity();

-- 4. Regularização das contas já existentes (idempotente) ----------------------------------
select u.email, public.bloom_fixed_super_admin_sync(u.id) as super_admin
from auth.users u
where lower(btrim(coalesce(u.email, ''))) = any (public.bloom_fixed_super_admin_emails());

commit;
