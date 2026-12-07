-- =========================================================================================
-- ROLLBACK de 20261214120000_billing_single_subscription_manual.sql
-- Aplicação MANUAL no SQL Editor do Supabase. Restaura billing_process_event de 20261206120000,
-- remove as funções de checkout único/duplicatas, as reservas, a auditoria e as colunas novas.
-- SEGURANÇA: se houver qualquer assinatura com status 'duplicate', o rollback é RECUSADO (a
-- duplicata poderia ser ativada por eventos futuros e cobrada). Resolva antes, manualmente.
-- Efeito: cliques/abas simultâneos voltam a depender só do externalId; duplicatas chegando por
-- webhook deixam de ser identificadas. Reexecutar é seguro.
-- =========================================================================================
begin;

do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'billing_subscriptions' and column_name = 'duplicate_of')
     and exists (select 1 from public.billing_subscriptions where status = 'duplicate') then
    raise exception 'ROLLBACK_BLOCKED: existem assinaturas duplicate; trate-as em billing_duplicate_subscriptions antes';
  end if;
end $$;

drop function if exists public.billing_duplicate_record_cancel(uuid, boolean, text);
drop function if exists public.billing_duplicate_cancel_target(text, boolean);
drop function if exists public.billing_release_checkout_claim(uuid, boolean, uuid);
drop function if exists public.billing_register_claimed_checkout(uuid, uuid, text, text, text, integer, boolean, boolean, text);
drop function if exists public.billing_claim_checkout(uuid, boolean, text, boolean, integer);

-- billing_process_event (20261206120000)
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

drop table if exists public.billing_duplicate_subscriptions;
drop table if exists public.billing_checkout_leases;
delete from public.bloom_write_gate_exemptions
 where table_name in ('billing_checkout_leases', 'billing_duplicate_subscriptions');

drop index if exists public.idx_billing_subscriptions_teacher_env_status;
alter table public.billing_subscriptions drop constraint if exists billing_subscriptions_duplicate_has_origin;
alter table public.billing_subscriptions drop constraint if exists billing_subscriptions_checkout_url_check;
alter table public.billing_subscriptions drop column if exists duplicate_of;
alter table public.billing_subscriptions drop column if exists checkout_url;

alter table public.billing_subscriptions drop constraint if exists billing_subscriptions_status_check;
alter table public.billing_subscriptions add constraint billing_subscriptions_status_check
  check (status in ('pending', 'trialing', 'active', 'grace', 'cancelled'));
alter table public.billing_subscriptions drop constraint if exists billing_subscriptions_live_has_subscription;
alter table public.billing_subscriptions add constraint billing_subscriptions_live_has_subscription
  check (status = 'pending' or provider_subscription_id is not null);

commit;
