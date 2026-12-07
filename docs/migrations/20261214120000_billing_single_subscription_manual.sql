-- =========================================================================================
-- Uma assinatura cobrada por professor (AbacatePay): checkout único + duplicatas no webhook
-- Aplicação MANUAL no SQL Editor do Supabase. Não usar ferramentas de migração gerenciadas.
-- Nome sugerido para salvar a consulta: "Bloom — Assinatura única por professor (aplicação)"
--
-- PRÉ-REQUISITOS
--   20261203120000 … 20261206120000 (cobrança AbacatePay), 20261207120000 (bloqueio de
--   gravações) e 20261212120000 (billing_trial_access).
--
-- O QUE FAZ
--   1. Checkout único por professor e ambiente (antes de chamar a AbacatePay):
--      billing_claim_checkout decide sob trava por professor:
--        - assinatura viva (teste, ativa, carência, ou cancelada/teste ainda com acesso) → recusa;
--        - checkout pendente registrado há menos de 30 min, mesmo método/teste → reaproveita a URL;
--        - outro checkout sendo criado agora (reserva de 45 s) → "busy" (o servidor espera e tenta
--          de novo, e a segunda aba recebe a mesma URL);
--        - senão → reserva (billing_checkout_leases) para criar UM checkout.
--      billing_register_claimed_checkout registra o checkout criado (billing_register_checkout,
--      inalterado), guarda a URL e libera a reserva. billing_release_checkout_claim libera em falha.
--   2. Webhook (billing_process_event): sob trava por professor, um checkout pendente que vira
--      assinatura (trial_started / completed / renewed) quando o professor JÁ tem outra viva
--      recebe status 'duplicate' (duplicate_of = a legítima). 'duplicate' não dá acesso, não
--      dispara a concessão do Pro e nunca altera a assinatura legítima. Cada duplicata entra em
--      billing_duplicate_subscriptions (auditoria + fila): cobranças nela marcam
--      refund_status = 'required' e admin_action_required (reembolso NUNCA é automático).
--   3. O servidor cancela a duplicata na AbacatePay (POST /subscriptions/cancel) e registra o
--      resultado em billing_duplicate_record_cancel; falha → 'failed' + ação administrativa, e o
--      webhook responde 5xx para a AbacatePay reenviar (nova tentativa a cada reenvio).
--
-- O QUE NÃO MUDA
--   Preço (R$ 89/mês), teste de 4 dias, regras de acesso/Pro, RLS e grants existentes, bloqueio
--   de gravações e flags. billing_register_checkout e billing_apply_event ficam iguais.
--
-- CONSULTA ADMINISTRATIVA (somente leitura)
--   select * from public.billing_duplicate_subscriptions where admin_action_required order by detected_at;
--
-- ROLLBACK: docs/migrations/20261214120000_billing_single_subscription_rollback.sql
-- Reexecutar o arquivo é seguro (idempotente). Tudo roda em uma transação.
-- =========================================================================================

begin;

-- 0. Pré-verificações -------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.billing_register_checkout(uuid, text, text, text, integer, boolean, boolean)') is null
     or to_regprocedure('public.billing_process_event(text)') is null
     or to_regprocedure('public.billing_trial_access(text, timestamptz, timestamptz, timestamptz, timestamptz)') is null
     or to_regclass('public.bloom_write_gate_exemptions') is null then
    raise exception 'PRECHECK: aplique antes 20261203120000…20261207120000 e 20261212120000';
  end if;
end $$;

-- 1. Colunas e status ---------------------------------------------------------------------
alter table public.billing_subscriptions add column if not exists checkout_url text;
alter table public.billing_subscriptions add column if not exists duplicate_of uuid
  references public.billing_subscriptions(id) on delete restrict;

alter table public.billing_subscriptions drop constraint if exists billing_subscriptions_checkout_url_check;
alter table public.billing_subscriptions add constraint billing_subscriptions_checkout_url_check
  check (checkout_url is null or checkout_url ~ '^https://([a-z0-9-]+\.)*abacatepay\.com/');

alter table public.billing_subscriptions drop constraint if exists billing_subscriptions_status_check;
alter table public.billing_subscriptions add constraint billing_subscriptions_status_check
  check (status in ('pending', 'trialing', 'active', 'grace', 'cancelled', 'duplicate'));

alter table public.billing_subscriptions drop constraint if exists billing_subscriptions_live_has_subscription;
alter table public.billing_subscriptions add constraint billing_subscriptions_live_has_subscription
  check (status in ('pending', 'duplicate') or provider_subscription_id is not null);

alter table public.billing_subscriptions drop constraint if exists billing_subscriptions_duplicate_has_origin;
alter table public.billing_subscriptions add constraint billing_subscriptions_duplicate_has_origin
  check ((status = 'duplicate') = (duplicate_of is not null) and duplicate_of is distinct from id);

create index if not exists idx_billing_subscriptions_teacher_env_status
  on public.billing_subscriptions(teacher_id, dev_mode, status);

comment on column public.billing_subscriptions.duplicate_of is
  'Assinatura legítima quando esta linha é uma segunda assinatura do mesmo professor (status duplicate, sem acesso).';

-- 2. Reservas de checkout (uma criação por professor/ambiente) -----------------------------
create table if not exists public.billing_checkout_leases (
  teacher_id  uuid not null references public.profiles(id) on delete cascade,
  dev_mode    boolean not null,
  lease_token uuid not null,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now(),
  primary key (teacher_id, dev_mode)
);
alter table public.billing_checkout_leases enable row level security;
revoke all on public.billing_checkout_leases from public, anon, authenticated;
grant all on public.billing_checkout_leases to service_role;

-- 3. Auditoria e fila das assinaturas duplicadas ---------------------------------------------
create table if not exists public.billing_duplicate_subscriptions (
  id                         uuid primary key default gen_random_uuid(),
  subscription_id            uuid not null unique references public.billing_subscriptions(id) on delete restrict,
  legitimate_subscription_id uuid not null references public.billing_subscriptions(id) on delete restrict,
  teacher_id                 uuid not null,
  dev_mode                   boolean not null,
  provider_checkout_id       text not null,
  provider_subscription_id   text,
  detected_event_id          text not null,
  detected_event_type        text not null,
  detected_at                timestamptz not null default now(),
  trial_ends_at              timestamptz,
  charge_count               integer not null default 0,
  charged_amount_cents       integer not null default 0,
  last_charge_at             timestamptz,
  refund_status              text not null default 'not_required'
                             check (refund_status in ('not_required', 'required', 'refunded')),
  cancel_status              text not null default 'pending'
                             check (cancel_status in ('pending', 'cancel_requested', 'cancelled', 'failed', 'needs_admin')),
  cancel_attempts            integer not null default 0,
  last_cancel_attempt_at     timestamptz,
  last_cancel_error          text,
  cancel_confirmed_at        timestamptz,
  admin_action_required      boolean not null default false,
  admin_note                 text,
  resolved_at                timestamptz,
  updated_at                 timestamptz not null default now(),
  constraint billing_duplicate_not_legitimate check (subscription_id <> legitimate_subscription_id)
);
create index if not exists idx_billing_duplicates_admin
  on public.billing_duplicate_subscriptions(detected_at) where admin_action_required;
create index if not exists idx_billing_duplicates_provider_subscription
  on public.billing_duplicate_subscriptions(provider_subscription_id);

comment on table public.billing_duplicate_subscriptions is
  'Segundas assinaturas AbacatePay do mesmo professor: cancelamento no provedor, cobranças indevidas e reembolso (manual). Somente service_role.';

alter table public.billing_duplicate_subscriptions enable row level security;
revoke all on public.billing_duplicate_subscriptions from public, anon, authenticated;
grant all on public.billing_duplicate_subscriptions to service_role;

insert into public.bloom_write_gate_exemptions (table_name, reason) values
  ('billing_checkout_leases',         'cobrança: reserva de criação de checkout (service_role)'),
  ('billing_duplicate_subscriptions', 'cobrança: auditoria de assinaturas duplicadas (service_role e webhooks)')
on conflict (table_name) do nothing;

do $$
begin
  if to_regprocedure('public.bloom_student_isolate(regclass)') is not null then
    perform public.bloom_student_isolate('public.billing_checkout_leases');
    perform public.bloom_student_isolate('public.billing_duplicate_subscriptions');
  end if;
end $$;

-- 4. Checkout: reaproveitar, recusar ou reservar ------------------------------------------
create or replace function public.billing_claim_checkout(
  p_teacher_id uuid, p_dev_mode boolean, p_method text, p_with_trial boolean,
  p_reuse_seconds integer default 1800)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_row record;
  v_lease public.billing_checkout_leases%rowtype;
  v_token uuid;
begin
  if p_teacher_id is null or p_dev_mode is null or upper(coalesce(p_method, '')) not in ('PIX', 'CARD') then
    raise exception 'BILLING_CLAIM_INVALID' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles where id = p_teacher_id) then
    raise exception 'BILLING_TEACHER_NOT_FOUND' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    'billing_teacher:' || p_teacher_id::text || ':' || p_dev_mode::text, 0));

  -- assinatura viva ou com acesso: nenhum checkout novo (a AbacatePay ainda cobraria a atual)
  if exists (
    select 1 from public.billing_subscriptions b
     where b.teacher_id = p_teacher_id and b.dev_mode = p_dev_mode
       and (b.status = 'trialing'
            or (b.status in ('active', 'grace')
                and coalesce(greatest(b.current_period_end, b.grace_until), b.activated_at, b.created_at)
                    > now() - interval '15 days')
            or public.billing_has_access(b.status, b.method, b.grace_until, b.current_period_end, now())
            or public.billing_trial_access(b.status, b.cancel_requested_at, b.trial_ends_at, b.activated_at, now()))) then
    return jsonb_build_object('action', 'already_subscribed');
  end if;

  -- checkout pendente recente do mesmo tipo: a mesma página de pagamento
  select b.provider_checkout_id, b.checkout_url into v_row
    from public.billing_subscriptions b
   where b.teacher_id = p_teacher_id and b.dev_mode = p_dev_mode and b.status = 'pending'
     and b.method = upper(p_method) and b.with_trial = coalesce(p_with_trial, false)
     and b.checkout_url is not null
     and b.created_at > now() - make_interval(secs => greatest(coalesce(p_reuse_seconds, 1800), 0))
   order by b.created_at desc
   limit 1;
  if found then
    return jsonb_build_object('action', 'reuse', 'checkout_id', v_row.provider_checkout_id, 'url', v_row.checkout_url);
  end if;

  -- outra requisição está criando o checkout agora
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
  return jsonb_build_object('action', 'create', 'lease', v_token);
end;
$$;

revoke all on function public.billing_claim_checkout(uuid, boolean, text, boolean, integer) from public, anon, authenticated;
grant execute on function public.billing_claim_checkout(uuid, boolean, text, boolean, integer) to service_role;

create or replace function public.billing_register_claimed_checkout(
  p_lease uuid, p_teacher_id uuid, p_checkout_id text, p_customer_id text, p_method text,
  p_amount_cents integer, p_dev_mode boolean, p_with_trial boolean, p_checkout_url text)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_checkout_url is null or p_checkout_url !~ '^https://([a-z0-9-]+\.)*abacatepay\.com/' then
    raise exception 'BILLING_CHECKOUT_URL_INVALID' using errcode = '22023';
  end if;
  -- o checkout já existe na AbacatePay: registra mesmo se a reserva expirou (nunca fica órfão)
  v_id := public.billing_register_checkout(p_teacher_id, p_checkout_id, p_customer_id, p_method,
                                           p_amount_cents, p_dev_mode, p_with_trial);
  update public.billing_subscriptions set checkout_url = p_checkout_url, updated_at = now()
   where id = v_id and checkout_url is null;
  delete from public.billing_checkout_leases
   where teacher_id = p_teacher_id and dev_mode = p_dev_mode and lease_token = p_lease;
  return v_id;
end;
$$;

revoke all on function public.billing_register_claimed_checkout(uuid, uuid, text, text, text, integer, boolean, boolean, text) from public, anon, authenticated;
grant execute on function public.billing_register_claimed_checkout(uuid, uuid, text, text, text, integer, boolean, boolean, text) to service_role;

create or replace function public.billing_release_checkout_claim(p_teacher_id uuid, p_dev_mode boolean, p_lease uuid)
returns void
language sql
security invoker
set search_path = ''
as $$
  delete from public.billing_checkout_leases
   where teacher_id = p_teacher_id and dev_mode = p_dev_mode and lease_token = p_lease
$$;

revoke all on function public.billing_release_checkout_claim(uuid, boolean, uuid) from public, anon, authenticated;
grant execute on function public.billing_release_checkout_claim(uuid, boolean, uuid) to service_role;

-- 5. Webhook: duplicatas (billing_process_event de 20261206120000 + seção da duplicata) ---------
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

-- 6. Cancelamento da duplicata na AbacatePay (o servidor chama; nunca a legítima) ---------------
create or replace function public.billing_duplicate_cancel_target(p_provider_subscription_id text, p_dev_mode boolean)
returns table (duplicate_id uuid, provider_subscription_id text)
language sql
stable
security invoker
set search_path = ''
as $$
  select d.id, d.provider_subscription_id
    from public.billing_duplicate_subscriptions d
    join public.billing_subscriptions s on s.id = d.subscription_id
    join public.billing_subscriptions l on l.id = d.legitimate_subscription_id
   where d.provider_subscription_id = p_provider_subscription_id
     and d.dev_mode = p_dev_mode
     and d.cancel_status in ('pending', 'failed')
     and s.status = 'duplicate' and s.provider_subscription_id = p_provider_subscription_id
     and l.provider_subscription_id is distinct from p_provider_subscription_id
$$;

revoke all on function public.billing_duplicate_cancel_target(text, boolean) from public, anon, authenticated;
grant execute on function public.billing_duplicate_cancel_target(text, boolean) to service_role;

create or replace function public.billing_duplicate_record_cancel(p_duplicate_id uuid, p_ok boolean, p_error text default null)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status text;
begin
  update public.billing_duplicate_subscriptions set
    cancel_attempts        = cancel_attempts + 1,
    last_cancel_attempt_at = now(),
    last_cancel_error      = case when p_ok then null else left(coalesce(p_error, 'unknown'), 200) end,
    cancel_status          = case when cancel_status = 'cancelled' then cancel_status
                                  when p_ok then 'cancel_requested' else 'failed' end,
    admin_action_required  = case when p_ok then refund_status = 'required' else true end,
    updated_at             = now()
  where id = p_duplicate_id
  returning cancel_status into v_status;
  if v_status is null then
    raise exception 'BILLING_DUPLICATE_NOT_FOUND' using errcode = 'P0001';
  end if;
  return v_status;
end;
$$;

revoke all on function public.billing_duplicate_record_cancel(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.billing_duplicate_record_cancel(uuid, boolean, text) to service_role;

commit;
