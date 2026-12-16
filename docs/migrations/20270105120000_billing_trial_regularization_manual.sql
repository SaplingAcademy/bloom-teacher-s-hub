-- ============================================================================================
-- Bloom — Regularização de pagamento após teste grátis vencido (AbacatePay)
-- Arquivo: docs/migrations/20270105120000_billing_trial_regularization_manual.sql
-- Aplicação MANUAL no SQL Editor do Supabase, DEPOIS de 20261214120000 (billing_claim_checkout).
-- Idempotente: pode ser aplicada mais de uma vez. Verificação: ..._verify.sql. Desfazer: ..._rollback.sql.
--
-- O que muda (só a função public.billing_claim_checkout; mesma assinatura, mesmas permissões):
-- 1. Teste grátis que terminou SEM pagamento confirmado (status 'trialing', activated_at nulo,
--    trial_ends_at no passado) devolve a ação 'regularization_required' em vez de
--    'already_subscribed'. Enquanto a linha seguir 'trialing' no Bloom, nenhum checkout novo é
--    criado: o servidor primeiro confirma na AbacatePay que a assinatura anterior está cancelada
--    (cancelando-a só com autorização do professor) e registra esse cancelamento pelo mesmo caminho
--    dos webhooks (billing_apply_event). Só então a linha deixa de ser 'trialing' e o checkout de
--    regularização (cartão ou Pix, sem teste) pode ser reservado.
-- 2. Checkout com teste grátis para conta que já teve teste: 'trial_used' (o registro já recusava
--    com BILLING_TRIAL_NOT_ELIGIBLE; agora nada é criado na AbacatePay antes).
-- 3. Checkout pago (sem teste) com um pendente recente (30 min) de OUTRA forma de pagamento:
--    'pending_other_checkout' (cartão e Pix nunca ficam pagáveis juntos; o mesmo tipo continua
--    sendo reaproveitado).
-- Nada é apagado; nenhuma tabela, RLS, grant ou dado muda; acesso continua vindo só do webhook.
-- ============================================================================================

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

  -- teste grátis vencido sem pagamento confirmado: a AbacatePay ainda pode cobrar essa assinatura.
  -- Só a regularização (cancelamento confirmado na AbacatePay e registrado no Bloom) libera um novo.
  if exists (
    select 1 from public.billing_subscriptions b
     where b.teacher_id = p_teacher_id and b.dev_mode = p_dev_mode
       and b.status = 'trialing' and b.activated_at is null
       and b.trial_ends_at is not null and b.trial_ends_at <= now()) then
    return jsonb_build_object('action', 'regularization_required');
  end if;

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

  -- um teste grátis por conta: nunca um segundo checkout com teste
  if coalesce(p_with_trial, false) and exists (
    select 1 from public.billing_subscriptions b
     where b.teacher_id = p_teacher_id and b.dev_mode = p_dev_mode and b.trial_ends_at is not null) then
    return jsonb_build_object('action', 'trial_used');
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

  -- checkout pago (sem teste) pendente recente com OUTRA forma de pagamento: uma página pagável
  -- por vez (cartão e Pix da regularização nunca ficam abertos juntos)
  if not coalesce(p_with_trial, false) and exists (
    select 1 from public.billing_subscriptions b
     where b.teacher_id = p_teacher_id and b.dev_mode = p_dev_mode and b.status = 'pending'
       and b.with_trial = false and b.method <> upper(p_method)
       and b.checkout_url is not null
       and b.created_at > now() - make_interval(secs => greatest(coalesce(p_reuse_seconds, 1800), 0))) then
    return jsonb_build_object('action', 'pending_other_checkout');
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
