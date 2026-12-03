-- =========================================================================================
-- Cobrança recorrente AbacatePay — Etapa 2: tabelas, idempotência e regras de assinatura
-- Aplicação MANUAL no SQL Editor do Supabase. Não usar ferramentas de migração gerenciadas.
-- Nome sugerido para salvar a consulta: "Bloom — AbacatePay cobrança (etapa 2)"
--
-- PRÉ-REQUISITOS
--   20261105040000_roles_plans_manual.sql (teacher_subscriptions, has_role)
--
-- O QUE CRIA
--   1. teacher_subscriptions.access_source ('manual' | 'paid' | NULL): distingue o Pro concedido
--      manualmente do Pro pago. As contas que JÁ são 'pro' recebem 'manual'. A coluna `plan` não é
--      alterada (o trigger de upgrade só dispara em UPDATE OF plan: nenhuma comemoração é gerada).
--   2. billing_subscriptions: um checkout de assinatura (bill_) registrado pelo servidor do Bloom e,
--      depois do pagamento, a assinatura (subs_). Estados guardados: pending, active, grace,
--      cancelled. "suspended" é calculado pela data (billing_effective_status), sem job agendado.
--   3. billing_events: cada webhook recebido, com o id do evento como chave (idempotência).
--   4. Funções:
--        billing_register_checkout  (service_role)  registra o checkout criado pelo servidor;
--        billing_apply_event        (service_role)  aplica um evento de assinatura, de forma atômica
--                                                   e idempotente;
--        billing_effective_status / billing_has_access  (cálculo puro do estado e do acesso);
--        billing_teacher_access     (service_role)  acesso de um professor: manual, pago ou nenhum;
--        my_billing_access          (authenticated) o mesmo, só para o próprio professor.
--
-- REGRAS DE ASSINATURA
--   * Contratação / renovação (subscription.completed, trial_started, renewed) → active.
--   * Falha de pagamento → grace até 5 dias depois do vencimento não pago (o fim do período pago).
--     Falhas repetidas não estendem a carência. Depois dela, o estado efetivo é "suspended": sem
--     acesso às funções pagas até a regularização (uma renovação paga volta a active).
--   * Sem nenhum evento de renovação, uma assinatura active também passa a grace no vencimento e a
--     suspended 5 dias depois (protege contra um webhook perdido).
--   * Cancelamento → cancelled, com acesso até o fim do período já pago (current_period_end).
--     Cancelada é terminal: na AbacatePay ela nunca volta a ficar ativa (reativar = novo checkout).
--   * Eventos repetidos (mesmo id) são ignorados; eventos mais antigos que o último aplicado não
--     mudam o estado; o professor vem sempre do checkout registrado pelo servidor, nunca do payload.
--   * Nada volta para o plano free e nenhum dado do professor é excluído.
--
-- O QUE NÃO MUDA
--   Planos atuais (plan), permissões de acesso, RLS/grants existentes, limite de alunos, Closed
--   Alpha, set_teacher_plan e apply_plan_purchase. Nesta etapa, nenhuma função paga passa a ler
--   billing_*: a ligação com as permissões é uma etapa posterior.
--
-- SEGURANÇA
--   O professor só LÊ as próprias linhas de billing_subscriptions (RLS) e não tem INSERT/UPDATE/
--   DELETE. billing_events não tem acesso para anon/authenticated. As funções que escrevem só
--   podem ser executadas pelo service_role (servidor do Bloom, nunca o navegador).
--
-- Reexecutar o arquivo é seguro (idempotente). Tudo roda em uma transação.
-- =========================================================================================
begin;

-- ----------------------------------------------------------------------------------------
-- 0. Pré-checagens
-- ----------------------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.teacher_subscriptions') is null then
    raise exception 'PRECHECK: public.teacher_subscriptions não existe — aplique 20261105040000_roles_plans_manual.sql antes.';
  end if;
  if to_regclass('public.profiles') is null then
    raise exception 'PRECHECK: public.profiles não existe.';
  end if;
end $$;

-- ----------------------------------------------------------------------------------------
-- 1. Origem do acesso Pro (manual x pago)
-- ----------------------------------------------------------------------------------------
alter table public.teacher_subscriptions add column if not exists access_source text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'teacher_subscriptions_access_source_check') then
    alter table public.teacher_subscriptions
      add constraint teacher_subscriptions_access_source_check
      check (access_source is null or access_source in ('manual', 'paid'));
  end if;
end $$;

comment on column public.teacher_subscriptions.access_source is
  'Origem do Pro: manual (concedido pelo Admin) ou paid (assinatura AbacatePay). NULL em contas free. '
  'Um Pro sem origem paga é tratado como manual e nunca é suspenso pela cobrança.';

-- Contas Pro existentes: concedidas manualmente. Só a coluna nova muda; `plan` fica igual.
update public.teacher_subscriptions
   set access_source = 'manual'
 where plan = 'pro' and access_source is null;

-- ----------------------------------------------------------------------------------------
-- 2. Assinaturas
-- ----------------------------------------------------------------------------------------
create table if not exists public.billing_subscriptions (
  id                       uuid primary key default gen_random_uuid(),
  -- restrict: o histórico de cobrança nunca é apagado junto com o perfil
  teacher_id               uuid not null references public.profiles(id) on delete restrict,
  provider                 text not null default 'abacatepay' check (provider = 'abacatepay'),
  dev_mode                 boolean not null,
  provider_checkout_id     text not null unique check (provider_checkout_id like 'bill\_%'),
  provider_subscription_id text unique check (provider_subscription_id is null or provider_subscription_id like 'subs\_%'),
  provider_customer_id     text,
  method                   text not null check (method in ('PIX', 'CARD')),
  amount_cents             integer not null check (amount_cents > 0),
  currency                 text not null default 'BRL',
  status                   text not null default 'pending'
                           check (status in ('pending', 'active', 'grace', 'cancelled')),
  current_period_start     timestamptz,
  current_period_end       timestamptz,
  next_charge_at           timestamptz,
  grace_until              timestamptz,
  last_payment_failed_at   timestamptz,
  activated_at             timestamptz,
  cancelled_at             timestamptz,
  cancel_policy            text check (cancel_policy is null or cancel_policy in ('NOW', 'NEXT_CYCLE')),
  cancelled_due_to         text,
  last_event_at            timestamptz,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  constraint billing_subscriptions_grace_has_deadline check (status <> 'grace' or grace_until is not null),
  constraint billing_subscriptions_live_has_subscription
    check (status = 'pending' or provider_subscription_id is not null)
);

create index if not exists idx_billing_subscriptions_teacher on public.billing_subscriptions(teacher_id);

comment on table public.billing_subscriptions is
  'Checkouts (bill_) e assinaturas (subs_) AbacatePay. Escrita só pelo servidor (service_role); '
  'o professor lê as próprias linhas. Estado efetivo: billing_effective_status().';

alter table public.billing_subscriptions enable row level security;
revoke all on public.billing_subscriptions from public, anon, authenticated;
grant select on public.billing_subscriptions to authenticated;
grant all on public.billing_subscriptions to service_role;

drop policy if exists "Teachers read own billing subscriptions" on public.billing_subscriptions;
create policy "Teachers read own billing subscriptions"
  on public.billing_subscriptions for select to authenticated
  using (auth.uid() = teacher_id);

-- ----------------------------------------------------------------------------------------
-- 3. Eventos recebidos (idempotência)
-- ----------------------------------------------------------------------------------------
create table if not exists public.billing_events (
  event_id                 text primary key,          -- "id" da entrega (log_...): igual nas retentativas
  provider                 text not null default 'abacatepay',
  event_type               text not null,
  dev_mode                 boolean not null,
  provider_checkout_id     text,
  provider_subscription_id text,
  teacher_id               uuid,
  outcome                  text not null default 'received',
  occurred_at              timestamptz,
  received_at              timestamptz not null default now(),
  payload                  jsonb not null
);

create index if not exists idx_billing_events_subscription on public.billing_events(provider_subscription_id);

comment on table public.billing_events is
  'Webhooks AbacatePay recebidos. A chave event_id descarta retentativas; outcome registra o que foi aplicado.';

alter table public.billing_events enable row level security;
revoke all on public.billing_events from public, anon, authenticated;
grant all on public.billing_events to service_role;

-- ----------------------------------------------------------------------------------------
-- 4. Estado efetivo e acesso (cálculo puro)
-- ----------------------------------------------------------------------------------------
-- Carência: 5 dias após o vencimento não pago.
create or replace function public.billing_effective_status(
  p_status text, p_grace_until timestamptz, p_period_end timestamptz, p_at timestamptz default now())
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_status in ('pending', 'cancelled') then p_status
    when p_status = 'grace' then
      case when p_at >= p_grace_until then 'suspended' else 'grace' end
    when p_status = 'active' and p_period_end is not null and p_at >= p_period_end + interval '5 days' then 'suspended'
    when p_status = 'active' and p_period_end is not null and p_at >= p_period_end then 'grace'
    else p_status
  end
$$;

create or replace function public.billing_has_access(
  p_status text, p_grace_until timestamptz, p_period_end timestamptz, p_at timestamptz default now())
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case public.billing_effective_status(p_status, p_grace_until, p_period_end, p_at)
    when 'active' then true
    when 'grace' then true
    -- cancelada: acesso até o fim do período já pago
    when 'cancelled' then p_period_end is not null and p_at < p_period_end
    else false
  end
$$;

revoke all on function public.billing_effective_status(text, timestamptz, timestamptz, timestamptz) from public, anon;
revoke all on function public.billing_has_access(text, timestamptz, timestamptz, timestamptz) from public, anon;
grant execute on function public.billing_effective_status(text, timestamptz, timestamptz, timestamptz) to authenticated, service_role;
grant execute on function public.billing_has_access(text, timestamptz, timestamptz, timestamptz) to authenticated, service_role;

-- ----------------------------------------------------------------------------------------
-- 5. Registro do checkout (servidor, antes de mandar o professor para a url)
-- ----------------------------------------------------------------------------------------
create or replace function public.billing_register_checkout(
  p_teacher_id uuid, p_checkout_id text, p_customer_id text, p_method text, p_amount_cents integer, p_dev_mode boolean)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
  v_teacher uuid;
begin
  if not exists (select 1 from public.profiles where id = p_teacher_id) then
    raise exception 'BILLING_TEACHER_NOT_FOUND' using errcode = 'P0001';
  end if;

  insert into public.billing_subscriptions
    (teacher_id, dev_mode, provider_checkout_id, provider_customer_id, method, amount_cents)
  values (p_teacher_id, p_dev_mode, p_checkout_id, p_customer_id, upper(p_method), p_amount_cents)
  on conflict (provider_checkout_id) do nothing
  returning id into v_id;

  if v_id is null then
    -- mesmo checkout registrado de novo (a AbacatePay devolve o checkout existente pelo externalId)
    select id, teacher_id into v_id, v_teacher
      from public.billing_subscriptions where provider_checkout_id = p_checkout_id;
    if v_teacher is distinct from p_teacher_id then
      raise exception 'BILLING_CHECKOUT_OWNED_BY_OTHER_TEACHER' using errcode = 'P0001';
    end if;
  end if;
  return v_id;
end;
$$;

-- ----------------------------------------------------------------------------------------
-- 6. Aplicação de um evento de assinatura (atômica e idempotente)
-- ----------------------------------------------------------------------------------------
-- p_event (montado pelo servidor a partir do webhook verificado e da consulta à assinatura):
--   event_id, event_type, dev_mode, occurred_at, checkout_id, subscription_id, customer_id,
--   method, amount_cents, cancel_policy, cancelled_due_to, canceled_at,
--   period_start, period_end, next_charge_at, plan_change_status, payload
-- Retorna { outcome, teacher_id, status }.
create or replace function public.billing_apply_event(p_event jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_event_id   text := nullif(p_event->>'event_id', '');
  v_type       text := p_event->>'event_type';
  v_dev        boolean := (p_event->>'dev_mode')::boolean;
  v_at         timestamptz := coalesce((p_event->>'occurred_at')::timestamptz, now());
  v_checkout   text := nullif(p_event->>'checkout_id', '');
  v_subs       text := nullif(p_event->>'subscription_id', '');
  v_pstart     timestamptz := (p_event->>'period_start')::timestamptz;
  v_pend       timestamptz := (p_event->>'period_end')::timestamptz;
  v_next       timestamptz := (p_event->>'next_charge_at')::timestamptz;
  v_row        public.billing_subscriptions%rowtype;
  v_outcome    text;
  v_due        timestamptz;
  v_inserted   text;
begin
  if v_event_id is null or v_type is null or v_dev is null then
    raise exception 'BILLING_EVENT_INVALID' using errcode = 'P0001';
  end if;

  -- 1) idempotência: a mesma entrega (mesmo id) só é processada uma vez
  insert into public.billing_events
    (event_id, event_type, dev_mode, provider_checkout_id, provider_subscription_id, occurred_at, payload)
  values (v_event_id, v_type, v_dev, v_checkout, v_subs, v_at, coalesce(p_event->'payload', '{}'::jsonb))
  on conflict (event_id) do nothing
  returning event_id into v_inserted;

  if v_inserted is null then
    return jsonb_build_object('outcome', 'duplicate');
  end if;

  -- 2) a assinatura do Bloom: pelo checkout registrado pelo servidor (nunca pelo payload)
  select * into v_row from public.billing_subscriptions
   where provider_checkout_id = v_checkout
      or (v_subs is not null and provider_subscription_id = v_subs)
   order by (provider_checkout_id = v_checkout) desc
   limit 1
   for update;

  if not found then
    v_outcome := 'unknown_checkout';
  elsif v_row.dev_mode is distinct from v_dev then
    v_outcome := 'environment_mismatch';
  elsif v_row.provider_subscription_id is not null and v_subs is not null
        and v_row.provider_subscription_id <> v_subs then
    v_outcome := 'subscription_mismatch';
  elsif v_row.status = 'cancelled' and v_type <> 'subscription.cancelled' then
    v_outcome := 'ignored_cancelled';
  elsif v_row.last_event_at is not null and v_at < v_row.last_event_at
        and v_type <> 'subscription.cancelled' then
    -- chegou fora de ordem: um evento mais novo já definiu o estado
    v_outcome := 'ignored_stale';
  elsif v_row.status = 'pending'
        and v_type in ('subscription.payment_failed', 'subscription.cancelled') and v_subs is null then
    -- sem assinatura criada ainda (o checkout segue aguardando o pagamento): nada a mudar
    v_outcome := 'ignored_pending';
  elsif v_type in ('subscription.completed', 'subscription.trial_started', 'subscription.renewed') then
    update public.billing_subscriptions set
      status                   = 'active',
      provider_subscription_id = coalesce(v_subs, provider_subscription_id),
      provider_customer_id     = coalesce(nullif(p_event->>'customer_id', ''), provider_customer_id),
      method                   = coalesce(nullif(p_event->>'method', ''), method),
      amount_cents             = coalesce((p_event->>'amount_cents')::integer, amount_cents),
      current_period_start     = coalesce(v_pstart, current_period_start),
      current_period_end       = coalesce(v_pend, current_period_end),
      next_charge_at           = coalesce(v_next, next_charge_at),
      grace_until              = null,
      activated_at             = coalesce(activated_at, v_at),
      last_event_at            = v_at,
      updated_at               = now()
    where id = v_row.id;
    v_outcome := case when v_row.status = 'pending' then 'activated' else 'renewed' end;
  elsif v_type = 'subscription.payment_failed' then
    -- vencimento não pago = a data do ciclo que falhou (fim do período pago)
    v_due := coalesce(v_row.next_charge_at, v_row.current_period_end, v_at);
    update public.billing_subscriptions set
      status                 = 'grace',
      provider_subscription_id = coalesce(provider_subscription_id, v_subs),
      -- falhas repetidas não estendem a carência
      grace_until            = case when status = 'grace' then grace_until else v_due + interval '5 days' end,
      last_payment_failed_at = v_at,
      last_event_at          = v_at,
      updated_at             = now()
    where id = v_row.id;
    v_outcome := case when v_row.status = 'grace' then 'payment_failed_again' else 'grace_started' end;
  elsif v_type = 'subscription.cancelled' then
    if v_row.status = 'cancelled' then
      v_outcome := 'already_cancelled';
    else
      update public.billing_subscriptions set
        status                   = 'cancelled',
        provider_subscription_id = coalesce(provider_subscription_id, v_subs),
        cancel_policy            = nullif(p_event->>'cancel_policy', ''),
        cancelled_due_to         = nullif(p_event->>'cancelled_due_to', ''),
        cancelled_at             = coalesce((p_event->>'canceled_at')::timestamptz, v_at),
        -- o acesso segue até o fim do período já pago
        current_period_end       = coalesce(v_pend, current_period_end),
        grace_until              = null,
        last_event_at            = greatest(coalesce(last_event_at, v_at), v_at),
        updated_at               = now()
      where id = v_row.id;
      v_outcome := 'cancelled';
    end if;
  elsif v_type = 'subscription.plan_changed' then
    -- pedido pendente não muda nada; aplicado, o novo valor chega na assinatura
    if coalesce(p_event->>'plan_change_status', '') = 'PENDING' then
      v_outcome := 'plan_change_pending';
    else
      update public.billing_subscriptions set
        amount_cents  = coalesce((p_event->>'amount_cents')::integer, amount_cents),
        last_event_at = v_at,
        updated_at    = now()
      where id = v_row.id;
      v_outcome := 'plan_changed';
    end if;
  else
    v_outcome := 'ignored_event_type';
  end if;

  update public.billing_events
     set outcome = v_outcome, teacher_id = v_row.teacher_id
   where event_id = v_event_id;

  return jsonb_build_object(
    'outcome', v_outcome,
    'teacher_id', v_row.teacher_id,
    'status', (select status from public.billing_subscriptions where id = v_row.id));
end;
$$;

-- ----------------------------------------------------------------------------------------
-- 7. Acesso do professor: manual, pago ou nenhum
-- ----------------------------------------------------------------------------------------
create or replace function public.billing_teacher_access(p_teacher_id uuid, p_at timestamptz default now())
returns table (source text, effective_status text, has_access boolean, access_until timestamptz, subscription_id uuid)
language sql
stable
security invoker
set search_path = ''
as $$
  with paid as (
    select b.id,
           public.billing_effective_status(b.status, b.grace_until, b.current_period_end, p_at) as eff,
           public.billing_has_access(b.status, b.grace_until, b.current_period_end, p_at) as ok,
           case when b.status = 'grace' then b.grace_until
                when b.status = 'active' then b.current_period_end + interval '5 days'
                else b.current_period_end end as until_at,
           coalesce(b.activated_at, b.created_at) as since
      from public.billing_subscriptions b
     where b.teacher_id = p_teacher_id and b.status <> 'pending'
     order by public.billing_has_access(b.status, b.grace_until, b.current_period_end, p_at) desc,
              coalesce(b.activated_at, b.created_at) desc
     limit 1
  ),
  manual as (
    select true as ok
      from public.teacher_subscriptions s
     where s.teacher_id = p_teacher_id and s.plan = 'pro' and s.access_source is distinct from 'paid'
  )
  select 'manual', 'active', true, null::timestamptz, null::uuid
   where exists (select 1 from manual)
  union all
  select 'paid', p.eff, p.ok, p.until_at, p.id
    from paid p
   where not exists (select 1 from manual)
  union all
  select 'none', 'none', false, null::timestamptz, null::uuid
   where not exists (select 1 from manual) and not exists (select 1 from paid)
$$;

create or replace function public.my_billing_access()
returns table (source text, effective_status text, has_access boolean, access_until timestamptz, subscription_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select * from public.billing_teacher_access(auth.uid()) where auth.uid() is not null
$$;

-- Escrita e consulta de terceiros: somente o servidor.
revoke all on function public.billing_register_checkout(uuid, text, text, text, integer, boolean) from public, anon, authenticated;
revoke all on function public.billing_apply_event(jsonb) from public, anon, authenticated;
revoke all on function public.billing_teacher_access(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.billing_register_checkout(uuid, text, text, text, integer, boolean) to service_role;
grant execute on function public.billing_apply_event(jsonb) to service_role;
grant execute on function public.billing_teacher_access(uuid, timestamptz) to service_role;
-- O próprio professor: só o seu acesso.
revoke all on function public.my_billing_access() from public, anon;
grant execute on function public.my_billing_access() to authenticated;

commit;
