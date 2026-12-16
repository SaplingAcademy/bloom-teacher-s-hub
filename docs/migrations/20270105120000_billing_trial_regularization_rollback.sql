-- ============================================================================================
-- Desfaz 20270105120000_billing_trial_regularization_manual.sql (aplicação MANUAL). Idempotente.
--
-- ORDEM: primeiro reverta o deploy do código (git revert do PR + deploy na Vercel); depois rode este
-- arquivo. Se o código novo continuar no ar sem a migration, ele detecta a ausência de
-- billing_checkout_contract() e interrompe regularizações e novos checkouts com segurança (nada é
-- cancelado nem cobrado), mas ninguém consegue assinar até o código ser revertido.
--
-- Remove: billing_checkout_contract, billing_claim_checkout_v2, billing_retire_pending_checkout.
-- Reafirma public.billing_claim_checkout exatamente como em 20261214120000 (a migration não a altera;
-- isto só desfaz uma versão de rascunho deste PR, se tiver sido aplicada).
-- MANTÉM a coluna billing_subscriptions.checkout_retired_at (nenhum dado é apagado; nada mais a lê).
-- ============================================================================================

drop function if exists public.billing_checkout_contract();
drop function if exists public.billing_claim_checkout_v2(uuid, boolean, text, boolean, integer);
drop function if exists public.billing_retire_pending_checkout(uuid, boolean, text);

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
