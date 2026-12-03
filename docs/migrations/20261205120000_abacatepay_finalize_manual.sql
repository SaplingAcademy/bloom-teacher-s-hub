-- =========================================================================================
-- Cobrança recorrente AbacatePay — Etapa final: cancelamento e acesso pago efetivo
-- Aplicação MANUAL no SQL Editor do Supabase. Não usar ferramentas de migração gerenciadas.
-- Nome sugerido para salvar a consulta: "Bloom — AbacatePay finalização (etapa 4)"
--
-- PRÉ-REQUISITOS
--   20261203120000_abacatepay_billing_manual.sql (versão final)
--   20261204120000_abacatepay_paid_access_manual.sql (versão com isolamento do sandbox)
--   20261105060000_library_access_manual.sql e 20261121120000_placement_templates_manual.sql
--
-- O QUE FAZ
--   1. billing_subscriptions.cancel_requested_at: o professor pediu o cancelamento pelo Bloom.
--      A API da AbacatePay só cancela na hora (NOW), sem novas cobranças; o Bloom mantém o acesso
--      até o fim do período já pago.
--   2. billing_set_cancel_request (service_role): marca/desmarca o pedido antes de chamar a API.
--   3. billing_process_event: cancelamento NOW que NÃO foi pedido pelo professor (reembolso,
--      contestação, retentativas esgotadas, painel) encerra o acesso na hora do cancelamento.
--      NEXT_CYCLE e pedidos do professor seguem com acesso até o fim do período pago.
--   4. teacher_has_pro_access(uuid): Pro efetivo = plan 'pro' E (Pro manual OU assinatura de
--      produção com acesso). Pro pago suspenso, cancelado após o período ou reembolsado perde as
--      funções Pro; nada volta para o plano free e nenhum dado é excluído (renovar restaura).
--   5. can_access_academy, assert_library_resource_access e placement_access_allowed passam a usar
--      teacher_has_pro_access. Super_admin e Pro manual continuam exatamente como antes.
--
-- O QUE NÃO MUDA
--   teacher_subscriptions.plan, Closed Alpha, contas free, RLS/grants existentes, dados dos
--   professores. Sandbox (dev_mode = true) continua sem efeito comercial.
--
-- Reexecutar o arquivo é seguro (idempotente). Tudo roda em uma transação.
-- =========================================================================================
begin;

do $$
begin
  if to_regprocedure('public.billing_process_event(text)') is null
     or to_regprocedure('public.billing_teacher_access(uuid, timestamptz)') is null then
    raise exception 'PRECHECK: aplique 20261203120000_abacatepay_billing_manual.sql antes.';
  end if;
  if to_regprocedure('public.billing_grant_paid_access()') is null
     or position('b.dev_mode = false' in pg_get_functiondef('public.billing_teacher_access(uuid, timestamptz)'::regprocedure)) = 0 then
    raise exception 'PRECHECK: aplique a versão corrigida (isolamento do sandbox) de 20261204120000_abacatepay_paid_access_manual.sql antes.';
  end if;
  if to_regprocedure('public.assert_library_resource_access(text)') is null
     or to_regprocedure('public.placement_access_allowed()') is null
     or to_regprocedure('public.can_access_academy(uuid)') is null then
    raise exception 'PRECHECK: funções de permissão (Academy, Biblioteca, Placement) ausentes.';
  end if;
end $$;

-- ----------------------------------------------------------------------------------------
-- 1. Pedido de cancelamento feito pelo professor
-- ----------------------------------------------------------------------------------------
alter table public.billing_subscriptions add column if not exists cancel_requested_at timestamptz;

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
       and status in ('active', 'grace') and provider_subscription_id is not null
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
-- 2. Processamento de eventos (igual à Etapa 2, exceto o cancelamento NOW)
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
-- 3. Pro efetivo
-- ----------------------------------------------------------------------------------------
create or replace function public.teacher_has_pro_access(_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select _user_id is not null and exists (
    select 1 from public.teacher_subscriptions s
     where s.teacher_id = _user_id and s.plan = 'pro'
       and (s.access_source is distinct from 'paid'      -- Pro manual: inalterado
            or coalesce((select a.has_access from public.billing_teacher_access(_user_id) a
                          where a.source = 'paid' limit 1), false))
  )
$$;

revoke all on function public.teacher_has_pro_access(uuid) from public, anon, authenticated;
grant execute on function public.teacher_has_pro_access(uuid) to service_role;

-- ----------------------------------------------------------------------------------------
-- 4. Permissões Pro existentes passam a usar o Pro efetivo
-- ----------------------------------------------------------------------------------------
create or replace function public.can_access_academy(_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.has_role(_user_id, 'super_admin') or public.teacher_has_pro_access(_user_id)
$$;

revoke all on function public.can_access_academy(uuid) from public;
revoke all on function public.can_access_academy(uuid) from anon;
grant execute on function public.can_access_academy(uuid) to authenticated;

create or replace function public.assert_library_resource_access(_resource_id text)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_access text;
begin
  if v_user is null then
    raise exception 'LIBRARY_AUTH_REQUIRED' using errcode = '42501';
  end if;
  if _resource_id is null or length(_resource_id) not between 1 and 200 then
    raise exception 'INVALID_LIBRARY_RESOURCE' using errcode = '22023';
  end if;

  select access_level into v_access
  from public.library_resource_access where resource_id = _resource_id;
  -- Ausência confirmada é Free; erros de consulta nunca são convertidos em Free.
  v_access := coalesce(v_access, 'free');
  if v_access = 'free' then return v_access; end if;
  if public.has_role(v_user, 'super_admin') or public.teacher_has_pro_access(v_user) then
    return v_access;
  end if;
  raise exception 'LIBRARY_PREMIUM_REQUIRED' using errcode = '42501';
end;
$$;
revoke all on function public.assert_library_resource_access(text) from public, anon;
grant execute on function public.assert_library_resource_access(text) to authenticated;

create or replace function public.placement_access_allowed()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null and (
    public.has_role((select auth.uid()), 'super_admin'::public.app_role)
    or public.teacher_has_pro_access((select auth.uid()))
  );
$$;

revoke all on function public.placement_access_allowed() from public, anon, authenticated;
grant execute on function public.placement_access_allowed() to authenticated;

commit;
