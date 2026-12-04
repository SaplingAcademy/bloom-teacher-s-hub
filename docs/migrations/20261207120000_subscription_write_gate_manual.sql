-- =========================================================================================
-- Bloqueio de gravações por assinatura (portão comercial no banco)
-- Aplicação MANUAL no SQL Editor do Supabase. Não usar ferramentas de migração gerenciadas.
-- Nome sugerido para salvar a consulta: "Bloom — Bloqueio de gravações por assinatura (aplicação)"
--
-- PRÉ-REQUISITOS
--   20261206120000_abacatepay_card_trial_manual.sql (billing_settings, billing_access_gate,
--   my_access_gate) e as etapas anteriores de cobrança.
--
-- O QUE FAZ
--   1. billing_settings.enforce_write_block (boolean, padrão FALSE): interruptor global.
--      Enquanto for FALSE, nada é bloqueado; aplicar este arquivo não muda o comportamento.
--   2. app_write_allowed(): TRUE quando a gravação é permitida. É sempre TRUE para:
--        - chamadas sem usuário (auth.uid() nulo): service_role (checkout, webhooks), pg_cron,
--          gatilhos do cadastro (Supabase Auth) e anon (que continua decidido só pela RLS);
--        - interruptor desligado;
--        - billing_access_gate = 'ok' (super_admin, Pro manual, Pro pago com acesso,
--          contas sem requires_subscription — todas as contas atuais) ou 'trial' (teste vigente).
--      Só é FALSE para usuário autenticado com gate = 'subscription_required' e interruptor ligado.
--   3. Gatilho por comando (BEFORE INSERT/UPDATE/DELETE, FOR EACH STATEMENT) "bloom_write_gate"
--      em todas as tabelas de public, exceto as da lista de isenção (conta, preferências,
--      notificações, cobrança e auditoria). O gatilho roda também quando a gravação acontece
--      dentro de uma RPC SECURITY DEFINER, porque auth.uid() continua sendo o do usuário que
--      chamou: nenhuma RPC precisa ser reescrita e nenhuma consegue contornar o bloqueio.
--      Erro: SQLSTATE 42501, mensagem ACCESS_SUBSCRIPTION_REQUIRED.
--   4. Storage: três políticas RESTRICTIVE (insert/update/delete) em storage.objects para os
--      buckets resources, contracts e workspace-media. RESTRICTIVE só restringe: são combinadas
--      com AND às políticas existentes (inclusive as RESTRICTIVE do mural por projeto).
--
-- O QUE NÃO MUDA
--   Nenhuma política RLS de tabela é criada, alterada ou removida (as RESTRICTIVE de
--   workspace_notes, workspace_note_images e storage.objects ficam como estão). Leitura (SELECT)
--   não é afetada. Nenhum dado de professor é alterado. Limite de 5 alunos, plano, trial,
--   checkout, webhooks, Closed Alpha, Pro manual e Pix legado seguem iguais. Grants para anon
--   não mudam.
--
-- ROLLBACK
--   Imediato: update public.billing_settings set enforce_write_block = false;
--   Completo: docs/migrations/20261207120000_subscription_write_gate_rollback.sql
--
-- Reexecutar o arquivo é seguro (idempotente). Tudo roda em uma transação.
-- =========================================================================================

begin;

-- 0. Pré-verificações -------------------------------------------------------------------
do $$
declare
  v_not_owned text;
begin
  if to_regclass('public.billing_settings') is null
     or to_regprocedure('public.billing_access_gate(uuid, timestamp with time zone)') is null
     or to_regprocedure('public.my_access_gate()') is null then
    raise exception 'PRECHECK: aplique antes 20261206120000_abacatepay_card_trial_manual.sql';
  end if;
  if (select count(*) from public.billing_settings) <> 1 then
    raise exception 'PRECHECK: billing_settings deve ter exatamente uma linha';
  end if;
  -- Criar gatilho exige ser dono da tabela; melhor parar do que cobrir só parte delas.
  select string_agg(c.relname, ', ' order by c.relname) into v_not_owned
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p')
     and not pg_has_role(current_user, c.relowner, 'USAGE');
  if v_not_owned is not null then
    raise exception 'PRECHECK: tabelas de public sem permissão de dono para %: %', current_user, v_not_owned;
  end if;
end $$;

-- 1. Interruptor global (desligado) ------------------------------------------------------
alter table public.billing_settings
  add column if not exists enforce_write_block boolean not null default false;

comment on column public.billing_settings.enforce_write_block is
  'Liga o bloqueio de gravações para contas com billing_access_gate = subscription_required. FALSE = nada é bloqueado.';

-- 2. Tabelas isentas (gravações permitidas mesmo com assinatura vencida) ---------------------
create or replace function public.bloom_write_gate_exempt_tables()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    -- conta e preferências do próprio professor (login, idioma, onboarding, avisos)
    'profiles', 'settings', 'onboarding', 'teacher_preferences', 'notifications',
    'teacher_checklist_items', 'teacher_diagnostics',
    -- cobrança, plano e papéis: já protegidos pelos próprios grants; gravados por service_role,
    -- webhooks e RPCs de assinatura/cancelamento/celebração, que precisam funcionar após o vencimento
    'teacher_subscriptions', 'billing_subscriptions', 'billing_events', 'billing_settings', 'user_roles',
    -- auditoria e manutenção
    'bloom_security_audit', 'bloom_backfill_conflicts'
  ]::text[]
$$;

revoke all on function public.bloom_write_gate_exempt_tables() from public, anon;
grant execute on function public.bloom_write_gate_exempt_tables() to authenticated, service_role;

-- Buckets do Storage com arquivos operacionais (avatars e academy-covers ficam de fora).
create or replace function public.bloom_write_gate_bucket(p_bucket_id text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_bucket_id = any (array['resources', 'contracts', 'workspace-media']::text[])
$$;

revoke all on function public.bloom_write_gate_bucket(text) from public, anon;
grant execute on function public.bloom_write_gate_bucket(text) to authenticated, service_role;

-- 3. Regra central -------------------------------------------------------------------------
create or replace function public.app_write_allowed()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_claims jsonb;
begin
  -- Sem usuário: service_role, pg_cron, gatilhos do Supabase Auth, anon (decidido pela RLS).
  if v_uid is null then
    return true;
  end if;
  begin
    v_claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  exception when others then
    v_claims := null;
  end;
  if coalesce(v_claims ->> 'role', current_setting('request.jwt.claim.role', true)) = 'service_role' then
    return true;
  end if;
  if not coalesce((select s.enforce_write_block from public.billing_settings s limit 1), false) then
    return true;
  end if;
  return exists (select 1 from public.billing_access_gate(v_uid) g where g.gate in ('ok', 'trial'));
end;
$$;

revoke all on function public.app_write_allowed() from public, anon;
grant execute on function public.app_write_allowed() to authenticated, service_role;

-- 4. Gatilho -------------------------------------------------------------------------------
-- SECURITY DEFINER para não depender de grants do papel que grava (anon, authenticated ou
-- dono de uma RPC); auth.uid() lê o JWT da requisição, então continua sendo o usuário real.
create or replace function public.bloom_write_gate_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.app_write_allowed() then
    raise exception using
      errcode = '42501',
      message = 'ACCESS_SUBSCRIPTION_REQUIRED',
      detail  = format('%s em %I bloqueado: assinatura necessária', tg_op, tg_table_name),
      hint    = 'subscription_required';
  end if;
  return null;
end;
$$;

revoke all on function public.bloom_write_gate_guard() from public, anon, authenticated;

do $$
declare
  r record;
begin
  for r in
    select c.oid::regclass as tbl, c.relname
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p')
  loop
    execute format('drop trigger if exists bloom_write_gate on %s', r.tbl);
    if r.relname <> all (public.bloom_write_gate_exempt_tables()) then
      execute format(
        'create trigger bloom_write_gate before insert or update or delete on %s '
        'for each statement execute function public.bloom_write_gate_guard()', r.tbl);
    end if;
  end loop;
end $$;

-- 5. Storage -------------------------------------------------------------------------------
drop policy if exists bloom_write_gate_storage_insert on storage.objects;
drop policy if exists bloom_write_gate_storage_update on storage.objects;
drop policy if exists bloom_write_gate_storage_delete on storage.objects;

create policy bloom_write_gate_storage_insert on storage.objects
  as restrictive for insert to authenticated
  with check (not public.bloom_write_gate_bucket(bucket_id) or (select public.app_write_allowed()));
create policy bloom_write_gate_storage_update on storage.objects
  as restrictive for update to authenticated
  using (not public.bloom_write_gate_bucket(bucket_id) or (select public.app_write_allowed()))
  with check (not public.bloom_write_gate_bucket(bucket_id) or (select public.app_write_allowed()));
create policy bloom_write_gate_storage_delete on storage.objects
  as restrictive for delete to authenticated
  using (not public.bloom_write_gate_bucket(bucket_id) or (select public.app_write_allowed()));

commit;
