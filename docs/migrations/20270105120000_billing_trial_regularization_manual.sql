-- ============================================================================================
-- Bloom — Regularização de pagamento após teste grátis vencido (AbacatePay)
-- Arquivo: docs/migrations/20270105120000_billing_trial_regularization_manual.sql
-- Aplicação MANUAL no SQL Editor do Supabase, DEPOIS de 20261214120000 e ANTES do deploy do código.
-- Idempotente: pode ser aplicada mais de uma vez. Verificação: ..._verify.sql. Desfazer: ..._rollback.sql.
--
-- Compatível com o código que está em produção: public.billing_claim_checkout NÃO é alterada (o
-- código atual continua chamando a mesma função, com o mesmo comportamento). Tudo o que é novo fica
-- em objetos novos, que só o código novo usa:
-- 1. public.billing_checkout_contract() → 20270105 (só service_role). O servidor novo lê esse valor
--    ANTES de qualquer cancelamento na AbacatePay ou criação de checkout; sem ele (migration não
--    aplicada ou desfeita), a operação é interrompida sem cancelar nem cobrar nada.
-- 2. public.billing_claim_checkout_v2 (mesmos parâmetros e permissões da original):
--    a) Teste grátis que terminou SEM pagamento confirmado (status 'trialing', activated_at nulo,
--       trial_ends_at no passado): 'regularization_required'. Nenhum checkout novo enquanto a linha
--       seguir 'trialing': o servidor só segue quando a AbacatePay mostra a assinatura anterior
--       CANCELLED (cancelada pela própria AbacatePay ao esgotar as retentativas, ou por Bloom com
--       autorização do professor e falha confirmada por webhook verificado) e registra esse
--       cancelamento pelo mesmo caminho dos webhooks (billing_apply_event).
--    b) Checkout com teste grátis para conta que já teve teste: 'trial_used'.
--    c) Nunca dois checkouts pagáveis: o pendente do mesmo tipo dos últimos 30 min é reaproveitado;
--       QUALQUER outro pendente ainda não retirado devolve 'retire_required' + checkout_id, e o
--       servidor só segue depois de provar na AbacatePay que aquele link não aceita mais pagamento.
-- 3. Coluna nula billing_subscriptions.checkout_retired_at e função
--    public.billing_retire_pending_checkout (só service_role). A linha retirada continua 'pending':
--    um pagamento tardio ainda é processado pelo webhook.
-- Nada é apagado; nenhuma tabela, RLS, grant ou regra de acesso existente muda; o acesso continua
-- vindo só de eventos confirmados (webhook verificado).
-- ============================================================================================

alter table public.billing_subscriptions add column if not exists checkout_retired_at timestamptz;

comment on column public.billing_subscriptions.checkout_retired_at is
  'Checkout pendente comprovadamente desativado na AbacatePay (não é mais oferecido pelo claim v2).';

-- Versão do contrato de checkout que o servidor exige antes de cancelar ou criar qualquer coisa.
create or replace function public.billing_checkout_contract()
returns integer
language sql
immutable
security invoker
set search_path = ''
as $$ select 20270105 $$;

revoke all on function public.billing_checkout_contract() from public, anon, authenticated;
grant execute on function public.billing_checkout_contract() to service_role;

create or replace function public.billing_claim_checkout_v2(
  p_teacher_id uuid, p_dev_mode boolean, p_method text, p_with_trial boolean,
  p_reuse_seconds integer default 1800)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_row record;
  v_reuse record;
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
  select b.id, b.provider_checkout_id, b.checkout_url into v_reuse
    from public.billing_subscriptions b
   where b.teacher_id = p_teacher_id and b.dev_mode = p_dev_mode and b.status = 'pending'
     and b.method = upper(p_method) and b.with_trial = coalesce(p_with_trial, false)
     and b.checkout_url is not null and b.checkout_retired_at is null
     and b.created_at > now() - make_interval(secs => greatest(coalesce(p_reuse_seconds, 1800), 0))
   order by b.created_at desc
   limit 1;

  -- qualquer OUTRO checkout pendente ainda pagável (mais antigo que a janela ou de outro tipo):
  -- precisa ser comprovadamente desativado na AbacatePay antes de reaproveitar ou criar (nunca dois
  -- pagáveis ao mesmo tempo, inclusive depois que a janela de 30 minutos termina)
  select b.provider_checkout_id into v_row
    from public.billing_subscriptions b
   where b.teacher_id = p_teacher_id and b.dev_mode = p_dev_mode and b.status = 'pending'
     and b.provider_checkout_id is not null and b.checkout_retired_at is null
     and b.id is distinct from v_reuse.id
   order by b.created_at
   limit 1;
  if found then
    return jsonb_build_object('action', 'retire_required', 'checkout_id', v_row.provider_checkout_id);
  end if;

  if v_reuse.id is not null then
    return jsonb_build_object('action', 'reuse', 'checkout_id', v_reuse.provider_checkout_id, 'url', v_reuse.checkout_url);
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

revoke all on function public.billing_claim_checkout_v2(uuid, boolean, text, boolean, integer) from public, anon, authenticated;
grant execute on function public.billing_claim_checkout_v2(uuid, boolean, text, boolean, integer) to service_role;

-- Marca um checkout pendente como desativado (o servidor só chama depois de comprovar na AbacatePay
-- que ele não aceita mais pagamento). Não muda status, valores nem acesso.
create or replace function public.billing_retire_pending_checkout(
  p_teacher_id uuid, p_dev_mode boolean, p_checkout_id text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_teacher_id is null or p_dev_mode is null or coalesce(p_checkout_id, '') !~ '^bill_' then
    raise exception 'BILLING_RETIRE_INVALID' using errcode = '22023';
  end if;
  -- mesma trava do claim: nenhuma reserva concorrente vê um estado intermediário
  perform pg_advisory_xact_lock(hashtextextended(
    'billing_teacher:' || p_teacher_id::text || ':' || p_dev_mode::text, 0));
  update public.billing_subscriptions
     set checkout_retired_at = now(), updated_at = now()
   where teacher_id = p_teacher_id and dev_mode = p_dev_mode
     and provider_checkout_id = p_checkout_id
     and status = 'pending' and checkout_retired_at is null;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

revoke all on function public.billing_retire_pending_checkout(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.billing_retire_pending_checkout(uuid, boolean, text) to service_role;
