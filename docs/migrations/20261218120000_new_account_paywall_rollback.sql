-- =========================================================================================
-- ROLLBACK de 20261218120000_new_account_paywall_manual.sql (MANUAL, só com aprovação da dona)
-- Restaura billing_access_gate (20261212120000), app_write_allowed (20261207120000) e
-- billing_mark_new_account (20261206120000) exatamente como eram, remove as funções novas e as
-- colunas require_subscription_since / subscription_exempt (as isenções marcadas se perdem).
-- Não apaga dados de professores nem altera requires_subscription. Reexecutar é seguro.
-- =========================================================================================
begin;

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
     or exists (select 1 from public.teacher_subscriptions s
                 where s.teacher_id = p_teacher_id and s.plan = 'pro'
                   and s.access_source is distinct from 'paid') then
    -- super_admin e Pro manual: como hoje
    return query select 'ok'::text, null::timestamptz;
    return;
  end if;

  -- teste grátis de produção vigente (inclusive cancelado pelo professor durante o teste)
  select b.trial_ends_at into v_trial_end
    from public.billing_subscriptions b
   where b.teacher_id = p_teacher_id and b.dev_mode = false
     and public.billing_trial_access(b.status, b.cancel_requested_at, b.trial_ends_at, b.activated_at, p_at)
   order by b.trial_ends_at desc
   limit 1;
  if v_trial_end is not null then
    return query select 'trial'::text, v_trial_end;
    return;
  end if;

  if public.teacher_has_pro_access(p_teacher_id)
     or not coalesce((select s.requires_subscription from public.teacher_subscriptions s
                       where s.teacher_id = p_teacher_id), false) then
    -- Pro pago com acesso e contas existentes: como hoje
    return query select 'ok'::text, null::timestamptz;
    return;
  end if;

  -- teste vencido sem pagamento, cancelada, suspensa ou nunca assinada: os dados ficam guardados
  return query select 'subscription_required'::text, null::timestamptz;
end;
$$;

revoke all on function public.billing_access_gate(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.billing_access_gate(uuid, timestamptz) to service_role;

create or replace function public.app_write_allowed()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_claims jsonb;
  v_role text;
  v_session_role text := current_setting('role', true);
  v_uid uuid;
begin
  begin
    v_claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  exception when others then
    v_claims := null;
  end;
  v_role := coalesce(nullif(v_claims ->> 'role', ''), nullif(current_setting('request.jwt.claim.role', true), ''));
  if v_role is null and v_session_role in ('anon', 'authenticated', 'service_role') then
    v_role := v_session_role;
  end if;

  -- Servidor confiável: JWT de service_role (assinado com a chave secreta).
  if v_role = 'service_role' then
    return true;
  end if;
  -- Chamada interna: nenhum papel de API (pg_cron, SQL Editor, processos internos do Supabase).
  if v_role is null then
    return true;
  end if;
  if not coalesce((select s.enforce_write_block from public.billing_settings s limit 1), false) then
    return true;
  end if;
  -- Daqui em diante o interruptor está ligado: só authenticated identificado e liberado grava.
  if v_role <> 'authenticated' then
    return false; -- anon e qualquer outro papel de API
  end if;
  v_uid := auth.uid();
  if v_uid is null then
    return false;
  end if;
  return exists (select 1 from public.billing_access_gate(v_uid) g where g.gate in ('ok', 'trial'));
end;
$$;

revoke all on function public.app_write_allowed() from public, anon;
grant execute on function public.app_write_allowed() to authenticated, service_role;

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

drop function if exists public.billing_unpaid_account_blocked(uuid);
drop function if exists public.billing_account_requires_subscription(uuid);
alter table public.teacher_subscriptions drop column if exists subscription_exempt;
alter table public.billing_settings drop column if exists require_subscription_since;

commit;
