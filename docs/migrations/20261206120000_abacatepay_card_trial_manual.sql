-- =========================================================================================
-- Cobrança recorrente AbacatePay — Teste grátis de 4 dias no cartão (etapa 5)
-- Aplicação MANUAL no SQL Editor do Supabase. Não usar ferramentas de migração gerenciadas.
-- Nome sugerido para salvar a consulta: "Bloom — AbacatePay teste grátis no cartão (etapa 5)"
--
-- PRÉ-REQUISITOS
--   20261203120000, 20261204120000 (com isolamento do sandbox) e 20261205120000 (etapa 4).
--
-- MODELO
--   * Só Bloom Pro. Teste grátis de 4 dias no cartão (produto AbacatePay com trialDays = 4): o
--     checkout cobra R$ 0 e salva o cartão; a 1ª cobrança (R$ 89,00) é feita pela AbacatePay no fim
--     do teste. subscription.trial_started → status 'trialing'; a 1ª cobrança paga
--     (subscription.renewed) → 'active' → Pro pago (trigger da etapa 3).
--   * Durante o teste a conta continua com as limitações do plano free (plan não muda).
--   * Um teste por conta: billing_register_checkout recusa teste para quem já teve assinatura ou
--     teste, e billing_process_event ignora um segundo trial_started.
--   * subscription.completed/renewed com pagamento de R$ 0 (validação do cartão) é ignorado:
--     o Pro só é ativado por uma cobrança paga com valor positivo.
--   * Cancelar no teste: nenhuma cobrança; o acesso de teste segue até trial_ends_at.
--   * Teste vencido sem pagamento, cancelamento ou suspensão: my_access_gate() devolve
--     'subscription_required' só para contas NOVAS (requires_subscription = true). Nada é excluído.
--
-- CONTAS EXISTENTES
--   teacher_subscriptions.requires_subscription é false para todas as contas existentes: Closed
--   Alpha, free atuais, Pro manual e assinantes Pix continuam exatamente como hoje. Contas novas só
--   passam a exigir assinatura quando billing_settings.require_subscription_for_new_accounts for
--   ligado (padrão: DESLIGADO). Ligar junto com a abertura do checkout público:
--     update public.billing_settings set require_subscription_for_new_accounts = true, updated_at = now();
--
-- O QUE NÃO MUDA
--   Pix Automático (assinantes atuais), carência, cancelamento ao fim do período, sandbox sem efeito
--   comercial, RLS/grants existentes, dados dos professores.
--
-- Reexecutar o arquivo é seguro (idempotente). Tudo roda em uma transação.
-- =========================================================================================
begin;

do $$
begin
  if to_regprocedure('public.billing_set_cancel_request(uuid, uuid, boolean)') is null
     or to_regprocedure('public.teacher_has_pro_access(uuid)') is null then
    raise exception 'PRECHECK: aplique 20261205120000_abacatepay_finalize_manual.sql antes.';
  end if;
end $$;

-- ----------------------------------------------------------------------------------------
-- 1. Estado de teste grátis
-- ----------------------------------------------------------------------------------------
alter table public.billing_subscriptions add column if not exists with_trial boolean not null default false;
alter table public.billing_subscriptions add column if not exists trial_ends_at timestamptz;

alter table public.billing_subscriptions drop constraint if exists billing_subscriptions_status_check;
alter table public.billing_subscriptions add constraint billing_subscriptions_status_check
  check (status in ('pending', 'trialing', 'active', 'grace', 'cancelled'));

-- teste grátis só no cartão
alter table public.billing_subscriptions drop constraint if exists billing_subscriptions_trial_card_only;
alter table public.billing_subscriptions add constraint billing_subscriptions_trial_card_only
  check (not with_trial or method = 'CARD');

create or replace function public.billing_trial_days()
returns integer
language sql
immutable
set search_path = ''
as $$ select 4 $$;

grant execute on function public.billing_trial_days() to authenticated, service_role;

-- ----------------------------------------------------------------------------------------
-- 2. Contas novas exigem assinatura (desligado até a abertura do checkout público)
-- ----------------------------------------------------------------------------------------
alter table public.teacher_subscriptions add column if not exists requires_subscription boolean not null default false;

create table if not exists public.billing_settings (
  id                                    boolean primary key default true check (id),
  require_subscription_for_new_accounts boolean not null default false,
  updated_at                            timestamptz not null default now()
);
insert into public.billing_settings (id) values (true) on conflict (id) do nothing;

alter table public.billing_settings enable row level security;
revoke all on public.billing_settings from public, anon, authenticated;
grant all on public.billing_settings to service_role;

create or replace function public.billing_mark_new_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.requires_subscription := coalesce(
    (select s.require_subscription_for_new_accounts from public.billing_settings s where s.id), false);
  return new;
end;
$$;

revoke all on function public.billing_mark_new_account() from public, anon, authenticated;

drop trigger if exists teacher_subscriptions_mark_new_account on public.teacher_subscriptions;
create trigger teacher_subscriptions_mark_new_account
  before insert on public.teacher_subscriptions
  for each row execute function public.billing_mark_new_account();

-- ----------------------------------------------------------------------------------------
-- 3. Elegibilidade e registro do checkout (um teste por conta)
-- ----------------------------------------------------------------------------------------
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
$$;

revoke all on function public.billing_trial_eligible(uuid, boolean) from public, anon, authenticated;
grant execute on function public.billing_trial_eligible(uuid, boolean) to service_role;

drop function if exists public.billing_register_checkout(uuid, text, text, text, integer, boolean);

create or replace function public.billing_register_checkout(
  p_teacher_id uuid, p_checkout_id text, p_customer_id text, p_method text, p_amount_cents integer,
  p_dev_mode boolean, p_with_trial boolean default false)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
  v_teacher uuid;
  v_trial boolean;
  v_event record;
begin
  if not exists (select 1 from public.profiles where id = p_teacher_id) then
    raise exception 'BILLING_TEACHER_NOT_FOUND' using errcode = 'P0001';
  end if;

  -- serializa com webhooks do mesmo checkout: um evento sem dono gravado antes é reprocessado abaixo
  perform pg_advisory_xact_lock(hashtextextended('billing_checkout:' || coalesce(p_checkout_id, ''), 0));

  select id, teacher_id, with_trial into v_id, v_teacher, v_trial
    from public.billing_subscriptions where provider_checkout_id = p_checkout_id;

  if v_id is not null then
    -- mesmo checkout registrado de novo (a AbacatePay devolve o checkout existente pelo externalId)
    if v_teacher is distinct from p_teacher_id then
      raise exception 'BILLING_CHECKOUT_OWNED_BY_OTHER_TEACHER' using errcode = 'P0001';
    end if;
    if v_trial is distinct from coalesce(p_with_trial, false) then
      raise exception 'BILLING_CHECKOUT_TRIAL_MISMATCH' using errcode = 'P0001';
    end if;
  else
    if coalesce(p_with_trial, false) then
      if upper(p_method) <> 'CARD' then
        raise exception 'BILLING_TRIAL_CARD_ONLY' using errcode = 'P0001';
      end if;
      -- um teste por conta (por ambiente)
      perform pg_advisory_xact_lock(hashtextextended('billing_trial:' || p_teacher_id::text, 0));
      if not public.billing_trial_eligible(p_teacher_id, p_dev_mode) then
        raise exception 'BILLING_TRIAL_NOT_ELIGIBLE' using errcode = 'P0001';
      end if;
    end if;

    insert into public.billing_subscriptions
      (teacher_id, dev_mode, provider_checkout_id, provider_customer_id, method, amount_cents, with_trial)
    values (p_teacher_id, p_dev_mode, p_checkout_id, p_customer_id, upper(p_method), p_amount_cents,
            coalesce(p_with_trial, false))
    returning id into v_id;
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

revoke all on function public.billing_register_checkout(uuid, text, text, text, integer, boolean, boolean) from public, anon, authenticated;
grant execute on function public.billing_register_checkout(uuid, text, text, text, integer, boolean, boolean) to service_role;

-- ----------------------------------------------------------------------------------------
-- 4. Processamento de eventos (etapa 4 + teste grátis)
-- ----------------------------------------------------------------------------------------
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

-- ----------------------------------------------------------------------------------------
-- 5. Cancelamento pedido pelo professor também durante o teste
-- ----------------------------------------------------------------------------------------
create or replace function public.billing_set_cancel_request(
  p_teacher_id uuid, p_subscription_id uuid, p_requested boolean)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_checkout text;
  v_id       uuid;
begin
  select provider_checkout_id into v_checkout from public.billing_subscriptions
   where id = p_subscription_id and teacher_id = p_teacher_id;
  if not found then
    return false;
  end if;
  -- mesma ordem de bloqueio das outras funções: 1) checkout (advisory), 2) assinatura
  perform pg_advisory_xact_lock(hashtextextended('billing_checkout:' || v_checkout, 0));

  if p_requested then
    update public.billing_subscriptions
       set cancel_requested_at = coalesce(cancel_requested_at, now()), updated_at = now()
     where id = p_subscription_id and teacher_id = p_teacher_id
       and status in ('trialing', 'active', 'grace') and provider_subscription_id is not null
    returning id into v_id;
  else
    -- a chamada à AbacatePay falhou: desfaz o pedido (nunca depois de cancelada)
    update public.billing_subscriptions
       set cancel_requested_at = null, updated_at = now()
     where id = p_subscription_id and teacher_id = p_teacher_id and status <> 'cancelled'
    returning id into v_id;
  end if;
  return v_id is not null;
end;
$$;

revoke all on function public.billing_set_cancel_request(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.billing_set_cancel_request(uuid, uuid, boolean) to service_role;

-- ----------------------------------------------------------------------------------------
-- 6. Portão de uso do sistema (lido pelo app; só contas novas podem ser bloqueadas)
-- ----------------------------------------------------------------------------------------
create or replace function public.billing_access_gate(p_teacher_id uuid, p_at timestamptz default now())
returns table (gate text, trial_ends_at timestamptz)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_trial_end timestamptz;
begin
  if p_teacher_id is null then
    return query select 'subscription_required'::text, null::timestamptz;
    return;
  end if;
  if public.has_role(p_teacher_id, 'super_admin'::public.app_role)
     or public.teacher_has_pro_access(p_teacher_id)
     or not coalesce((select s.requires_subscription from public.teacher_subscriptions s
                       where s.teacher_id = p_teacher_id), false) then
    -- super_admin, Pro (manual ou pago com acesso) e contas existentes: como hoje
    return query select 'ok'::text, null::timestamptz;
    return;
  end if;

  -- teste grátis de produção ainda vigente (inclusive cancelado pelo professor durante o teste)
  select b.trial_ends_at into v_trial_end
    from public.billing_subscriptions b
   where b.teacher_id = p_teacher_id and b.dev_mode = false and b.trial_ends_at > p_at
     and (b.status = 'trialing' or (b.status = 'cancelled' and b.cancel_requested_at is not null))
   order by b.trial_ends_at desc
   limit 1;
  if v_trial_end is not null then
    return query select 'trial'::text, v_trial_end;
    return;
  end if;

  -- teste vencido sem pagamento, cancelada, suspensa ou nunca assinada: os dados ficam guardados
  return query select 'subscription_required'::text, null::timestamptz;
end;
$$;

revoke all on function public.billing_access_gate(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.billing_access_gate(uuid, timestamptz) to service_role;

create or replace function public.my_access_gate()
returns table (gate text, trial_ends_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select * from public.billing_access_gate(auth.uid()) where auth.uid() is not null
$$;

revoke all on function public.my_access_gate() from public, anon;
grant execute on function public.my_access_gate() to authenticated;

commit;
