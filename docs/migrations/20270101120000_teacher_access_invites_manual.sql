-- =========================================================================================
-- Convites de acesso gratuito para professores (sem cartão, sem AbacatePay)
-- Aplicação MANUAL no SQL Editor do Supabase. Não usar ferramentas de migração gerenciadas.
-- Nome sugerido para salvar a consulta: "Bloom — Convites de acesso gratuito (aplicação)"
--
-- PRÉ-REQUISITOS (já aplicados em produção):
--   20261105040000 (has_role), 20261203–20261206 (cobrança, teacher_has_pro_access,
--   billing_trial_eligible), 20261207 (bloqueio de gravações), 20261208 (isolamento do aluno),
--   20261214 (billing_checkout_leases), 20261218/20261221 (paywall de contas novas),
--   20261223/20261224 (bloqueio de leitura e lista revisada de RPCs).
--
-- O QUE FAZ
--   1. Tabelas internas teacher_access_invites (convites) e teacher_access_invite_actions
--      (auditoria). Sem nenhum privilégio para anon/authenticated: só as funções abaixo leem e
--      gravam. O link guarda só o sha256 do código (~244 bits aleatórios), de uso único.
--   2. Funções de administração (somente super_admin, conferido no banco a cada chamada):
--      admin_create_teacher_invite, admin_regenerate_teacher_invite_link,
--      admin_extend_teacher_invite, admin_revoke_teacher_invite, admin_list_teacher_invites.
--      Toda ação fica registrada em teacher_access_invite_actions.
--   3. teacher_invite_activate(código): o professor logado ativa o convite. Exige e-mail
--      verificado (auth.users.email_confirmed_at) igual ao e-mail convidado, link válido, conta
--      de professor, nenhuma assinatura/teste em andamento, nenhum checkout pendente de qualquer
--      idade (mesmo lock por professor do billing_claim_checkout) e nenhum convite já usado pela conta (um período gratuito por conta).
--   4. Acesso: um convite ativo vale como Pro efetivo em teacher_has_pro_access (mesma assinatura;
--      o resto da regra fica igual). Assim o portão de acesso (billing_access_gate/my_access_gate),
--      as rotas protegidas, o bloqueio de gravações e de leitura, o Placement e o limite de alunos
--      liberam tudo durante o período — sem isenção permanente e sem tocar em
--      teacher_subscriptions, billing_subscriptions ou na AbacatePay. Ao vencer (ou ao revogar),
--      a conta volta exatamente à regra de antes; assinatura paga nunca é alterada.
--   5. billing_trial_eligible: conta que já ativou um convite não recebe também o teste grátis
--      de 4 dias com cartão (produção). Para os demais professores nada muda.
--   6. my_teacher_invite(): situação do convite do próprio professor (tela de fim do período).
--
-- O QUE NÃO MUDA
--   Trial convencional, preços, checkout, webhook, reconciliação, assinaturas existentes, planos,
--   RLS das demais tabelas, isenções. Nenhum dado existente é alterado.
--
-- ROLLBACK: docs/migrations/20270101120000_teacher_access_invites_rollback.sql
-- Reexecutar este arquivo é seguro (idempotente). Tudo roda em uma transação.
-- =========================================================================================

begin;
set local client_min_messages = warning;

-- 0. Pré-verificações -----------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.has_role(uuid, public.app_role)') is null then
    raise exception 'PRECHECK: aplique antes 20261105040000_roles_plans_manual.sql';
  end if;
  if to_regprocedure('public.teacher_has_pro_access(uuid)') is null
     or to_regprocedure('public.billing_trial_eligible(uuid, boolean)') is null
     or to_regprocedure('public.billing_trial_access(text, timestamptz, timestamptz, timestamptz, timestamptz)') is null
     or to_regprocedure('public.billing_has_access(text, text, timestamptz, timestamptz, timestamptz)') is null then
    raise exception 'PRECHECK: aplique antes as migrations de cobrança (20261203–20261212)';
  end if;
  if to_regclass('public.billing_checkout_leases') is null then
    raise exception 'PRECHECK: aplique antes 20261214120000_billing_single_subscription_manual.sql';
  end if;
  if to_regclass('public.bloom_write_gate_exemptions') is null then
    raise exception 'PRECHECK: aplique antes 20261207120000_subscription_write_gate_manual.sql';
  end if;
  if to_regprocedure('public.bloom_student_isolate(regclass)') is null
     or to_regprocedure('public.bloom_student_lock_functions()') is null then
    raise exception 'PRECHECK: aplique antes 20261208120000_bloom_student_portal_manual.sql';
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'auth' and table_name = 'users' and column_name = 'email_confirmed_at') then
    raise exception 'PRECHECK: auth.users.email_confirmed_at não encontrado';
  end if;
end $$;

-- 1. Tabelas ----------------------------------------------------------------------------------
create table if not exists public.teacher_access_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null
    check (email = lower(btrim(email)) and length(email) <= 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  teacher_name text not null check (length(btrim(teacher_name)) between 1 and 120),
  duration_days integer not null check (duration_days between 1 and 365),
  token_hash text unique check (token_hash ~ '^[0-9a-f]{64}$'),
  link_expires_at timestamptz not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  activated_at timestamptz,
  teacher_id uuid references auth.users (id) on delete set null,
  access_ends_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid,
  revoke_reason text check (revoke_reason is null or length(revoke_reason) <= 300),
  updated_at timestamptz not null default now(),
  constraint teacher_access_invites_activation check ((activated_at is null) = (access_ends_at is null)),
  constraint teacher_access_invites_used_link check (activated_at is null or token_hash is null)
);
comment on table public.teacher_access_invites is
  'Convites de acesso gratuito (super_admin). Interna: só funções SECURITY DEFINER leem e gravam.';
-- um período gratuito por conta: uma conta só ativa um convite
create unique index if not exists teacher_access_invites_one_per_account
  on public.teacher_access_invites (teacher_id) where activated_at is not null and teacher_id is not null;
create index if not exists teacher_access_invites_email_idx on public.teacher_access_invites (email);
create index if not exists teacher_access_invites_created_idx on public.teacher_access_invites (created_at desc);

create table if not exists public.teacher_access_invite_actions (
  id bigint generated always as identity primary key,
  invite_id uuid references public.teacher_access_invites (id) on delete set null,
  action text not null
    check (action in ('create', 'regenerate_link', 'extend', 'revoke', 'activate', 'activation_refused')),
  actor_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
comment on table public.teacher_access_invite_actions is
  'Auditoria dos convites de acesso gratuito (códigos, datas e ids; nunca o código do link).';
create index if not exists teacher_access_invite_actions_invite_idx
  on public.teacher_access_invite_actions (invite_id, created_at desc);

alter table public.teacher_access_invites enable row level security;
alter table public.teacher_access_invite_actions enable row level security;
revoke all on public.teacher_access_invites from public, anon, authenticated;
revoke all on public.teacher_access_invite_actions from public, anon, authenticated;
grant select on public.teacher_access_invites to service_role;
grant select on public.teacher_access_invite_actions to service_role;

-- Bloqueio de gravações: isentas (sem privilégio de cliente; gravadas só pelas funções abaixo,
-- inclusive na ativação por conta ainda sem assinatura). Isolamento do aluno: barreira padrão.
insert into public.bloom_write_gate_exemptions (table_name, reason)
values ('teacher_access_invites', 'interna: sem privilégio de cliente; gravada só por RPCs de convite (super_admin e ativação do próprio professor)'),
       ('teacher_access_invite_actions', 'auditoria interna: sem privilégio de cliente; gravada só pelas RPCs de convite')
on conflict (table_name) do nothing;
select public.bloom_student_isolate('public.teacher_access_invites');
select public.bloom_student_isolate('public.teacher_access_invite_actions');

-- 2. Auxiliares internas ------------------------------------------------------------------------
-- Fim do acesso gratuito vigente da conta (null = sem convite ativo). Interna.
create or replace function public.teacher_invite_access_until(p_teacher_id uuid, p_at timestamptz default now())
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select i.access_ends_at
    from public.teacher_access_invites i
   where p_teacher_id is not null and i.teacher_id = p_teacher_id
     and i.activated_at is not null and i.revoked_at is null and i.access_ends_at > p_at
   order by i.access_ends_at desc
   limit 1
$$;
revoke all on function public.teacher_invite_access_until(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.teacher_invite_access_until(uuid, timestamptz) to service_role;

-- Situação de um convite em um instante.
create or replace function public.teacher_invite_status(
  p_activated_at timestamptz, p_access_ends_at timestamptz, p_link_expires_at timestamptz,
  p_revoked_at timestamptz, p_at timestamptz default now())
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_revoked_at is not null then 'revoked'
    when p_activated_at is not null and p_access_ends_at > p_at then 'active'
    when p_activated_at is not null then 'expired'
    when p_link_expires_at <= p_at then 'link_expired'
    else 'pending' end
$$;
revoke all on function public.teacher_invite_status(timestamptz, timestamptz, timestamptz, timestamptz, timestamptz) from public, anon;
grant execute on function public.teacher_invite_status(timestamptz, timestamptz, timestamptz, timestamptz, timestamptz) to authenticated, service_role;

create or replace function public.teacher_invite_require_admin()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not public.has_role(v_uid, 'super_admin'::public.app_role) then
    raise exception 'ADMIN_ONLY' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;
revoke all on function public.teacher_invite_require_admin() from public, anon, authenticated;

create or replace function public.teacher_invite_new_token()
returns text
language sql
volatile
set search_path = ''
as $$
  select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
$$;
revoke all on function public.teacher_invite_new_token() from public, anon, authenticated;

create or replace function public.teacher_invite_hash(p_token text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(sha256(convert_to(lower(btrim(coalesce(p_token, ''))), 'UTF8')), 'hex')
$$;
revoke all on function public.teacher_invite_hash(text) from public, anon, authenticated;

-- 3. Administração (somente super_admin) --------------------------------------------------------
create or replace function public.admin_create_teacher_invite(
  p_email text, p_teacher_name text, p_duration_days integer default 30)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_admin uuid := public.teacher_invite_require_admin();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_name text := btrim(coalesce(p_teacher_name, ''));
  v_days integer := coalesce(p_duration_days, 30);
  v_token text;
  v_id uuid;
  v_link_until timestamptz := now() + interval '30 days';
begin
  if length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'INVITE_INVALID_EMAIL' using errcode = '22023';
  end if;
  if length(v_name) not between 1 and 120 then
    raise exception 'INVITE_INVALID_NAME' using errcode = '22023';
  end if;
  if v_days not between 1 and 365 then
    raise exception 'INVITE_INVALID_DURATION' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('teacher_invite_email:' || v_email, 0));
  -- um convite aberto (link válido ou acesso em curso) por e-mail
  if exists (select 1 from public.teacher_access_invites i
              where i.email = v_email
                and public.teacher_invite_status(i.activated_at, i.access_ends_at, i.link_expires_at, i.revoked_at)
                    in ('pending', 'active')) then
    raise exception 'INVITE_ALREADY_OPEN' using errcode = 'P0001';
  end if;

  v_token := public.teacher_invite_new_token();
  insert into public.teacher_access_invites (email, teacher_name, duration_days, token_hash, link_expires_at, created_by)
  values (v_email, v_name, v_days, public.teacher_invite_hash(v_token), v_link_until, v_admin)
  returning id into v_id;
  insert into public.teacher_access_invite_actions (invite_id, action, actor_id, details)
  values (v_id, 'create', v_admin, jsonb_build_object('duration_days', v_days, 'link_expires_at', v_link_until));

  -- o código só é devolvido aqui; o banco guarda apenas o sha256
  return jsonb_build_object('invite_id', v_id, 'token', v_token, 'link_expires_at', v_link_until);
end;
$$;

create or replace function public.admin_regenerate_teacher_invite_link(p_invite_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_admin uuid := public.teacher_invite_require_admin();
  v_row public.teacher_access_invites%rowtype;
  v_token text;
  v_link_until timestamptz := now() + interval '30 days';
begin
  select * into v_row from public.teacher_access_invites where id = p_invite_id for update;
  if not found then
    raise exception 'INVITE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_row.revoked_at is not null or v_row.activated_at is not null then
    raise exception 'INVITE_NOT_PENDING' using errcode = 'P0001';
  end if;
  v_token := public.teacher_invite_new_token();
  update public.teacher_access_invites
     set token_hash = public.teacher_invite_hash(v_token), link_expires_at = v_link_until, updated_at = now()
   where id = p_invite_id;
  insert into public.teacher_access_invite_actions (invite_id, action, actor_id, details)
  values (p_invite_id, 'regenerate_link', v_admin, jsonb_build_object('link_expires_at', v_link_until));
  return jsonb_build_object('invite_id', p_invite_id, 'token', v_token, 'link_expires_at', v_link_until);
end;
$$;

-- Prorroga: convite ativo ou vencido → fim = max(fim, agora) + dias; pendente → mais dias.
create or replace function public.admin_extend_teacher_invite(p_invite_id uuid, p_days integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_admin uuid := public.teacher_invite_require_admin();
  v_row public.teacher_access_invites%rowtype;
  v_ends timestamptz;
  v_days integer;
begin
  if coalesce(p_days, 0) not between 1 and 365 then
    raise exception 'INVITE_INVALID_DURATION' using errcode = '22023';
  end if;
  select * into v_row from public.teacher_access_invites where id = p_invite_id for update;
  if not found then
    raise exception 'INVITE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_row.revoked_at is not null then
    raise exception 'INVITE_REVOKED' using errcode = 'P0001';
  end if;

  if v_row.activated_at is not null then
    if v_row.teacher_id is null then
      raise exception 'INVITE_ACCOUNT_DELETED' using errcode = 'P0001';
    end if;
    v_ends := greatest(v_row.access_ends_at, now()) + make_interval(days => p_days);
    if v_ends > now() + interval '366 days' then
      raise exception 'INVITE_EXTENSION_TOO_LONG' using errcode = '22023';
    end if;
    update public.teacher_access_invites set access_ends_at = v_ends, updated_at = now() where id = p_invite_id;
    insert into public.teacher_access_invite_actions (invite_id, action, actor_id, details)
    values (p_invite_id, 'extend', v_admin,
            jsonb_build_object('days', p_days, 'previous_ends_at', v_row.access_ends_at, 'access_ends_at', v_ends));
    return jsonb_build_object('invite_id', p_invite_id, 'access_ends_at', v_ends);
  end if;

  v_days := v_row.duration_days + p_days;
  if v_days > 365 then
    raise exception 'INVITE_EXTENSION_TOO_LONG' using errcode = '22023';
  end if;
  update public.teacher_access_invites set duration_days = v_days, updated_at = now() where id = p_invite_id;
  insert into public.teacher_access_invite_actions (invite_id, action, actor_id, details)
  values (p_invite_id, 'extend', v_admin,
          jsonb_build_object('days', p_days, 'previous_duration_days', v_row.duration_days, 'duration_days', v_days));
  return jsonb_build_object('invite_id', p_invite_id, 'duration_days', v_days);
end;
$$;

-- Revoga: o link deixa de valer e o acesso gratuito termina agora. Assinaturas não são tocadas.
create or replace function public.admin_revoke_teacher_invite(p_invite_id uuid, p_reason text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_admin uuid := public.teacher_invite_require_admin();
  v_row public.teacher_access_invites%rowtype;
  v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 300), '');
begin
  select * into v_row from public.teacher_access_invites where id = p_invite_id for update;
  if not found then
    raise exception 'INVITE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_row.revoked_at is not null then
    return jsonb_build_object('invite_id', p_invite_id, 'revoked_at', v_row.revoked_at, 'already', true);
  end if;
  update public.teacher_access_invites
     set revoked_at = now(), revoked_by = v_admin, revoke_reason = v_reason, token_hash = null, updated_at = now()
   where id = p_invite_id;
  insert into public.teacher_access_invite_actions (invite_id, action, actor_id, details)
  values (p_invite_id, 'revoke', v_admin,
          jsonb_build_object('previous_status',
            public.teacher_invite_status(v_row.activated_at, v_row.access_ends_at, v_row.link_expires_at, null),
            'reason', v_reason));
  return jsonb_build_object('invite_id', p_invite_id, 'revoked_at', now(), 'already', false);
end;
$$;

create or replace function public.admin_list_teacher_invites()
returns table (
  id uuid, email text, teacher_name text, duration_days integer, status text,
  created_at timestamptz, link_expires_at timestamptz, activated_at timestamptz, access_ends_at timestamptz,
  days_remaining integer, teacher_id uuid, revoked_at timestamptz, revoke_reason text, last_action_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.teacher_invite_require_admin();
  return query
    select i.id, i.email, i.teacher_name, i.duration_days,
           public.teacher_invite_status(i.activated_at, i.access_ends_at, i.link_expires_at, i.revoked_at),
           i.created_at, i.link_expires_at, i.activated_at, i.access_ends_at,
           case when i.revoked_at is null and i.access_ends_at > now()
                then ceil(extract(epoch from (i.access_ends_at - now())) / 86400)::integer
                when i.activated_at is null and i.revoked_at is null then i.duration_days
                else 0 end,
           i.teacher_id, i.revoked_at, i.revoke_reason,
           (select max(a.created_at) from public.teacher_access_invite_actions a where a.invite_id = i.id)
      from public.teacher_access_invites i
     order by i.created_at desc
     limit 500;
end;
$$;

-- 4. Ativação pelo professor -------------------------------------------------------------------
-- Devolve {ok, code, ...}. Recusas esperadas não levantam erro, para ficarem na auditoria.
create or replace function public.teacher_invite_activate(p_token text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_hash text;
  v_row public.teacher_access_invites%rowtype;
  v_user record;
  v_code text;
  v_ends timestamptz;
  v_mask text;
begin
  if v_uid is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  if coalesce(lower(btrim(p_token)), '') !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'code', 'invalid');
  end if;
  v_hash := public.teacher_invite_hash(p_token);

  -- mesma ordem de bloqueio do checkout: 1) professor (produção), 2) convite
  perform pg_advisory_xact_lock(hashtextextended('billing_teacher:' || v_uid::text || ':false', 0));
  select * into v_row from public.teacher_access_invites where token_hash = v_hash for update;
  if not found then
    -- link inexistente, já usado, regenerado ou revogado (o hash é apagado ao usar/revogar)
    insert into public.teacher_access_invite_actions (invite_id, action, actor_id, details)
    values (null, 'activation_refused', v_uid, jsonb_build_object('code', 'invalid'));
    return jsonb_build_object('ok', false, 'code', 'invalid');
  end if;

  select u.email, u.email_confirmed_at, u.raw_app_meta_data into v_user from auth.users u where u.id = v_uid;
  v_mask := regexp_replace(v_row.email, '^(.)[^@]*@.*(\.[^.]+)$', '\1•••@•••\2');

  v_code := case
    when v_row.revoked_at is not null then 'revoked'
    when v_row.link_expires_at <= now() then 'link_expired'
    when coalesce(v_user.raw_app_meta_data ->> 'bloom_account', '') = 'student'
         or not exists (select 1 from public.profiles p where p.id = v_uid) then 'not_teacher'
    when v_user.email is null or lower(btrim(v_user.email)) <> v_row.email then 'email_mismatch'
    when v_user.email_confirmed_at is null then 'email_not_verified'
    when public.has_role(v_uid, 'super_admin'::public.app_role) then 'already_has_access'
    when exists (select 1 from public.teacher_access_invites o
                  where o.teacher_id = v_uid and o.activated_at is not null) then 'already_used_invite'
    -- assinatura, teste ou checkout em andamento (mesmo critério do billing_claim_checkout)
    when exists (select 1 from public.billing_subscriptions b
                  where b.teacher_id = v_uid and b.dev_mode = false
                    and (b.status = 'trialing'
                         or (b.status in ('active', 'grace')
                             and coalesce(greatest(b.current_period_end, b.grace_until), b.activated_at, b.created_at)
                                 > now() - interval '15 days')
                         or public.billing_has_access(b.status, b.method, b.grace_until, b.current_period_end, now())
                         or public.billing_trial_access(b.status, b.cancel_requested_at, b.trial_ends_at, b.activated_at, now())))
      then 'subscription_conflict'
    -- checkout pendente de QUALQUER idade: checkouts de assinatura não expiram na AbacatePay
    -- (ficam PENDING até o pagamento), então a idade nunca prova que não é mais pagável. Mesma regra
    -- de account_deletion_execute / isOpenCheckout: só deixa de contar quando um evento confirmado
    -- do webhook o tira de 'pending' (pago → active/trialing, duplicado → duplicate); antes disso,
    -- bloqueia. Um checkout abandonado precisa ser encerrado na AbacatePay e resolvido no Bloom.
    when exists (select 1 from public.billing_subscriptions b
                  where b.teacher_id = v_uid and b.dev_mode = false and b.status = 'pending')
         or exists (select 1 from public.billing_checkout_leases l
                     where l.teacher_id = v_uid and l.dev_mode = false and l.expires_at > now())
      then 'checkout_conflict'
    when public.teacher_has_pro_access(v_uid) then 'already_has_access'
    else null end;

  if v_code is not null then
    insert into public.teacher_access_invite_actions (invite_id, action, actor_id, details)
    values (v_row.id, 'activation_refused', v_uid, jsonb_build_object('code', v_code));
    return jsonb_build_object('ok', false, 'code', v_code,
                              'invited_email', case when v_code = 'email_mismatch' then v_mask end);
  end if;

  v_ends := now() + make_interval(days => v_row.duration_days);
  update public.teacher_access_invites
     set activated_at = now(), teacher_id = v_uid, access_ends_at = v_ends, token_hash = null, updated_at = now()
   where id = v_row.id;
  insert into public.teacher_access_invite_actions (invite_id, action, actor_id, details)
  values (v_row.id, 'activate', v_uid, jsonb_build_object('access_ends_at', v_ends, 'duration_days', v_row.duration_days));
  return jsonb_build_object('ok', true, 'code', 'activated', 'access_ends_at', v_ends, 'duration_days', v_row.duration_days);
end;
$$;

-- Convite do próprio professor (o mais recente ativado): situação, início, fim e dias restantes.
create or replace function public.my_teacher_invite()
returns table (status text, activated_at timestamptz, access_ends_at timestamptz, days_remaining integer)
language sql
stable
security definer
set search_path = ''
as $$
  select public.teacher_invite_status(i.activated_at, i.access_ends_at, i.link_expires_at, i.revoked_at),
         i.activated_at, i.access_ends_at,
         case when i.revoked_at is null and i.access_ends_at > now()
              then ceil(extract(epoch from (i.access_ends_at - now())) / 86400)::integer else 0 end
    from public.teacher_access_invites i
   where auth.uid() is not null and i.teacher_id = auth.uid() and i.activated_at is not null
   order by i.activated_at desc
   limit 1
$$;

revoke all on function public.admin_create_teacher_invite(text, text, integer) from public, anon;
revoke all on function public.admin_regenerate_teacher_invite_link(uuid) from public, anon;
revoke all on function public.admin_extend_teacher_invite(uuid, integer) from public, anon;
revoke all on function public.admin_revoke_teacher_invite(uuid, text) from public, anon;
revoke all on function public.admin_list_teacher_invites() from public, anon;
revoke all on function public.teacher_invite_activate(text) from public, anon;
revoke all on function public.my_teacher_invite() from public, anon;
grant execute on function public.admin_create_teacher_invite(text, text, integer) to authenticated;
grant execute on function public.admin_regenerate_teacher_invite_link(uuid) to authenticated;
grant execute on function public.admin_extend_teacher_invite(uuid, integer) to authenticated;
grant execute on function public.admin_revoke_teacher_invite(uuid, text) to authenticated;
grant execute on function public.admin_list_teacher_invites() to authenticated;
grant execute on function public.teacher_invite_activate(text) to authenticated;
grant execute on function public.my_teacher_invite() to authenticated;

-- 5. Integração com o acesso existente ---------------------------------------------------------
-- Igual a 20261205120000, mais: convite ativo vale como Pro efetivo enquanto durar.
create or replace function public.teacher_has_pro_access(_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select _user_id is not null and (
    exists (
      select 1 from public.teacher_subscriptions s
       where s.teacher_id = _user_id and s.plan = 'pro'
         and (s.access_source is distinct from 'paid'      -- Pro manual: inalterado
              or coalesce((select a.has_access from public.billing_teacher_access(_user_id) a
                            where a.source = 'paid' limit 1), false))
    )
    -- 20270101120000: acesso gratuito por convite (temporário; nunca isenção permanente)
    or public.teacher_invite_access_until(_user_id) is not null
  )
$$;

-- Igual a 20261206120000, mais: conta que já ativou convite não ganha também o teste com cartão.
create or replace function public.billing_trial_eligible(p_teacher_id uuid, p_dev_mode boolean)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select not exists (
    select 1 from public.billing_subscriptions b
     where b.teacher_id = p_teacher_id and b.dev_mode = p_dev_mode
       and (b.status <> 'pending' or b.trial_ends_at is not null)
  )
  and (p_dev_mode or not exists (
    select 1 from public.teacher_access_invites i
     where i.teacher_id = p_teacher_id and i.activated_at is not null
  ))
$$;
revoke all on function public.billing_trial_eligible(uuid, boolean) from public, anon, authenticated;
grant execute on function public.billing_trial_eligible(uuid, boolean) to service_role;

-- 6. Bloqueio de leitura: as RPCs novas são de conta/administração (precisam funcionar para quem
-- ainda não assinou, para ativar o convite e ver o fim do período) → lista revisada.
do $$
declare
  names text[];
begin
  if to_regprocedure('bloom_gated.reviewed_open_names()') is null then
    return;
  end if;
  select array_agg(distinct x order by x) into names
    from unnest(bloom_gated.reviewed_open_names() || array[
      'admin_create_teacher_invite', 'admin_extend_teacher_invite', 'admin_list_teacher_invites',
      'admin_regenerate_teacher_invite_link', 'admin_revoke_teacher_invite', 'my_teacher_invite',
      'teacher_invite_activate', 'teacher_invite_status']::text[]) x;
  execute format($f$
    create or replace function bloom_gated.reviewed_open_names()
    returns text[]
    language sql
    immutable
    set search_path = ''
    as $b$ select %L::text[] $b$ $f$, names);
  revoke all on function bloom_gated.reviewed_open_names() from public, anon, authenticated;
  grant execute on function bloom_gated.reviewed_open_names() to service_role;
end $$;

-- Nenhuma SECURITY DEFINER nova executável pelo papel do aluno.
select public.bloom_student_lock_functions();

commit;
