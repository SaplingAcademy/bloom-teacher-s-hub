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
--   3. billing_events: cada webhook recebido, com o id do evento como chave (idempotência) e os
--      parâmetros normalizados (params), para reprocessar eventos que chegaram antes do checkout.
--   4. Funções:
--        billing_register_checkout  (service_role)  registra o checkout criado pelo servidor e
--                                                   reprocessa os eventos dele que estavam sem dono;
--        billing_apply_event        (service_role)  recebe um evento, de forma atômica e idempotente;
--        billing_process_event      (service_role)  aplica um evento guardado (uso interno);
--        billing_grace_days / billing_effective_status / billing_has_access  (cálculo puro);
--        billing_teacher_access     (service_role)  acesso de um professor: manual, pago ou nenhum;
--        my_billing_access          (authenticated) o mesmo, só para o próprio professor.
--
-- REGRAS DE ASSINATURA
--   * Contratação paga / renovação (subscription.completed, renewed) → active.
--   * subscription.trial_started NÃO libera acesso: o Bloom não oferece período gratuito. O checkout
--     segue pending até a primeira cobrança paga (renewed).
--   * Pix Automático recusado → grace até 5 dias depois do vencimento não pago (o fim do período
--     pago). Recusas repetidas não estendem a carência. Depois dela, o estado efetivo é "suspended":
--     sem acesso às funções pagas até a regularização (uma renovação paga volta a active).
--   * Cartão recusado → SEM carência do Bloom. A AbacatePay tenta de novo (retryPolicy) e, esgotadas
--     as tentativas, cancela. Sem renovação paga, o cartão fica suspenso no vencimento.
--   * Sem nenhum evento de renovação, uma assinatura active passa no vencimento a grace (Pix, por
--     5 dias) ou direto a suspended (cartão): protege contra um webhook perdido.
--   * Cancelamento → cancelled, com acesso até o fim do período já pago (current_period_end).
--     Cancelada é terminal: na AbacatePay ela nunca volta a ficar ativa (reativar = novo checkout).
--   * Eventos repetidos (mesmo id) são ignorados; eventos mais antigos que o último aplicado não
--     mudam o estado; o professor vem sempre do checkout registrado pelo servidor, nunca do payload.
--   * Evento de checkout ainda não registrado fica guardado como unknown_checkout e é reprocessado
--     quando o checkout é registrado (ou quando a AbacatePay o reenvia). Um lock por checkout
--     serializa registro e webhook, então nenhum evento fica perdido nem é aplicado duas vezes.
--   * Ordem única de bloqueio em todas as funções (evita deadlock): 1) advisory lock do checkout,
--     2) linha de billing_events, 3) linha de billing_subscriptions.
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
  processed_at             timestamptz,
  params                   jsonb,                      -- parâmetros normalizados, para reprocessar
  payload                  jsonb not null              -- cópia de auditoria sem dados pessoais
);

alter table public.billing_events add column if not exists processed_at timestamptz;
alter table public.billing_events add column if not exists params jsonb;
create index if not exists idx_billing_events_unknown_checkout
  on public.billing_events(provider_checkout_id) where outcome = 'unknown_checkout';

create index if not exists idx_billing_events_subscription on public.billing_events(provider_subscription_id);

comment on table public.billing_events is
  'Webhooks AbacatePay recebidos. A chave event_id descarta retentativas; outcome registra o que foi aplicado.';

alter table public.billing_events enable row level security;
revoke all on public.billing_events from public, anon, authenticated;
grant all on public.billing_events to service_role;

-- ----------------------------------------------------------------------------------------
-- 4. Estado efetivo e acesso (cálculo puro)
-- ----------------------------------------------------------------------------------------
-- Versões anteriores deste arquivo (nunca aplicadas em produção) tinham outras assinaturas.
drop function if exists public.billing_teacher_access(uuid, timestamptz);
drop function if exists public.billing_effective_status(text, timestamptz, timestamptz, timestamptz);
drop function if exists public.billing_has_access(text, timestamptz, timestamptz, timestamptz);

-- Carência só no Pix Automático (5 dias após o vencimento não pago). Cartão: 0.
create or replace function public.billing_grace_days(p_method text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case when p_method = 'PIX' then 5 else 0 end
$$;

create or replace function public.billing_effective_status(
  p_status text, p_method text, p_grace_until timestamptz, p_period_end timestamptz, p_at timestamptz default now())
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_status in ('pending', 'cancelled') then p_status
    when p_status = 'grace' then
      case when public.billing_grace_days(p_method) > 0 and p_at < p_grace_until then 'grace' else 'suspended' end
    when p_status = 'active' and p_period_end is not null and p_at >= p_period_end then
      case when p_at < p_period_end + make_interval(days => public.billing_grace_days(p_method))
           then 'grace' else 'suspended' end
    else p_status
  end
$$;

create or replace function public.billing_has_access(
  p_status text, p_method text, p_grace_until timestamptz, p_period_end timestamptz, p_at timestamptz default now())
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case public.billing_effective_status(p_status, p_method, p_grace_until, p_period_end, p_at)
    when 'active' then true
    when 'grace' then true
    -- cancelada: acesso até o fim do período já pago
    when 'cancelled' then p_period_end is not null and p_at < p_period_end
    else false
  end
$$;

revoke all on function public.billing_grace_days(text) from public, anon;
revoke all on function public.billing_effective_status(text, text, timestamptz, timestamptz, timestamptz) from public, anon;
revoke all on function public.billing_has_access(text, text, timestamptz, timestamptz, timestamptz) from public, anon;
grant execute on function public.billing_grace_days(text) to authenticated, service_role;
grant execute on function public.billing_effective_status(text, text, timestamptz, timestamptz, timestamptz) to authenticated, service_role;
grant execute on function public.billing_has_access(text, text, timestamptz, timestamptz, timestamptz) to authenticated, service_role;

-- ----------------------------------------------------------------------------------------
-- 5. Aplicação de um evento guardado (uso interno; atômica)
-- ----------------------------------------------------------------------------------------
-- params (montado pelo servidor a partir do webhook verificado e da consulta à assinatura):
--   event_id, event_type, dev_mode, occurred_at, checkout_id, subscription_id, customer_id,
--   method, amount_cents, cancel_policy, cancelled_due_to, canceled_at,
--   period_start, period_end, next_charge_at, plan_change_status, payload
-- Retorna { outcome, teacher_id, status }.
create or replace function public.billing_process_event(p_event_id text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  p            jsonb;
  v_type       text;
  v_dev        boolean;
  v_at         timestamptz;
  v_checkout   text;
  v_subs       text;
  v_pstart     timestamptz;
  v_pend       timestamptz;
  v_next       timestamptz;
  v_row        public.billing_subscriptions%rowtype;
  v_outcome    text;
  v_due        timestamptz;
begin
  -- ordem de bloqueio: 1) checkout (advisory), 2) evento, 3) assinatura. O checkout guardado no
  -- evento nunca muda, então pode ser lido sem lock antes do advisory lock.
  select e.provider_checkout_id into v_checkout from public.billing_events e where e.event_id = p_event_id;
  if not found then
    raise exception 'BILLING_EVENT_NOT_STORED' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('billing_checkout:' || coalesce(v_checkout, ''), 0));

  select e.params into p from public.billing_events e where e.event_id = p_event_id for update;
  if p is null then
    raise exception 'BILLING_EVENT_NOT_STORED' using errcode = 'P0001';
  end if;

  v_type     := p->>'event_type';
  v_dev      := (p->>'dev_mode')::boolean;
  v_at       := coalesce((p->>'occurred_at')::timestamptz, now());
  v_checkout := nullif(p->>'checkout_id', '');
  v_subs     := nullif(p->>'subscription_id', '');
  v_pstart   := (p->>'period_start')::timestamptz;
  v_pend     := (p->>'period_end')::timestamptz;
  v_next     := (p->>'next_charge_at')::timestamptz;

  -- a assinatura do Bloom: pelo checkout registrado pelo servidor (nunca pelo payload)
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
  elsif v_type = 'subscription.trial_started' then
    -- o Bloom não oferece período gratuito: sem cobrança paga, nada é liberado
    v_outcome := 'ignored_trial_not_offered';
  elsif v_row.last_event_at is not null and v_at < v_row.last_event_at
        and v_type <> 'subscription.cancelled' then
    -- chegou fora de ordem: um evento mais novo já definiu o estado
    v_outcome := 'ignored_stale';
  elsif v_row.status = 'pending'
        and v_type in ('subscription.payment_failed', 'subscription.cancelled') and v_subs is null then
    -- sem assinatura criada ainda (o checkout segue aguardando o pagamento): nada a mudar
    v_outcome := 'ignored_pending';
  elsif v_type in ('subscription.completed', 'subscription.renewed') then
    update public.billing_subscriptions set
      status                   = 'active',
      provider_subscription_id = coalesce(v_subs, provider_subscription_id),
      provider_customer_id     = coalesce(nullif(p->>'customer_id', ''), provider_customer_id),
      method                   = coalesce(nullif(p->>'method', ''), method),
      amount_cents             = coalesce((p->>'amount_cents')::integer, amount_cents),
      current_period_start     = coalesce(v_pstart, current_period_start),
      current_period_end       = coalesce(v_pend, current_period_end),
      next_charge_at           = coalesce(v_next, next_charge_at),
      grace_until              = null,
      activated_at             = coalesce(activated_at, v_at),
      last_event_at            = v_at,
      updated_at               = now()
    where id = v_row.id;
    v_outcome := case when v_row.status = 'pending' then 'activated' else 'renewed' end;
  elsif v_type = 'subscription.payment_failed' and v_row.method = 'PIX' then
    -- Pix Automático: carência de 5 dias após o vencimento não pago (o fim do período pago)
    v_due := coalesce(v_row.next_charge_at, v_row.current_period_end, v_at);
    update public.billing_subscriptions set
      status                   = 'grace',
      provider_subscription_id = coalesce(provider_subscription_id, v_subs),
      -- recusas repetidas não estendem a carência
      grace_until              = case when status = 'grace' then grace_until
                                      else v_due + make_interval(days => public.billing_grace_days('PIX')) end,
      last_payment_failed_at   = v_at,
      last_event_at            = v_at,
      updated_at               = now()
    where id = v_row.id;
    v_outcome := case when v_row.status = 'grace' then 'payment_failed_again' else 'grace_started' end;
  elsif v_type = 'subscription.payment_failed' then
    -- Cartão: sem carência do Bloom; a AbacatePay tenta de novo e cancela ao esgotar as tentativas
    update public.billing_subscriptions set
      provider_subscription_id = coalesce(provider_subscription_id, v_subs),
      last_payment_failed_at   = v_at,
      last_event_at            = v_at,
      updated_at               = now()
    where id = v_row.id;
    v_outcome := 'card_payment_failed';
  elsif v_type = 'subscription.cancelled' then
    if v_row.status = 'cancelled' then
      v_outcome := 'already_cancelled';
    else
      update public.billing_subscriptions set
        status                   = 'cancelled',
        provider_subscription_id = coalesce(provider_subscription_id, v_subs),
        cancel_policy            = nullif(p->>'cancel_policy', ''),
        cancelled_due_to         = nullif(p->>'cancelled_due_to', ''),
        cancelled_at             = coalesce((p->>'canceled_at')::timestamptz, v_at),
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
    if coalesce(p->>'plan_change_status', '') = 'PENDING' then
      v_outcome := 'plan_change_pending';
    else
      update public.billing_subscriptions set
        amount_cents  = coalesce((p->>'amount_cents')::integer, amount_cents),
        last_event_at = v_at,
        updated_at    = now()
      where id = v_row.id;
      v_outcome := 'plan_changed';
    end if;
  else
    v_outcome := 'ignored_event_type';
  end if;

  update public.billing_events
     set outcome = v_outcome, teacher_id = v_row.teacher_id, processed_at = now()
   where event_id = p_event_id;

  return jsonb_build_object(
    'outcome', v_outcome,
    'teacher_id', v_row.teacher_id,
    'status', (select status from public.billing_subscriptions where id = v_row.id));
end;
$$;

-- ----------------------------------------------------------------------------------------
-- 6. Recebimento de um evento (idempotente)
-- ----------------------------------------------------------------------------------------
create or replace function public.billing_apply_event(p_event jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_event_id text := nullif(p_event->>'event_id', '');
  v_type     text := p_event->>'event_type';
  v_dev      boolean := (p_event->>'dev_mode')::boolean;
  v_checkout text := nullif(p_event->>'checkout_id', '');
  v_stored   text;
  v_inserted text;
  v_prev     text;
begin
  if v_event_id is null or v_type is null or v_dev is null then
    raise exception 'BILLING_EVENT_INVALID' using errcode = 'P0001';
  end if;

  -- ordem de bloqueio: 1) checkout (advisory), 2) evento, 3) assinatura — a mesma do registro
  perform pg_advisory_xact_lock(hashtextextended('billing_checkout:' || coalesce(v_checkout, ''), 0));

  insert into public.billing_events
    (event_id, event_type, dev_mode, provider_checkout_id, provider_subscription_id, occurred_at, params, payload)
  values (v_event_id, v_type, v_dev, v_checkout, nullif(p_event->>'subscription_id', ''),
          coalesce((p_event->>'occurred_at')::timestamptz, now()), p_event - 'payload',
          coalesce(p_event->'payload', '{}'::jsonb))
  on conflict (event_id) do nothing
  returning event_id into v_inserted;

  if v_inserted is null then
    -- a mesma entrega (mesmo id) só é aplicada uma vez; só um evento ainda sem dono é tentado de novo,
    -- sempre com os parâmetros da primeira entrega
    -- o checkout guardado vale (parâmetros da primeira entrega); se diferir, seu lock vem antes da linha
    select provider_checkout_id into v_stored from public.billing_events where event_id = v_event_id;
    if v_stored is distinct from v_checkout then
      perform pg_advisory_xact_lock(hashtextextended('billing_checkout:' || coalesce(v_stored, ''), 0));
    end if;
    select outcome into v_prev from public.billing_events where event_id = v_event_id for update;
    if v_prev is distinct from 'unknown_checkout' then
      return jsonb_build_object('outcome', 'duplicate');
    end if;
  end if;

  return public.billing_process_event(v_event_id);
end;
$$;

-- ----------------------------------------------------------------------------------------
-- 7. Registro do checkout (servidor, antes de mandar o professor para a url)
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
  v_event record;
begin
  if not exists (select 1 from public.profiles where id = p_teacher_id) then
    raise exception 'BILLING_TEACHER_NOT_FOUND' using errcode = 'P0001';
  end if;

  -- serializa com webhooks do mesmo checkout: um evento sem dono gravado antes é reprocessado abaixo
  perform pg_advisory_xact_lock(hashtextextended('billing_checkout:' || coalesce(p_checkout_id, ''), 0));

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

  -- eventos que chegaram antes do registro: aplicados agora, na ordem em que aconteceram
  for v_event in
    select event_id from public.billing_events
     where provider_checkout_id = p_checkout_id and outcome = 'unknown_checkout'
     order by occurred_at nulls last, received_at, event_id
  loop
    perform public.billing_process_event(v_event.event_id);
  end loop;

  return v_id;
end;
$$;

-- ----------------------------------------------------------------------------------------
-- 8. Acesso do professor: manual, pago ou nenhum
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
           public.billing_effective_status(b.status, b.method, b.grace_until, b.current_period_end, p_at) as eff,
           public.billing_has_access(b.status, b.method, b.grace_until, b.current_period_end, p_at) as ok,
           case when b.status = 'grace' then b.grace_until
                when b.status = 'active'
                  then b.current_period_end + make_interval(days => public.billing_grace_days(b.method))
                else b.current_period_end end as until_at
      from public.billing_subscriptions b
     where b.teacher_id = p_teacher_id and b.status <> 'pending'
     order by public.billing_has_access(b.status, b.method, b.grace_until, b.current_period_end, p_at) desc,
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
revoke all on function public.billing_process_event(text) from public, anon, authenticated;
revoke all on function public.billing_register_checkout(uuid, text, text, text, integer, boolean) from public, anon, authenticated;
revoke all on function public.billing_apply_event(jsonb) from public, anon, authenticated;
revoke all on function public.billing_teacher_access(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.billing_process_event(text) to service_role;
grant execute on function public.billing_register_checkout(uuid, text, text, text, integer, boolean) to service_role;
grant execute on function public.billing_apply_event(jsonb) to service_role;
grant execute on function public.billing_teacher_access(uuid, timestamptz) to service_role;
-- O próprio professor: só o seu acesso.
revoke all on function public.my_billing_access() from public, anon;
grant execute on function public.my_billing_access() to authenticated;

commit;
