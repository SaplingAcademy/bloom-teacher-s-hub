-- =========================================================================================
-- Conciliação AbacatePay ↔ Bloom e recuperação de webhooks perdidos
-- Aplicação MANUAL no SQL Editor do Supabase. Não usar ferramentas de migração gerenciadas.
-- Nome sugerido para salvar a consulta: "Bloom — Conciliação de assinaturas (aplicação)"
--
-- PRÉ-REQUISITOS
--   20261203120000 … 20261207120000 (cobrança + bloqueio de gravações), 20261212120000 (teste
--   grátis) e 20261214120000 (assinatura única / duplicatas).
--
-- O QUE FAZ (somente estrutura; nada roda sozinho)
--   1. billing_reconcile_runs: uma execução por ambiente por vez (trava + reserva de 10 min;
--      uma execução que caiu expira e a próxima assume). Auditoria de cada execução.
--   2. billing_reconcile_checks: última verificação de cada assinatura (rodízio por lote).
--   3. billing_alerts: pendências (divergência, webhook perdido, falha da conciliação,
--      cancelamento de duplicata que falhou, possível cobrança indevida/reembolso, evento
--      sem checkout). Uma pendência aberta por chave; repetições só incrementam o contador.
--   4. billing_admin_actions: auditoria das ações administrativas (reprocessar evento,
--      resolver pendência, rodar a conciliação manualmente).
--   5. Funções (somente service_role): candidatos, início/fim da execução, registro da
--      verificação, varredura de pendências do banco, reprocessamento administrativo de
--      eventos 'unknown_checkout' e resolução de pendências — ambas exigem super_admin.
--
-- O QUE NÃO MUDA
--   billing_apply_event / billing_process_event (as correções da conciliação passam por eles,
--   com as mesmas regras: nunca reativa cancelada, ignora fora de ordem, duplicatas sem acesso),
--   concessão do Pro, preço, teste grátis, RLS, grants, bloqueio de gravações e flags.
--   Reembolso nunca é automático; nenhum cancelamento novo além da regra de duplicatas.
--
-- CONSULTAS ADMINISTRATIVAS (somente leitura)
--   select * from public.billing_alerts where resolved_at is null order by severity, last_seen_at desc;
--   select * from public.billing_reconcile_runs order by started_at desc limit 20;
--
-- ROLLBACK: docs/migrations/20261215120000_billing_reconciliation_rollback.sql
-- Reexecutar o arquivo é seguro (idempotente). Tudo roda em uma transação.
-- =========================================================================================

begin;

-- 0. Pré-verificações -------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.billing_apply_event(jsonb)') is null
     or to_regprocedure('public.billing_duplicate_cancel_target(text, boolean)') is null
     or to_regclass('public.billing_duplicate_subscriptions') is null
     or to_regprocedure('public.has_role(uuid, public.app_role)') is null
     or to_regclass('public.bloom_write_gate_exemptions') is null then
    raise exception 'PRECHECK: aplique antes 20261203120000…20261207120000, 20261212120000 e 20261214120000';
  end if;
end $$;

-- 1. Execuções ----------------------------------------------------------------------------
create table if not exists public.billing_reconcile_runs (
  id               uuid primary key default gen_random_uuid(),
  dev_mode         boolean not null,
  mode             text not null check (mode in ('report', 'apply')),
  trigger          text not null check (trigger in ('cron', 'admin')),
  started_by       uuid,
  status           text not null default 'running'
                   check (status in ('running', 'ok', 'partial', 'failed', 'expired')),
  started_at       timestamptz not null default now(),
  lease_expires_at timestamptz not null,
  finished_at      timestamptz,
  checked          integer not null default 0,
  corrected        integer not null default 0,
  alerts           integer not null default 0,
  errors           integer not null default 0,
  error            text
);
-- uma única execução em andamento por ambiente
create unique index if not exists billing_reconcile_runs_one_running
  on public.billing_reconcile_runs(dev_mode) where status = 'running';
create index if not exists idx_billing_reconcile_runs_started on public.billing_reconcile_runs(started_at desc);

-- 2. Última verificação por assinatura ------------------------------------------------------
create table if not exists public.billing_reconcile_checks (
  subscription_id    uuid primary key references public.billing_subscriptions(id) on delete cascade,
  last_run_id        uuid references public.billing_reconcile_runs(id) on delete set null,
  last_checked_at    timestamptz not null default now(),
  last_result        text not null,
  gateway_status     text,
  consecutive_errors integer not null default 0
);

-- 3. Pendências -----------------------------------------------------------------------------
create table if not exists public.billing_alerts (
  id                       uuid primary key default gen_random_uuid(),
  kind                     text not null check (kind in (
                             'divergence', 'lost_webhook', 'reconcile_failure',
                             'duplicate_cancel_failed', 'refund_required', 'unmatched_event')),
  severity                 text not null check (severity in ('warning', 'critical')),
  dedupe_key               text not null,
  dev_mode                 boolean not null,
  teacher_id               uuid,
  subscription_id          uuid references public.billing_subscriptions(id) on delete set null,
  provider_subscription_id text,
  event_id                 text,
  details                  jsonb not null default '{}'::jsonb,
  occurrences              integer not null default 1,
  first_seen_at            timestamptz not null default now(),
  last_seen_at             timestamptz not null default now(),
  resolved_at              timestamptz,
  resolved_by              uuid,
  resolution_note          text
);
create unique index if not exists billing_alerts_one_open
  on public.billing_alerts(dedupe_key) where resolved_at is null;
create index if not exists idx_billing_alerts_open
  on public.billing_alerts(severity, last_seen_at desc) where resolved_at is null;

-- 4. Auditoria administrativa ------------------------------------------------------------------
create table if not exists public.billing_admin_actions (
  id         uuid primary key default gen_random_uuid(),
  admin_id   uuid not null,
  action     text not null check (action in ('reprocess_event', 'resolve_alert', 'run_reconcile')),
  target     text not null,
  note       text,
  result     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

comment on table public.billing_reconcile_runs is 'Execuções da conciliação AbacatePay (service_role).';
comment on table public.billing_reconcile_checks is 'Última verificação de cada assinatura na conciliação (service_role).';
comment on table public.billing_alerts is 'Pendências de cobrança para o administrador; reembolso e cancelamentos nunca automáticos (service_role).';
comment on table public.billing_admin_actions is 'Auditoria de ações administrativas de cobrança (service_role).';

do $$
declare t text;
begin
  foreach t in array array['billing_reconcile_runs', 'billing_reconcile_checks', 'billing_alerts', 'billing_admin_actions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    if to_regprocedure('public.bloom_student_isolate(regclass)') is not null then
      perform public.bloom_student_isolate(('public.' || t)::regclass);
    end if;
  end loop;
end $$;

insert into public.bloom_write_gate_exemptions (table_name, reason) values
  ('billing_reconcile_runs',   'cobrança: execuções da conciliação (service_role)'),
  ('billing_reconcile_checks', 'cobrança: verificações da conciliação (service_role)'),
  ('billing_alerts',           'cobrança: pendências administrativas (service_role)'),
  ('billing_admin_actions',    'cobrança: auditoria de ações administrativas (service_role)')
on conflict (table_name) do nothing;

-- 5. Início e fim da execução ---------------------------------------------------------------------
-- NULL = outra execução ativa neste ambiente (a chamada termina sem fazer nada).
create or replace function public.billing_reconcile_begin(
  p_dev_mode boolean, p_mode text, p_trigger text, p_started_by uuid default null, p_lease_seconds integer default 600)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_mode not in ('report', 'apply') or p_trigger not in ('cron', 'admin') or p_dev_mode is null then
    raise exception 'BILLING_RECONCILE_INVALID' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('billing_reconcile:' || p_dev_mode::text, 0));
  -- execução que caiu sem terminar: expira e libera a próxima (falha temporária recuperável)
  update public.billing_reconcile_runs
     set status = 'expired', finished_at = now(), error = coalesce(error, 'lease_expired')
   where dev_mode = p_dev_mode and status = 'running' and lease_expires_at < now();
  if exists (select 1 from public.billing_reconcile_runs where dev_mode = p_dev_mode and status = 'running') then
    return null;
  end if;
  insert into public.billing_reconcile_runs (dev_mode, mode, trigger, started_by, lease_expires_at)
  values (p_dev_mode, p_mode, p_trigger, p_started_by,
          now() + make_interval(secs => least(greatest(coalesce(p_lease_seconds, 600), 30), 3600)))
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.billing_reconcile_finish(
  p_run_id uuid, p_status text, p_checked integer, p_corrected integer, p_alerts integer, p_errors integer,
  p_error text default null)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_run public.billing_reconcile_runs%rowtype;
begin
  if p_status not in ('ok', 'partial', 'failed') then
    raise exception 'BILLING_RECONCILE_INVALID' using errcode = 'P0001';
  end if;
  update public.billing_reconcile_runs set
    status      = p_status,
    finished_at = now(),
    checked     = greatest(coalesce(p_checked, 0), 0),
    corrected   = greatest(coalesce(p_corrected, 0), 0),
    alerts      = greatest(coalesce(p_alerts, 0), 0),
    errors      = greatest(coalesce(p_errors, 0), 0),
    error       = left(p_error, 300)
  where id = p_run_id and status = 'running'
  returning * into v_run;
  if not found then
    return 'not_running'; -- expirou e outra execução assumiu: nada a registrar
  end if;
  if p_status = 'ok' then
    -- execução limpa: a falha anterior da conciliação deixa de estar pendente
    update public.billing_alerts set
      resolved_at = now(), resolution_note = 'auto: execução seguinte sem falhas'
    where resolved_at is null and kind = 'reconcile_failure'
      and dedupe_key = 'reconcile_failure:' || v_run.dev_mode::text;
  else
    perform public.billing_raise_alert('reconcile_failure', 'reconcile_failure:' || v_run.dev_mode::text,
      case when p_status = 'failed' then 'critical' else 'warning' end, v_run.dev_mode, null, null,
      jsonb_build_object('run_id', v_run.id, 'status', p_status, 'errors', v_run.errors, 'error', v_run.error));
  end if;
  return p_status;
end;
$$;

-- 6. Pendências -----------------------------------------------------------------------------------------
-- Professor, ambiente e id do provedor vêm da assinatura no banco, nunca de quem chama.
create or replace function public.billing_raise_alert(
  p_kind text, p_dedupe_key text, p_severity text, p_dev_mode boolean,
  p_subscription_id uuid default null, p_event_id text default null, p_details jsonb default '{}'::jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_sub     public.billing_subscriptions%rowtype;
  v_details jsonb := coalesce(p_details, '{}'::jsonb);
  v_id      uuid;
begin
  if p_dedupe_key is null or length(p_dedupe_key) > 300 then
    raise exception 'BILLING_ALERT_INVALID' using errcode = 'P0001';
  end if;
  if octet_length(v_details::text) > 8000 then
    v_details := jsonb_build_object('truncated', true);
  end if;
  if p_subscription_id is not null then
    select * into v_sub from public.billing_subscriptions where id = p_subscription_id;
    if not found then
      raise exception 'BILLING_ALERT_SUBSCRIPTION_NOT_FOUND' using errcode = 'P0001';
    end if;
  end if;
  insert into public.billing_alerts
    (kind, severity, dedupe_key, dev_mode, teacher_id, subscription_id, provider_subscription_id, event_id, details)
  values
    (p_kind, p_severity, p_dedupe_key, coalesce(v_sub.dev_mode, p_dev_mode), v_sub.teacher_id, v_sub.id,
     v_sub.provider_subscription_id, p_event_id, v_details)
  on conflict (dedupe_key) where resolved_at is null do update set
    occurrences  = public.billing_alerts.occurrences + 1,
    last_seen_at = now(),
    severity     = case when excluded.severity = 'critical' then 'critical' else public.billing_alerts.severity end,
    details      = excluded.details,
    provider_subscription_id = coalesce(excluded.provider_subscription_id, public.billing_alerts.provider_subscription_id)
  returning id into v_id;
  return v_id;
end;
$$;

-- 7. Candidatos: assinaturas que valem a pena consultar na AbacatePay -------------------------------
--   - vivas, duplicadas e canceladas há menos de 45 dias (cobrança depois do cancelamento);
--   - checkouts pendentes de 10 min a 7 dias (pagamento cujo webhook não chegou).
-- Rodízio: as verificadas há mais tempo primeiro.
create or replace function public.billing_reconcile_candidates(p_dev_mode boolean, p_limit integer default 100)
returns table (
  id uuid, teacher_id uuid, dev_mode boolean, status text, method text, with_trial boolean,
  provider_checkout_id text, provider_subscription_id text, current_period_end timestamptz,
  trial_ends_at timestamptz, cancel_requested_at timestamptz, cancelled_at timestamptz,
  last_event_at timestamptz, created_at timestamptz, duplicate_id uuid, duplicate_cancel_status text,
  duplicate_refund_status text)
language sql
stable
security invoker
set search_path = ''
as $$
  select s.id, s.teacher_id, s.dev_mode, s.status, s.method, s.with_trial, s.provider_checkout_id,
         s.provider_subscription_id, s.current_period_end, s.trial_ends_at, s.cancel_requested_at,
         s.cancelled_at, s.last_event_at, s.created_at, d.id, d.cancel_status, d.refund_status
    from public.billing_subscriptions s
    left join public.billing_duplicate_subscriptions d on d.subscription_id = s.id
    left join public.billing_reconcile_checks c on c.subscription_id = s.id
   where s.dev_mode = p_dev_mode
     and (   (s.status in ('trialing', 'active', 'grace', 'duplicate') and s.provider_subscription_id is not null)
          or (s.status = 'cancelled' and s.provider_subscription_id is not null
              and coalesce(s.cancelled_at, s.updated_at) > now() - interval '45 days')
          or (s.status = 'pending' and s.provider_checkout_id is not null
              and s.created_at between now() - interval '7 days' and now() - interval '10 minutes'))
   order by c.last_checked_at nulls first, s.created_at
   limit least(greatest(coalesce(p_limit, 100), 1), 500)
$$;

-- 8. Registro da verificação de uma assinatura ------------------------------------------------------
-- p_open_divergences: chaves de divergência ainda presentes; as demais divergências abertas da
-- assinatura são encerradas automaticamente (a condição não se repetiu na consulta ao gateway).
create or replace function public.billing_reconcile_record_check(
  p_run_id uuid, p_subscription_id uuid, p_result text, p_gateway_status text, p_error boolean,
  p_open_divergences text[] default '{}')
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not exists (select 1 from public.billing_reconcile_runs where id = p_run_id and status = 'running') then
    raise exception 'BILLING_RECONCILE_NOT_RUNNING' using errcode = 'P0001';
  end if;
  insert into public.billing_reconcile_checks
    (subscription_id, last_run_id, last_checked_at, last_result, gateway_status, consecutive_errors)
  values (p_subscription_id, p_run_id, now(), left(p_result, 80), left(p_gateway_status, 40),
          case when p_error then 1 else 0 end)
  on conflict (subscription_id) do update set
    last_run_id        = excluded.last_run_id,
    last_checked_at    = excluded.last_checked_at,
    last_result        = excluded.last_result,
    gateway_status     = coalesce(excluded.gateway_status, public.billing_reconcile_checks.gateway_status),
    consecutive_errors = case when p_error then public.billing_reconcile_checks.consecutive_errors + 1 else 0 end;
  -- com erro de leitura nada é encerrado (sem confirmação do gateway)
  if not p_error then
    update public.billing_alerts set
      resolved_at = now(), resolution_note = 'auto: divergência não encontrada na conciliação seguinte'
    where resolved_at is null and kind = 'divergence' and subscription_id = p_subscription_id
      and not (dedupe_key = any (coalesce(p_open_divergences, '{}')));
  end if;
end;
$$;

-- 9. Varredura do banco: pendências que não dependem do gateway ------------------------------------
create or replace function public.billing_reconcile_scan(p_dev_mode boolean)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r record;
  n integer := 0;
begin
  -- duplicata cujo cancelamento falhou ou precisa de ação (sem id da assinatura)
  for r in select d.* from public.billing_duplicate_subscriptions d
            where d.dev_mode = p_dev_mode and d.cancel_status in ('failed', 'needs_admin') and d.resolved_at is null loop
    perform public.billing_raise_alert('duplicate_cancel_failed', 'duplicate_cancel_failed:' || r.subscription_id,
      'critical', p_dev_mode, r.subscription_id, r.detected_event_id,
      jsonb_build_object('cancel_status', r.cancel_status, 'attempts', r.cancel_attempts,
                         'last_error', r.last_cancel_error, 'legitimate_subscription_id', r.legitimate_subscription_id));
    n := n + 1;
  end loop;
  -- cobrança em duplicata: reembolso manual necessário
  for r in select d.* from public.billing_duplicate_subscriptions d
            where d.dev_mode = p_dev_mode and d.refund_status = 'required' and d.resolved_at is null loop
    perform public.billing_raise_alert('refund_required', 'refund_required:' || r.subscription_id,
      'critical', p_dev_mode, r.subscription_id, r.detected_event_id,
      jsonb_build_object('charge_count', r.charge_count, 'charged_amount_cents', r.charged_amount_cents,
                         'last_charge_at', r.last_charge_at));
    n := n + 1;
  end loop;
  -- evento recebido há mais de 1 h sem checkout registrado (nunca aplicado)
  for r in select e.event_id, e.event_type, e.provider_checkout_id, e.received_at from public.billing_events e
            where e.dev_mode = p_dev_mode and e.outcome = 'unknown_checkout'
              and e.received_at < now() - interval '1 hour' loop
    perform public.billing_raise_alert('unmatched_event', 'unmatched_event:' || r.event_id, 'warning', p_dev_mode,
      null, r.event_id, jsonb_build_object('event_type', r.event_type, 'checkout_id', r.provider_checkout_id,
                                           'received_at', r.received_at));
    n := n + 1;
  end loop;
  -- eventos recusados por ambiente/assinatura divergentes
  for r in select e.event_id, e.event_type, e.outcome, e.teacher_id from public.billing_events e
            where e.dev_mode = p_dev_mode and e.outcome in ('environment_mismatch', 'subscription_mismatch')
              and e.received_at > now() - interval '45 days' loop
    perform public.billing_raise_alert('divergence', 'event:' || r.event_id, 'warning', p_dev_mode, null,
      r.event_id, jsonb_build_object('reason', r.outcome, 'event_type', r.event_type));
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- 10. Ações administrativas (o servidor confirma a sessão; o banco confere o papel de novo) ----------
create or replace function public.billing_admin_reprocess_event(p_event_id text, p_admin_id uuid, p_note text default null)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_checkout text;
  v_prev     text;
  v_result   jsonb;
begin
  if p_admin_id is null or not public.has_role(p_admin_id, 'super_admin') then
    raise exception 'BILLING_ADMIN_REQUIRED' using errcode = '42501';
  end if;
  select provider_checkout_id into v_checkout from public.billing_events where event_id = p_event_id;
  if not found then
    raise exception 'BILLING_EVENT_NOT_STORED' using errcode = 'P0001';
  end if;
  -- mesma ordem de travas do webhook: checkout → evento
  perform pg_advisory_xact_lock(hashtextextended('billing_checkout:' || coalesce(v_checkout, ''), 0));
  select outcome into v_prev from public.billing_events where event_id = p_event_id for update;
  if v_prev is distinct from 'unknown_checkout' then
    -- já aplicado (ou recusado por regra definitiva): idempotente, nada muda
    v_result := jsonb_build_object('outcome', 'not_reprocessable', 'previous_outcome', v_prev);
  else
    -- reprocessa com os parâmetros guardados da entrega original (nada vem do navegador)
    v_result := public.billing_process_event(p_event_id) || jsonb_build_object('previous_outcome', v_prev);
  end if;
  insert into public.billing_admin_actions (admin_id, action, target, note, result)
  values (p_admin_id, 'reprocess_event', p_event_id, left(p_note, 500), v_result);
  if v_result->>'outcome' is distinct from 'not_reprocessable' and v_result->>'outcome' <> 'unknown_checkout' then
    update public.billing_alerts set
      resolved_at = now(), resolved_by = p_admin_id, resolution_note = 'evento reprocessado: ' || (v_result->>'outcome')
    where resolved_at is null and dedupe_key = 'unmatched_event:' || p_event_id;
  end if;
  return v_result;
end;
$$;

create or replace function public.billing_admin_resolve_alert(p_alert_id uuid, p_admin_id uuid, p_note text)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_kind text;
begin
  if p_admin_id is null or not public.has_role(p_admin_id, 'super_admin') then
    raise exception 'BILLING_ADMIN_REQUIRED' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_note, ''))) < 3 then
    raise exception 'BILLING_ALERT_NOTE_REQUIRED' using errcode = 'P0001';
  end if;
  update public.billing_alerts set
    resolved_at = now(), resolved_by = p_admin_id, resolution_note = left(btrim(p_note), 500)
  where id = p_alert_id and resolved_at is null
  returning kind into v_kind;
  insert into public.billing_admin_actions (admin_id, action, target, note, result)
  values (p_admin_id, 'resolve_alert', p_alert_id::text, left(btrim(p_note), 500),
          jsonb_build_object('outcome', case when v_kind is null then 'not_open' else 'resolved' end, 'kind', v_kind));
  return case when v_kind is null then 'not_open' else 'resolved' end;
end;
$$;

create or replace function public.billing_admin_record_action(p_admin_id uuid, p_action text, p_target text, p_result jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_admin_id is null or not public.has_role(p_admin_id, 'super_admin') then
    raise exception 'BILLING_ADMIN_REQUIRED' using errcode = '42501';
  end if;
  insert into public.billing_admin_actions (admin_id, action, target, result)
  values (p_admin_id, p_action, left(p_target, 200), coalesce(p_result, '{}'::jsonb));
end;
$$;

-- 11. Permissões: somente service_role (o servidor da Bloom) -----------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'public.billing_reconcile_begin(boolean, text, text, uuid, integer)',
    'public.billing_reconcile_finish(uuid, text, integer, integer, integer, integer, text)',
    'public.billing_raise_alert(text, text, text, boolean, uuid, text, jsonb)',
    'public.billing_reconcile_candidates(boolean, integer)',
    'public.billing_reconcile_record_check(uuid, uuid, text, text, boolean, text[])',
    'public.billing_reconcile_scan(boolean)',
    'public.billing_admin_reprocess_event(text, uuid, text)',
    'public.billing_admin_resolve_alert(uuid, uuid, text)',
    'public.billing_admin_record_action(uuid, text, text, jsonb)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

commit;
