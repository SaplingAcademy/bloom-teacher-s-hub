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
--   2. app_write_allowed(): decide pela ORIGEM da chamada, não só por auth.uid():
--        - service_role (JWT do servidor: checkout, webhooks, admin)       → permitido;
--        - chamada interna (sem papel de API: pg_cron, SQL Editor, Supabase Auth/Storage
--          internos)                                                          → permitido;
--        - interruptor desligado                                            → permitido;
--        - authenticated com billing_access_gate 'ok' (super_admin, Pro manual, Pro pago,
--          contas sem requires_subscription) ou 'trial'                     → permitido;
--        - authenticated com 'subscription_required', authenticated sem usuário, anon ou
--          qualquer outro papel de API                                      → BLOQUEADO.
--      Anon não identifica ninguém; bloqueá-lo nas tabelas protegidas impede que uma conta
--      vencida grave por RPCs anônimas. Tabelas que precisem de escrita pública devem ser
--      isentas explicitamente.
--   3. Três gatilhos AFTER ... FOR EACH STATEMENT com tabelas de transição em cada tabela
--      protegida (bloom_write_gate_ins / _upd / _del). Só bloqueiam quando o comando alterou
--      linhas de fato: UPDATE/DELETE que não encontram nada e ON CONFLICT DO NOTHING sobre
--      registros existentes passam. A exceção desfaz o comando inteiro (inclusive cascatas e
--      gravações feitas por outros gatilhos). Disparam também dentro de RPCs SECURITY DEFINER.
--      Erro: SQLSTATE 42501, mensagem ACCESS_SUBSCRIPTION_REQUIRED.
--   4. Classificação obrigatória: toda tabela de public (exceto as de extensões) é PROTEGIDA
--      (tem os três gatilhos) ou ISENTA (linha em bloom_write_gate_exemptions, com motivo).
--      bloom_write_gate_unclassified() lista o que estiver fora disso; os testes falham se
--      não estiver vazia. Novas migrations: select public.bloom_write_gate_protect('public.x');
--      ou insert into public.bloom_write_gate_exemptions (table_name, reason) values (...);
--   5. Storage: três políticas RESTRICTIVE (insert/update/delete) em storage.objects para os
--      buckets resources, contracts e workspace-media, combinadas com AND às existentes.
--
-- O QUE NÃO MUDA
--   Nenhuma política RLS de tabela é criada, alterada ou removida. Leitura (SELECT) não é
--   afetada. Nenhum dado de professor é alterado. Limite de 5 alunos, plano, trial, checkout,
--   webhooks, Closed Alpha, Pro manual e Pix legado seguem iguais. Tabelas de extensões não
--   recebem gatilhos.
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
begin
  if to_regclass('public.billing_settings') is null
     or to_regprocedure('public.billing_access_gate(uuid, timestamp with time zone)') is null
     or to_regprocedure('public.my_access_gate()') is null then
    raise exception 'PRECHECK: aplique antes 20261206120000_abacatepay_card_trial_manual.sql';
  end if;
  if (select count(*) from public.billing_settings) <> 1 then
    raise exception 'PRECHECK: billing_settings deve ter exatamente uma linha';
  end if;
end $$;

-- 1. Interruptor global (desligado) ------------------------------------------------------
alter table public.billing_settings
  add column if not exists enforce_write_block boolean not null default false;

comment on column public.billing_settings.enforce_write_block is
  'Liga o bloqueio de gravações para contas com billing_access_gate = subscription_required. FALSE = nada é bloqueado.';

-- 2. Isenções explícitas (gravação liberada mesmo com assinatura vencida) -----------------
create table if not exists public.bloom_write_gate_exemptions (
  table_name text primary key,
  reason     text not null check (length(btrim(reason)) > 0),
  created_at timestamptz not null default now()
);
alter table public.bloom_write_gate_exemptions enable row level security;
revoke all on public.bloom_write_gate_exemptions from public, anon, authenticated;
grant select on public.bloom_write_gate_exemptions to service_role;

insert into public.bloom_write_gate_exemptions (table_name, reason) values
  ('profiles',                    'conta: nome, foto, idioma e fuso do próprio professor'),
  ('settings',                    'conta: preferências e configurações do próprio professor'),
  ('onboarding',                  'conta: respostas do onboarding'),
  ('teacher_preferences',         'conta: preferências do professor'),
  ('notifications',               'conta: marcar avisos como lidos'),
  ('teacher_checklist_items',     'conta: checklist inicial'),
  ('teacher_diagnostics',         'conta: diagnóstico (somente leitura no app)'),
  ('teacher_subscriptions',       'cobrança: protegida pelos próprios grants; gravada por service_role e RPCs de plano'),
  ('billing_subscriptions',       'cobrança: protegida pelos próprios grants; checkout, webhooks e cancelamento'),
  ('billing_events',              'cobrança: eventos de webhook (service_role)'),
  ('billing_settings',            'cobrança: configuração global, inclusive este interruptor'),
  ('user_roles',                  'papéis: protegida pelos próprios grants'),
  ('bloom_security_audit',        'auditoria'),
  ('bloom_backfill_conflicts',    'manutenção'),
  ('bloom_write_gate_exemptions', 'esta própria tabela de classificação')
on conflict (table_name) do nothing;

create or replace function public.bloom_write_gate_exempt_tables()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(e.table_name order by e.table_name), '{}'::text[]) from public.bloom_write_gate_exemptions e
$$;

revoke all on function public.bloom_write_gate_exempt_tables() from public, anon, authenticated;
grant execute on function public.bloom_write_gate_exempt_tables() to service_role;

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
-- Papel da requisição: o JWT verificado pelo PostgREST/Storage (request.jwt.claims) e, como
-- reforço, o papel da sessão (SET ROLE da API). current_setting('role') não muda dentro de
-- funções SECURITY DEFINER, então continua refletindo quem chamou.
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

-- 4. Gatilhos ------------------------------------------------------------------------------
-- AFTER ... FOR EACH STATEMENT com tabelas de transição: só bloqueia se o comando alterou
-- linhas. SECURITY DEFINER para não depender de grants do papel que grava.
create or replace function public.bloom_write_gate_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_changed boolean;
begin
  if tg_op = 'DELETE' then
    select exists (select 1 from bloom_old) into v_changed;
  else
    select exists (select 1 from bloom_new) into v_changed;
  end if;
  if v_changed and not public.app_write_allowed() then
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

-- Protege uma tabela de public (idempotente). Para usar em toda migration que criar tabela.
create or replace function public.bloom_write_gate_protect(p_table regclass)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_schema text;
  v_name text;
  v_kind "char";
begin
  select n.nspname, c.relname, c.relkind into v_schema, v_name, v_kind
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.oid = p_table;
  if v_schema <> 'public' or v_kind not in ('r', 'p') then
    raise exception 'bloom_write_gate_protect: % não é tabela de public', p_table;
  end if;
  if exists (select 1 from public.bloom_write_gate_exemptions e where e.table_name = v_name) then
    raise exception 'bloom_write_gate_protect: % está isenta; remova a isenção antes de proteger', p_table;
  end if;
  if exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = p_table and d.deptype = 'e') then
    raise exception 'bloom_write_gate_protect: % pertence a uma extensão', p_table;
  end if;
  execute format('drop trigger if exists bloom_write_gate on %s', p_table); -- versão anterior deste PR
  execute format('drop trigger if exists bloom_write_gate_ins on %s', p_table);
  execute format('drop trigger if exists bloom_write_gate_upd on %s', p_table);
  execute format('drop trigger if exists bloom_write_gate_del on %s', p_table);
  execute format('create trigger bloom_write_gate_ins after insert on %s referencing new table as bloom_new '
                 'for each statement execute function public.bloom_write_gate_guard()', p_table);
  execute format('create trigger bloom_write_gate_upd after update on %s referencing old table as bloom_old new table as bloom_new '
                 'for each statement execute function public.bloom_write_gate_guard()', p_table);
  execute format('create trigger bloom_write_gate_del after delete on %s referencing old table as bloom_old '
                 'for each statement execute function public.bloom_write_gate_guard()', p_table);
end;
$$;

revoke all on function public.bloom_write_gate_protect(regclass) from public, anon, authenticated;

-- Situação de cada tabela de public (exceto extensões): protegida, isenta ou problema.
create or replace function public.bloom_write_gate_status()
returns table (table_name text, status text)
language sql
stable
security definer
set search_path = ''
as $$
  with t as (
    select c.oid, c.relname,
           exists (select 1 from public.bloom_write_gate_exemptions e where e.table_name = c.relname) as isenta,
           (select count(*) from pg_trigger g where g.tgrelid = c.oid and not g.tgisinternal
              and g.tgname in ('bloom_write_gate_ins', 'bloom_write_gate_upd', 'bloom_write_gate_del')
              and g.tgenabled <> 'D') as gatilhos
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p')
       and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
  )
  select relname::text,
         case when isenta and gatilhos = 0 then 'isenta'
              when isenta then 'ISENTA_COM_GATILHO'
              when gatilhos = 3 then 'protegida'
              when gatilhos > 0 then 'PROTECAO_PARCIAL'
              else 'SEM_CLASSIFICACAO' end
    from t
   order by 1
$$;

create or replace function public.bloom_write_gate_unclassified()
returns table (table_name text, status text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.table_name, s.status from public.bloom_write_gate_status() s where s.status not in ('protegida', 'isenta')
$$;

revoke all on function public.bloom_write_gate_status() from public, anon, authenticated;
revoke all on function public.bloom_write_gate_unclassified() from public, anon, authenticated;
grant execute on function public.bloom_write_gate_status() to service_role;
grant execute on function public.bloom_write_gate_unclassified() to service_role;

-- Instalação: toda tabela de public não isenta e fora de extensões.
do $$
declare
  r record;
  v_not_owned text;
begin
  select string_agg(c.relname, ', ' order by c.relname) into v_not_owned
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p')
     and not exists (select 1 from public.bloom_write_gate_exemptions e where e.table_name = c.relname)
     and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
     and not pg_has_role(current_user, c.relowner, 'USAGE');
  if v_not_owned is not null then
    raise exception 'PRECHECK: tabelas de public sem permissão de dono para %: %', current_user, v_not_owned;
  end if;

  for r in
    select c.oid::regclass as tbl, c.relname
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p')
       and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
  loop
    if exists (select 1 from public.bloom_write_gate_exemptions e where e.table_name = r.relname) then
      execute format('drop trigger if exists bloom_write_gate on %s', r.tbl);
      execute format('drop trigger if exists bloom_write_gate_ins on %s', r.tbl);
      execute format('drop trigger if exists bloom_write_gate_upd on %s', r.tbl);
      execute format('drop trigger if exists bloom_write_gate_del on %s', r.tbl);
    else
      perform public.bloom_write_gate_protect(r.tbl);
    end if;
  end loop;

  if exists (select 1 from public.bloom_write_gate_unclassified()) then
    raise exception 'Tabelas sem classificação após a instalação: %',
      (select string_agg(table_name || '=' || status, ', ') from public.bloom_write_gate_unclassified());
  end if;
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
