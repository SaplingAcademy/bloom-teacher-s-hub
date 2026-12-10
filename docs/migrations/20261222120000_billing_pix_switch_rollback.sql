-- =========================================================================================
-- ROLLBACK de 20261222120000_billing_pix_switch_manual.sql (troca cartão → Pix Automático)
-- Aplicação MANUAL no SQL Editor do Supabase. Reexecutar é seguro.
-- Recusa (ROLLBACK_BLOCKED) enquanto houver troca em andamento: pedido aguardando o Pix,
-- cancelamento do cartão pendente/falho ou reembolso pendente — trate-os antes.
-- Restaura billing_process_event de 20261214120000 e remove funções, tabelas e colunas da troca
-- (inclusive as preferências de pagamento, que são só preferência).
-- As assinaturas (Pix e cartão) continuam como estão; nada é cancelado ou reembolsado aqui.
-- =========================================================================================

begin;
set local client_min_messages = warning;

do $$
declare
  v_open boolean := false;
begin
  if to_regclass('public.billing_method_switches') is not null then
    execute $q$select exists (
       select 1 from public.billing_method_switches
        where status = 'requested'
           or (status = 'confirmed' and cancel_status in ('pending', 'failed', 'not_started'))
           or refund_status = 'required')$q$ into v_open;
  end if;
  if v_open then
    raise exception 'ROLLBACK_BLOCKED: há trocas de forma de pagamento em andamento (billing_method_switches)';
  end if;
end $$;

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

drop function if exists public.billing_switch_record_cancel(uuid, boolean, text);
drop function if exists public.billing_switch_cancel_target(text, boolean);
drop function if exists public.billing_register_switch_checkout(uuid, uuid, uuid, text, text, integer, boolean, text);
drop function if exists public.billing_claim_method_switch(uuid, boolean, integer);
drop function if exists public.billing_switch_can_confirm(uuid, timestamptz);
drop function if exists public.billing_pix_switch_min_hours();

drop table if exists public.teacher_payment_preferences;
drop function if exists public.teacher_payment_preferences_touch();
drop table if exists public.billing_method_switches;
delete from public.bloom_write_gate_exemptions where table_name = 'billing_method_switches';

alter table public.billing_subscriptions drop constraint if exists billing_subscriptions_switch_not_self;
alter table public.billing_subscriptions drop column if exists superseded_at;
alter table public.billing_subscriptions drop column if exists superseded_by;
alter table public.billing_subscriptions drop column if exists switch_from;

commit;
