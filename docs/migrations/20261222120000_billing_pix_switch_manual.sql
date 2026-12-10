-- =========================================================================================
-- Troca cartão → Pix Automático durante o teste grátis (AbacatePay), sem assinatura duplicada
-- Aplicação MANUAL no SQL Editor do Supabase. Não usar ferramentas de migração gerenciadas.
-- Nome sugerido para salvar a consulta: "Bloom — Troca para Pix Automático (aplicação)"
--
-- PRÉ-REQUISITOS
--   20261203120000 … 20261207120000, 20261212120000 e 20261214120000 (assinatura única).
--
-- POR QUE É UM FLUXO PRÓPRIO (documentação oficial da AbacatePay, v2)
--   - Não existe API para trocar a forma de pagamento de uma assinatura: /subscriptions/change-plan
--     só troca produtos (e no Pix Automático só para o mesmo valor). O portal do cliente só troca
--     o cartão. Trocar cartão → Pix exige CANCELAR a assinatura do cartão e CRIAR outra no Pix.
--   - Pix Automático não tem teste grátis: a autorização no app do banco já paga a 1ª cobrança.
--     Os dias restantes do teste NÃO são preservados (a nova assinatura começa paga na autorização).
--   - Cancelar a assinatura do cartão durante o teste não cobra nada (cancelamento pela API = NOW).
--
-- O QUE FAZ
--   1. billing_claim_method_switch: sob a mesma trava por professor do checkout único, só aceita
--      o pedido quando a assinatura viva é UM teste grátis de cartão, ainda sem cobrança
--      (activated_at nulo), sem cancelamento pedido, sem troca já confirmada e com a 1ª cobrança a
--      mais de billing_pix_switch_min_hours() (24 h). Reaproveita o checkout Pix da troca criado
--      há menos de 30 min, ou reserva UMA criação (billing_checkout_leases).
--   2. billing_register_switch_checkout: registra o checkout Pix (billing_register_claimed_checkout,
--      sem teste grátis) com switch_from = a assinatura do cartão e abre o pedido em
--      billing_method_switches (auditoria, somente service_role).
--   3. Webhook (billing_process_event): o cartão NUNCA é cancelado antes da confirmação do Pix.
--      Só quando a AbacatePay confirma a 1ª cobrança Pix paga (subscription.completed, verificado)
--      e o cartão continua no teste, sem cobrança e antes do fim do teste
--      (billing_switch_can_confirm), o Pix vira a assinatura legítima ('switch_confirmed') e o
--      cartão é marcado como substituído (superseded_by). O servidor então cancela o cartão na
--      AbacatePay (billing_switch_cancel_target/billing_switch_record_cancel; falha → 5xx e a
--      AbacatePay reenvia). O status do cartão só vira 'cancelled' com o webhook
--      subscription.cancelled. Fora dessas condições (cartão já cobrado, teste encerrado, outra
--      assinatura viva) o Pix segue a regra existente de duplicata: sem acesso, cancelado na
--      AbacatePay e com reembolso marcado para decisão administrativa.
--      Cobrança no cartão substituído (cancelamento falhou/atrasou) → 'superseded_charged':
--      nunca uma segunda assinatura ativa; refund_status = 'required' + admin_action_required.
--   4. Um teste grátis por conta continua valendo: o checkout Pix da troca nunca tem teste.
--   5. teacher_payment_preferences: a preferência do professor (cartão ou Pix) perguntada cedo no
--      teste e usada no lembrete do último dia. Só preferência: nunca muda cobrança nem acesso.
--
-- O QUE NÃO MUDA
--   Preços, produtos, teste de 4 dias, regras de acesso/Pro, checkout normal (billing_claim_checkout
--   continua recusando novos checkouts com assinatura viva), duplicatas, RLS e grants existentes.
--   Nada é reembolsado automaticamente. Sem o servidor com BILLING_PIX_SWITCH_ENABLED=true nenhum
--   pedido de troca é criado (a migration sozinha não muda o comportamento atual).
--
-- CONSULTA ADMINISTRATIVA (somente leitura)
--   select * from public.billing_method_switches where admin_action_required order by requested_at;
--
-- VERIFICAÇÃO: docs/migrations/20261222120000_billing_pix_switch_verify.sql
-- ROLLBACK:    docs/migrations/20261222120000_billing_pix_switch_rollback.sql
-- Reexecutar o arquivo é seguro (idempotente). Tudo roda em uma transação.
-- =========================================================================================

begin;

-- 0. Pré-verificações -------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.billing_claim_checkout(uuid, boolean, text, boolean, integer)') is null
     or to_regprocedure('public.billing_register_claimed_checkout(uuid, uuid, text, text, text, integer, boolean, boolean, text)') is null
     or to_regclass('public.billing_duplicate_subscriptions') is null
     or to_regclass('public.bloom_write_gate_exemptions') is null
     or to_regprocedure('public.bloom_write_gate_protect(regclass)') is null then
    raise exception 'PRECHECK: aplique antes 20261207120000 e 20261214120000 (assinatura única por professor)';
  end if;
end $$;

-- 1. Colunas -----------------------------------------------------------------------------
alter table public.billing_subscriptions add column if not exists switch_from uuid
  references public.billing_subscriptions(id) on delete restrict;
alter table public.billing_subscriptions add column if not exists superseded_by uuid
  references public.billing_subscriptions(id) on delete restrict;
alter table public.billing_subscriptions add column if not exists superseded_at timestamptz;

alter table public.billing_subscriptions drop constraint if exists billing_subscriptions_switch_not_self;
alter table public.billing_subscriptions add constraint billing_subscriptions_switch_not_self
  check (switch_from is distinct from id and superseded_by is distinct from id);

comment on column public.billing_subscriptions.switch_from is
  'Checkout Pix Automático criado para substituir esta assinatura de cartão em teste (troca de forma de pagamento).';
comment on column public.billing_subscriptions.superseded_by is
  'Assinatura Pix que substituiu esta (troca confirmada pela AbacatePay); o cancelamento desta é confirmado pelo webhook.';

-- 2. Pedidos de troca (auditoria e fila de cancelamento do cartão) ---------------------------
create table if not exists public.billing_method_switches (
  id                         uuid primary key default gen_random_uuid(),
  teacher_id                 uuid not null,
  dev_mode                   boolean not null,
  from_subscription_id       uuid not null references public.billing_subscriptions(id) on delete restrict,
  to_subscription_id         uuid not null unique references public.billing_subscriptions(id) on delete restrict,
  from_method                text not null default 'CARD' check (from_method = 'CARD'),
  to_method                  text not null default 'PIX' check (to_method = 'PIX'),
  status                     text not null default 'requested'
                             check (status in ('requested', 'confirmed', 'rejected')),
  first_charge_at            timestamptz,
  requested_at               timestamptz not null default now(),
  confirmed_at               timestamptz,
  confirm_event_id           text,
  cancel_status              text not null default 'not_started'
                             check (cancel_status in ('not_started', 'pending', 'cancelled', 'failed', 'not_needed')),
  cancel_attempts            integer not null default 0,
  last_cancel_attempt_at     timestamptz,
  last_cancel_error          text,
  cancel_confirmed_at        timestamptz,
  card_charged_after_switch  boolean not null default false,
  refund_status              text not null default 'not_required'
                             check (refund_status in ('not_required', 'required', 'refunded')),
  admin_action_required      boolean not null default false,
  admin_note                 text,
  updated_at                 timestamptz not null default now(),
  constraint billing_method_switches_distinct check (from_subscription_id <> to_subscription_id)
);
create index if not exists idx_billing_method_switches_from
  on public.billing_method_switches(from_subscription_id);
create index if not exists idx_billing_method_switches_admin
  on public.billing_method_switches(requested_at) where admin_action_required;

comment on table public.billing_method_switches is
  'Trocas cartão → Pix Automático no teste grátis: confirmação pelo webhook, cancelamento do cartão no provedor e cobranças indevidas (reembolso manual). Somente service_role.';

alter table public.billing_method_switches enable row level security;
revoke all on public.billing_method_switches from public, anon, authenticated;
grant all on public.billing_method_switches to service_role;

insert into public.bloom_write_gate_exemptions (table_name, reason) values
  ('billing_method_switches', 'cobrança: auditoria das trocas de forma de pagamento (service_role e webhooks)')
on conflict (table_name) do nothing;

do $$
begin
  if to_regprocedure('public.bloom_student_isolate(regclass)') is not null then
    perform public.bloom_student_isolate('public.billing_method_switches');
  end if;
end $$;

-- 3. Regras ------------------------------------------------------------------------------
-- Antecedência mínima entre o pedido e a 1ª cobrança do cartão (espelhada em
-- src/lib/billing/payment-switch.ts). O QR Code do Pix Automático vale 1 hora; 24 h deixam margem
-- para autorizar e cancelar o cartão bem antes da cobrança agendada.
create or replace function public.billing_pix_switch_min_hours()
returns integer language sql immutable set search_path = '' as $$ select 24 $$;

revoke all on function public.billing_pix_switch_min_hours() from public, anon;
grant execute on function public.billing_pix_switch_min_hours() to authenticated, service_role;

-- A troca só é confirmada enquanto o cartão de origem continua no teste grátis, sem nenhuma
-- cobrança registrada, ainda não substituído, antes do fim do teste, e sem terceira assinatura viva.
create or replace function public.billing_switch_can_confirm(p_to_subscription_id uuid, p_now timestamptz)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1
      from public.billing_subscriptions t
      join public.billing_subscriptions f on f.id = t.switch_from
     where t.id = p_to_subscription_id
       and f.teacher_id = t.teacher_id and f.dev_mode = t.dev_mode
       and f.method = 'CARD' and f.status = 'trialing'
       and f.activated_at is null and f.superseded_by is null
       and f.trial_ends_at is not null and f.trial_ends_at > p_now)
  and not exists (
    select 1
      from public.billing_subscriptions t
      join public.billing_subscriptions o
        on o.teacher_id = t.teacher_id and o.dev_mode = t.dev_mode
     where t.id = p_to_subscription_id
       and o.id <> t.id and o.id <> t.switch_from
       and o.status in ('trialing', 'active', 'grace'))
$$;

revoke all on function public.billing_switch_can_confirm(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.billing_switch_can_confirm(uuid, timestamptz) to service_role;

-- 4. Pedido de troca: recusar, reaproveitar ou reservar --------------------------------------
create or replace function public.billing_claim_method_switch(
  p_teacher_id uuid, p_dev_mode boolean, p_reuse_seconds integer default 1800)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_from public.billing_subscriptions%rowtype;
  v_row  record;
  v_lease public.billing_checkout_leases%rowtype;
  v_token uuid;
  v_first timestamptz;
begin
  if p_teacher_id is null or p_dev_mode is null then
    raise exception 'BILLING_CLAIM_INVALID' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles where id = p_teacher_id) then
    raise exception 'BILLING_TEACHER_NOT_FOUND' using errcode = 'P0001';
  end if;

  -- mesma trava do checkout único e do webhook
  perform pg_advisory_xact_lock(hashtextextended(
    'billing_teacher:' || p_teacher_id::text || ':' || p_dev_mode::text, 0));

  select * into v_from from public.billing_subscriptions b
   where b.teacher_id = p_teacher_id and b.dev_mode = p_dev_mode
     and b.status = 'trialing' and b.method = 'CARD'
     and b.activated_at is null and b.superseded_by is null and b.cancel_requested_at is null
     and b.provider_subscription_id is not null
   order by b.created_at desc
   limit 1;
  if not found then
    return jsonb_build_object('action', 'not_eligible', 'reason', 'no_card_trial');
  end if;
  -- qualquer outra assinatura viva: nada de troca (a regra de duplicata continua valendo)
  if exists (select 1 from public.billing_subscriptions o
              where o.teacher_id = p_teacher_id and o.dev_mode = p_dev_mode and o.id <> v_from.id
                and o.status in ('trialing', 'active', 'grace')) then
    return jsonb_build_object('action', 'not_eligible', 'reason', 'other_subscription');
  end if;
  v_first := coalesce(v_from.next_charge_at, v_from.trial_ends_at);
  if v_from.trial_ends_at is null or v_first is null
     or least(v_first, v_from.trial_ends_at) <= now() + make_interval(hours => public.billing_pix_switch_min_hours()) then
    return jsonb_build_object('action', 'not_eligible', 'reason', 'too_late', 'first_charge_at', v_first);
  end if;

  select b.provider_checkout_id, b.checkout_url into v_row
    from public.billing_subscriptions b
   where b.teacher_id = p_teacher_id and b.dev_mode = p_dev_mode and b.status = 'pending'
     and b.method = 'PIX' and b.switch_from = v_from.id and b.checkout_url is not null
     and b.created_at > now() - make_interval(secs => greatest(coalesce(p_reuse_seconds, 1800), 0))
   order by b.created_at desc
   limit 1;
  if found then
    return jsonb_build_object('action', 'reuse', 'checkout_id', v_row.provider_checkout_id,
                              'url', v_row.checkout_url, 'from_subscription_id', v_from.id);
  end if;

  select * into v_lease from public.billing_checkout_leases
   where teacher_id = p_teacher_id and dev_mode = p_dev_mode;
  if found and v_lease.expires_at > now() then
    return jsonb_build_object('action', 'busy');
  end if;

  v_token := gen_random_uuid();
  insert into public.billing_checkout_leases (teacher_id, dev_mode, lease_token, expires_at)
  values (p_teacher_id, p_dev_mode, v_token, now() + interval '45 seconds')
  on conflict (teacher_id, dev_mode) do update
    set lease_token = excluded.lease_token, expires_at = excluded.expires_at, created_at = now();
  return jsonb_build_object('action', 'create', 'lease', v_token,
                            'from_subscription_id', v_from.id, 'first_charge_at', v_first);
end;
$$;

revoke all on function public.billing_claim_method_switch(uuid, boolean, integer) from public, anon, authenticated;
grant execute on function public.billing_claim_method_switch(uuid, boolean, integer) to service_role;

create or replace function public.billing_register_switch_checkout(
  p_lease uuid, p_teacher_id uuid, p_from_subscription_id uuid, p_checkout_id text,
  p_customer_id text, p_amount_cents integer, p_dev_mode boolean, p_checkout_url text)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_from public.billing_subscriptions%rowtype;
  v_id uuid;
  v_row public.billing_subscriptions%rowtype;
begin
  select * into v_from from public.billing_subscriptions where id = p_from_subscription_id;
  if not found or v_from.teacher_id is distinct from p_teacher_id or v_from.dev_mode is distinct from p_dev_mode
     or v_from.method <> 'CARD' then
    raise exception 'BILLING_SWITCH_SOURCE_INVALID' using errcode = 'P0001';
  end if;
  -- o checkout já existe na AbacatePay: sempre registrado (nunca órfão), sem teste grátis
  v_id := public.billing_register_claimed_checkout(p_lease, p_teacher_id, p_checkout_id, p_customer_id,
                                                   'PIX', p_amount_cents, p_dev_mode, false, p_checkout_url);
  select * into v_row from public.billing_subscriptions where id = v_id for update;
  if v_row.method <> 'PIX' or (v_row.switch_from is not null and v_row.switch_from <> p_from_subscription_id) then
    raise exception 'BILLING_SWITCH_CHECKOUT_MISMATCH' using errcode = 'P0001';
  end if;
  if v_row.status = 'pending' and v_row.switch_from is null then
    update public.billing_subscriptions set switch_from = p_from_subscription_id, updated_at = now()
     where id = v_id;
  end if;
  insert into public.billing_method_switches
    (teacher_id, dev_mode, from_subscription_id, to_subscription_id, first_charge_at)
  values (p_teacher_id, p_dev_mode, p_from_subscription_id, v_id,
          coalesce(v_from.next_charge_at, v_from.trial_ends_at))
  on conflict (to_subscription_id) do nothing;
  return v_id;
end;
$$;

revoke all on function public.billing_register_switch_checkout(uuid, uuid, uuid, text, text, integer, boolean, text) from public, anon, authenticated;
grant execute on function public.billing_register_switch_checkout(uuid, uuid, uuid, text, text, integer, boolean, text) to service_role;

-- 5. Webhook: troca confirmada, cartão substituído (billing_process_event de 20261214120000 + troca)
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
  v_found      boolean;
  v_live_id    uuid;
  v_safe_subs  text;
  v_charged    boolean;
  v_paid_cents integer;
  v_from_id    uuid;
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
  v_found := found;

  if v_found then
    -- 4) professor: serializa a decisão "primeira assinatura viva" entre checkouts diferentes do
    -- mesmo professor (dois pagamentos simultâneos nunca ficam ambos vivos). Mesma ordem em todo
    -- lugar: checkout → evento → assinatura → professor.
    perform pg_advisory_xact_lock(hashtextextended(
      'billing_teacher:' || v_row.teacher_id::text || ':' || v_row.dev_mode::text, 0));
    select o.id into v_live_id from public.billing_subscriptions o
     where o.teacher_id = v_row.teacher_id and o.dev_mode = v_row.dev_mode and o.id <> v_row.id
       and o.status in ('trialing', 'active', 'grace')
     order by o.activated_at nulls last, o.created_at
     limit 1;
    -- o id da assinatura só é gravado se não pertencer a outra linha (nunca a legítima)
    v_safe_subs := case when v_subs is not null and not exists (
                     select 1 from public.billing_subscriptions o
                      where o.provider_subscription_id = v_subs and o.id <> v_row.id) then v_subs end;
    v_paid_cents := coalesce((p->>'payment_amount_cents')::integer, (p->>'amount_cents')::integer);
    v_charged := v_type in ('subscription.completed', 'subscription.renewed')
                 and coalesce((p->>'payment_amount_cents')::integer, 1) > 0;
  end if;

  if not v_found then
    v_outcome := 'unknown_checkout';
  elsif v_row.dev_mode is distinct from v_dev then
    v_outcome := 'environment_mismatch';
  elsif v_row.provider_subscription_id is not null and v_subs is not null
        and v_row.provider_subscription_id <> v_subs then
    v_outcome := 'subscription_mismatch';
  elsif v_row.status = 'duplicate' then
    -- assinatura duplicada já identificada: nunca muda o acesso do professor; cobranças e
    -- cancelamento vão só para a auditoria (reembolso é decisão administrativa, nunca automática)
    if v_charged then
      update public.billing_duplicate_subscriptions set
        charge_count          = charge_count + 1,
        charged_amount_cents  = charged_amount_cents + coalesce(v_paid_cents, 0),
        refund_status         = case when refund_status = 'refunded' then refund_status else 'required' end,
        admin_action_required = true,
        last_charge_at        = v_at,
        updated_at            = now()
      where subscription_id = v_row.id;
      v_outcome := 'duplicate_charged';
    elsif v_type = 'subscription.cancelled' then
      update public.billing_duplicate_subscriptions set
        cancel_status         = 'cancelled',
        cancel_confirmed_at   = coalesce((p->>'canceled_at')::timestamptz, v_at),
        admin_action_required = refund_status = 'required',
        updated_at            = now()
      where subscription_id = v_row.id;
      update public.billing_subscriptions set
        cancelled_at     = coalesce(cancelled_at, (p->>'canceled_at')::timestamptz, v_at),
        cancelled_due_to = coalesce(cancelled_due_to, nullif(p->>'cancelled_due_to', '')),
        updated_at       = now()
      where id = v_row.id;
      v_outcome := 'duplicate_cancelled';
    else
      v_outcome := 'duplicate_event_ignored';
    end if;
    update public.billing_subscriptions set
      provider_subscription_id = coalesce(provider_subscription_id, v_safe_subs),
      last_event_at            = greatest(coalesce(last_event_at, v_at), v_at),
      updated_at               = now()
    where id = v_row.id;
    update public.billing_duplicate_subscriptions d set
      provider_subscription_id = coalesce(d.provider_subscription_id, v_safe_subs),
      cancel_status = case when d.cancel_status = 'needs_admin' and v_safe_subs is not null then 'pending' else d.cancel_status end
    where d.subscription_id = v_row.id;
  elsif v_row.status = 'pending' and v_row.switch_from is not null and v_charged
        and v_type in ('subscription.completed', 'subscription.renewed')
        and v_live_id = v_row.switch_from
        and public.billing_switch_can_confirm(v_row.id, now()) then
    -- TROCA cartão → Pix Automático confirmada pela AbacatePay: a autorização no banco foi feita e a
    -- 1ª cobrança Pix foi paga. A nova assinatura vira a legítima; a do cartão (ainda no teste
    -- grátis, nada cobrado) é marcada como substituída e o servidor a cancela na AbacatePay. O status
    -- dela só muda quando o webhook subscription.cancelled confirmar o cancelamento.
    update public.billing_subscriptions set
      status                   = 'active',
      provider_subscription_id = coalesce(v_safe_subs, provider_subscription_id),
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
    update public.billing_subscriptions set
      superseded_by = v_row.id, superseded_at = now(), updated_at = now()
    where id = v_row.switch_from;
    update public.billing_method_switches set
      status = 'confirmed', confirmed_at = now(), confirm_event_id = p_event_id,
      cancel_status = 'pending', updated_at = now()
    where to_subscription_id = v_row.id and status = 'requested';
    v_outcome := 'switch_confirmed';
  elsif v_row.status = 'pending' and v_row.switch_from is not null and not v_charged
        and v_type in ('subscription.completed', 'subscription.renewed') then
    -- transação de R$ 0 no checkout da troca: nunca confirma a troca nem vira duplicata
    v_outcome := 'ignored_zero_payment';
  elsif v_row.superseded_by is not null and v_charged then
    -- o cartão substituído foi cobrado mesmo assim (cancelamento falhou ou chegou tarde): nunca
    -- vira uma segunda assinatura ativa; fica para reembolso administrativo (nunca automático) e o
    -- cancelamento volta para a fila.
    update public.billing_method_switches set
      card_charged_after_switch = true,
      refund_status         = case when refund_status = 'refunded' then refund_status else 'required' end,
      admin_action_required = true,
      cancel_status         = case when cancel_status = 'cancelled' then cancel_status else 'pending' end,
      updated_at            = now()
    where from_subscription_id = v_row.id and status = 'confirmed';
    update public.billing_subscriptions set
      provider_subscription_id = coalesce(provider_subscription_id, v_safe_subs),
      last_event_at            = greatest(coalesce(last_event_at, v_at), v_at),
      updated_at               = now()
    where id = v_row.id;
    v_outcome := 'superseded_charged';
  elsif v_row.status = 'pending' and v_live_id is not null
        and v_type in ('subscription.trial_started', 'subscription.completed', 'subscription.renewed') then
    -- segunda assinatura do mesmo professor: a primeira viva é a legítima e não é tocada. A nova
    -- não libera nada (status 'duplicate' não dá acesso nem dispara a concessão do Pro) e entra na
    -- fila de cancelamento/auditoria; o servidor cancela na AbacatePay.
    update public.billing_subscriptions set
      status                   = 'duplicate',
      duplicate_of             = v_live_id,
      provider_subscription_id = coalesce(provider_subscription_id, v_safe_subs),
      provider_customer_id     = coalesce(nullif(p->>'customer_id', ''), provider_customer_id),
      last_event_at            = v_at,
      updated_at               = now()
    where id = v_row.id;
    insert into public.billing_duplicate_subscriptions
      (subscription_id, legitimate_subscription_id, teacher_id, dev_mode, provider_checkout_id,
       provider_subscription_id, detected_event_id, detected_event_type, trial_ends_at,
       charge_count, charged_amount_cents, last_charge_at, refund_status, cancel_status, admin_action_required)
    values
      (v_row.id, v_live_id, v_row.teacher_id, v_row.dev_mode, v_row.provider_checkout_id,
       coalesce(v_row.provider_subscription_id, v_safe_subs), p_event_id, v_type,
       case when v_type = 'subscription.trial_started'
            then coalesce((p->>'trial_ends_at')::timestamptz, v_next) end,
       case when v_charged then 1 else 0 end,
       case when v_charged then coalesce(v_paid_cents, 0) else 0 end,
       case when v_charged then v_at end,
       case when v_charged then 'required' else 'not_required' end,
       case when coalesce(v_row.provider_subscription_id, v_safe_subs) is null then 'needs_admin' else 'pending' end,
       v_charged or coalesce(v_row.provider_subscription_id, v_safe_subs) is null)
    on conflict (subscription_id) do nothing;
    -- pedido de troca que não pôde ser confirmado (cartão já cobrado, teste encerrado, outra
    -- assinatura viva): o Pix vira duplicata como qualquer segunda assinatura
    update public.billing_method_switches set status = 'rejected', updated_at = now()
     where to_subscription_id = v_row.id and status = 'requested';
    v_outcome := 'duplicate_subscription';
  elsif v_row.status = 'cancelled' and v_type <> 'subscription.cancelled' then
    v_outcome := 'ignored_cancelled';
  elsif v_type = 'subscription.trial_started' and not v_row.with_trial then
    -- checkout registrado sem teste grátis: nada é liberado sem cobrança paga
    v_outcome := 'ignored_trial_not_offered';
  elsif v_type = 'subscription.trial_started' and v_row.status <> 'pending' then
    v_outcome := 'ignored_trial_already_started';
  elsif v_type = 'subscription.trial_started'
        and exists (select 1 from public.billing_subscriptions o
                     where o.teacher_id = v_row.teacher_id and o.dev_mode = v_row.dev_mode
                       and o.id <> v_row.id and o.trial_ends_at is not null) then
    -- um teste grátis por conta: um segundo teste nunca libera acesso
    v_outcome := 'ignored_trial_repeated';
  elsif v_type = 'subscription.trial_started' then
    -- teste grátis de cartão: nada foi cobrado; o Pro só é liberado após a 1ª cobrança paga
    update public.billing_subscriptions set
      status                   = 'trialing',
      provider_subscription_id = coalesce(v_subs, provider_subscription_id),
      provider_customer_id     = coalesce(nullif(p->>'customer_id', ''), provider_customer_id),
      trial_ends_at            = coalesce((p->>'trial_ends_at')::timestamptz, v_next,
                                          v_at + make_interval(days => public.billing_trial_days())),
      next_charge_at           = coalesce(v_next, (p->>'trial_ends_at')::timestamptz, next_charge_at),
      last_event_at            = v_at,
      updated_at               = now()
    where id = v_row.id;
    v_outcome := 'trial_started';
  elsif v_type in ('subscription.completed', 'subscription.renewed')
        and (p->>'payment_amount_cents') is not null
        and (p->>'payment_amount_cents')::integer <= 0 then
    -- transação de R$ 0 (validação do cartão no teste grátis) nunca ativa o Pro
    v_outcome := 'ignored_zero_payment';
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
    -- troca pedida, mas o cartão já não estava vivo (cancelado pelo professor): nada a cancelar
    if v_row.switch_from is not null then
      update public.billing_method_switches set
        status = 'confirmed', confirmed_at = now(), confirm_event_id = p_event_id,
        cancel_status = 'not_needed', updated_at = now()
      where to_subscription_id = v_row.id and status = 'requested';
    end if;
    v_outcome := case when v_row.status in ('pending', 'trialing') then 'activated' else 'renewed' end;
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
        -- NEXT_CYCLE ou cancelamento pedido pelo professor no Bloom: acesso até o fim do período pago.
        -- NOW sem pedido do professor (reembolso, contestação, retentativas esgotadas, painel):
        -- o acesso termina no cancelamento.
        current_period_end       = case
          when coalesce(p->>'cancel_policy', '') = 'NOW' and cancel_requested_at is null
            then least(coalesce(v_pend, current_period_end),
                       coalesce((p->>'canceled_at')::timestamptz, v_at))
          else coalesce(v_pend, current_period_end) end,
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

  -- cancelamento do cartão substituído confirmado pela AbacatePay
  if v_found and v_outcome in ('cancelled', 'already_cancelled') and v_row.superseded_by is not null then
    update public.billing_method_switches set
      cancel_status         = 'cancelled',
      cancel_confirmed_at   = coalesce(cancel_confirmed_at, (p->>'canceled_at')::timestamptz, v_at),
      admin_action_required = refund_status = 'required',
      updated_at            = now()
    where from_subscription_id = v_row.id and status = 'confirmed';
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

revoke all on function public.billing_process_event(text) from public, anon, authenticated;
grant execute on function public.billing_process_event(text) to service_role;
-- 6. Cancelamento do cartão substituído na AbacatePay (o servidor chama; nunca o Pix legítimo) --
-- O evento pode ser do Pix (switch_confirmed) ou do próprio cartão (superseded_charged/reenvio).
create or replace function public.billing_switch_cancel_target(p_provider_subscription_id text, p_dev_mode boolean)
returns table (switch_id uuid, provider_subscription_id text)
language sql
stable
security invoker
set search_path = ''
as $$
  select s.id, f.provider_subscription_id
    from public.billing_method_switches s
    join public.billing_subscriptions f on f.id = s.from_subscription_id
    join public.billing_subscriptions t on t.id = s.to_subscription_id
   where s.status = 'confirmed' and s.dev_mode = p_dev_mode
     and s.cancel_status in ('pending', 'failed')
     and f.superseded_by = t.id and f.status <> 'cancelled'
     and f.provider_subscription_id is not null
     and t.status in ('active', 'grace')
     and p_provider_subscription_id in (f.provider_subscription_id, t.provider_subscription_id)
   limit 1
$$;

revoke all on function public.billing_switch_cancel_target(text, boolean) from public, anon, authenticated;
grant execute on function public.billing_switch_cancel_target(text, boolean) to service_role;

create or replace function public.billing_switch_record_cancel(p_switch_id uuid, p_ok boolean, p_error text default null)
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.billing_method_switches set
    cancel_status          = case when p_ok then 'cancelled' else 'failed' end,
    cancel_attempts        = cancel_attempts + 1,
    last_cancel_attempt_at = now(),
    last_cancel_error      = case when p_ok then null else left(coalesce(p_error, 'unknown'), 120) end,
    cancel_confirmed_at    = case when p_ok then coalesce(cancel_confirmed_at, now()) else cancel_confirmed_at end,
    -- 3 falhas seguidas: ação administrativa (o cartão ainda pode cobrar no fim do teste)
    admin_action_required  = refund_status = 'required' or (not p_ok and cancel_attempts + 1 >= 3),
    updated_at             = now()
  where id = p_switch_id and status = 'confirmed' and cancel_status <> 'cancelled'
$$;

revoke all on function public.billing_switch_record_cancel(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.billing_switch_record_cancel(uuid, boolean, text) to service_role;

-- 7. Preferência de pagamento depois do teste (apenas preferência) -------------------------
-- O professor responde, nos primeiros dias do teste, se prefere continuar no cartão ou usar o
-- Pix Automático. É SÓ uma preferência: não cria checkout, não cancela o cartão, não cobra nada
-- e não muda o acesso. O cartão continua sendo o método vigente até uma troca confirmada pelo
-- webhook (seções 3–6). Lida e gravada pelo próprio professor (RLS), protegida pelo bloqueio de
-- gravações (contas em teste gravam) e isolada de alunos.
create table if not exists public.teacher_payment_preferences (
  teacher_id       uuid primary key references public.profiles(id) on delete cascade,
  preferred_method text not null check (preferred_method in ('CARD', 'PIX')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

comment on table public.teacher_payment_preferences is
  'Preferência de forma de pagamento depois do teste grátis (cartão ou Pix Automático). Só preferência: nunca altera cobrança, assinatura ou acesso.';

alter table public.teacher_payment_preferences enable row level security;
revoke all on public.teacher_payment_preferences from public, anon, authenticated;
grant select, insert, update on public.teacher_payment_preferences to authenticated;
grant all on public.teacher_payment_preferences to service_role;

drop policy if exists teacher_payment_preferences_select_own on public.teacher_payment_preferences;
create policy teacher_payment_preferences_select_own on public.teacher_payment_preferences
  for select to authenticated using (teacher_id = auth.uid());
drop policy if exists teacher_payment_preferences_insert_own on public.teacher_payment_preferences;
create policy teacher_payment_preferences_insert_own on public.teacher_payment_preferences
  for insert to authenticated with check (teacher_id = auth.uid());
drop policy if exists teacher_payment_preferences_update_own on public.teacher_payment_preferences;
create policy teacher_payment_preferences_update_own on public.teacher_payment_preferences
  for update to authenticated using (teacher_id = auth.uid()) with check (teacher_id = auth.uid());

create or replace function public.teacher_payment_preferences_touch()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- datas sempre do banco (nunca do navegador)
  new.updated_at := now();
  if tg_op = 'INSERT' then new.created_at := now(); else new.created_at := old.created_at; end if;
  return new;
end;
$$;
revoke all on function public.teacher_payment_preferences_touch() from public, anon, authenticated;

drop trigger if exists teacher_payment_preferences_touch on public.teacher_payment_preferences;
create trigger teacher_payment_preferences_touch
  before insert or update on public.teacher_payment_preferences
  for each row execute function public.teacher_payment_preferences_touch();

select public.bloom_write_gate_protect('public.teacher_payment_preferences');

do $$
begin
  if to_regprocedure('public.bloom_student_isolate(regclass)') is not null then
    perform public.bloom_student_isolate('public.teacher_payment_preferences');
  end if;
end $$;

commit;
