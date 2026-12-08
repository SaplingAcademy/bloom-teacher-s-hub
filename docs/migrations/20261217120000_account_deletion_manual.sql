-- =========================================================================================
-- Exclusão da própria conta pelo professor ("Excluir minha conta" em Meu Perfil)
-- Aplicação MANUAL no SQL Editor do Supabase. Não usar ferramentas de migração gerenciadas.
-- Nome sugerido para salvar a consulta: "Bloom — Exclusão de conta (aplicação)"
--
-- PRÉ-REQUISITOS
--   20261105040000 (papéis/has_role), 20261203120000 … 20261207120000 (cobrança + bloqueio de
--   gravações). O portal do aluno (20261208120000) é opcional.
--
-- FLUXO (o servidor, com service_role, conduz; o professor nunca informa um id)
--   1. account_deletion_begin(professor): abre/retoma UM pedido por professor (reserva de 3 min,
--      tentativas contadas). Recusa contas de aluno e super_admin.
--   2. O servidor cancela na AbacatePay toda assinatura que ainda possa cobrar e registra o
--      resultado (account_deletion_mark → 'billing_cleared', com os ids internos resolvidos).
--      Falha no cancelamento → 'failed' e NADA é apagado.
--   3. account_deletion_storage_objects lista os arquivos do professor (e dos acessos de aluno
--      que ele criou); o servidor os remove pela API do Storage → 'storage_cleared'.
--   4. account_deletion_execute: UMA transação. Confere de novo que nenhuma assinatura viva ficou
--      sem cancelamento confirmado e que não há checkout recente pendente; arquiva avaliações
--      publicadas, remove versões de posts que travariam a cascata, apaga os acessos de aluno do
--      professor, apaga auth.users (cascata em todo dado ligado por FK), varre colunas
--      teacher_id/user_id/author_id/owner_id SEM FK (dados que a cascata não alcança) e marca o
--      pedido como 'completed'. Qualquer erro desfaz tudo (o pedido fica 'failed', retentável).
--
-- RETENÇÃO (obrigação legal, acesso só service_role)
--   billing_subscriptions, billing_events, billing_duplicate_subscriptions, billing_alerts,
--   billing_admin_actions e account_deletion_requests permanecem (sem dados de perfil; só ids,
--   valores, datas e códigos). Para isso a FK billing_subscriptions.teacher_id → profiles
--   (ON DELETE RESTRICT) vira o gatilho account_deletion_profile_guard: o perfil com histórico
--   de cobrança continua impossível de apagar, EXCETO dentro de account_deletion_execute.
--
-- O QUE NÃO MUDA
--   Regras de cobrança, webhooks, billing_apply_event, concessão do Pro, preço, teste grátis,
--   RLS, bloqueio de gravações, flags. Nenhuma conta é apagada por esta migration.
--
-- CONSULTAS ADMINISTRATIVAS (somente leitura)
--   select id, teacher_id, status, attempts, last_error, billing_summary, updated_at
--     from public.account_deletion_requests where status <> 'completed' order by updated_at desc;
--
-- ROLLBACK: docs/migrations/20261217120000_account_deletion_rollback.sql
-- Reexecutar o arquivo é seguro (idempotente). Tudo roda em uma transação.
-- =========================================================================================

begin;

-- 0. Pré-verificações -------------------------------------------------------------------
do $$
begin
  if to_regclass('public.billing_subscriptions') is null
     or to_regclass('public.profiles') is null
     or to_regprocedure('public.has_role(uuid, public.app_role)') is null
     or to_regclass('public.bloom_write_gate_exemptions') is null then
    raise exception 'PRECHECK: aplique antes 20261105040000 e 20261203120000…20261207120000';
  end if;
end $$;

-- 1. Pedidos de exclusão (auditoria; sem FK: sobrevive à conta) ---------------------------
create table if not exists public.account_deletion_requests (
  id              uuid primary key default gen_random_uuid(),
  teacher_id      uuid not null,
  status          text not null default 'started'
                  check (status in ('started', 'billing_cleared', 'storage_cleared', 'completed', 'failed')),
  attempts        integer not null default 1 check (attempts > 0),
  lease_until     timestamptz,
  billing_summary jsonb not null default '{}'::jsonb,
  storage_removed integer not null default 0,
  last_error      text check (last_error is null or last_error ~ '^[A-Za-z0-9_:.-]{1,120}$'),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  completed_at    timestamptz
);
create unique index if not exists account_deletion_requests_open_uq
  on public.account_deletion_requests (teacher_id) where status <> 'completed';

comment on table public.account_deletion_requests is
  'Exclusões de conta pedidas pelo próprio professor. Só service_role. Guarda ids internos, '
  'contagens e códigos de erro (nunca nome, e-mail, chaves ou payloads).';

alter table public.account_deletion_requests enable row level security;
revoke all on public.account_deletion_requests from public, anon, authenticated;
grant all on public.account_deletion_requests to service_role;

insert into public.bloom_write_gate_exemptions (table_name, reason) values
  ('account_deletion_requests', 'auditoria da exclusão de conta (somente service_role)')
on conflict (table_name) do nothing;

do $$
begin
  if to_regprocedure('public.bloom_student_isolate(regclass)') is not null then
    perform public.bloom_student_isolate('public.account_deletion_requests'::regclass);
  end if;
end $$;

-- 2. Histórico de cobrança retido: FK RESTRICT → gatilho com a mesma proteção ------------
do $$
declare v_name text;
begin
  for v_name in
    select c.conname from pg_constraint c
     where c.conrelid = 'public.billing_subscriptions'::regclass and c.contype = 'f'
       and c.confrelid = 'public.profiles'::regclass
  loop
    execute format('alter table public.billing_subscriptions drop constraint %I', v_name);
  end loop;
end $$;

create or replace function public.account_deletion_profile_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.billing_subscriptions b where b.teacher_id = old.id)
     and coalesce(current_setting('bloom.account_deletion', true), '') <> old.id::text then
    raise exception 'BILLING_HISTORY_RETAINED: perfil com histórico de cobrança só sai pela exclusão de conta'
      using errcode = '23503';
  end if;
  return old;
end $$;
revoke all on function public.account_deletion_profile_guard() from public, anon, authenticated;

drop trigger if exists account_deletion_profile_guard on public.profiles;
create trigger account_deletion_profile_guard
  before delete on public.profiles
  for each row execute function public.account_deletion_profile_guard();

-- 3. Início / retomada ----------------------------------------------------------------------
create or replace function public.account_deletion_begin(p_teacher uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req public.account_deletion_requests;
  v_meta jsonb;
begin
  if p_teacher is null then raise exception 'ACCOUNT_DELETION_AUTH_REQUIRED' using errcode = '42501'; end if;
  select to_jsonb(u) -> 'raw_app_meta_data' into v_meta from auth.users u where u.id = p_teacher;
  if not found then raise exception 'ACCOUNT_DELETION_AUTH_REQUIRED' using errcode = '42501'; end if;
  if coalesce(v_meta ->> 'bloom_account', '') = 'student' then
    raise exception 'ACCOUNT_DELETION_NOT_TEACHER' using errcode = '42501';
  end if;
  if public.has_role(p_teacher, 'super_admin') then
    raise exception 'ACCOUNT_DELETION_ADMIN' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext('bloom.account_deletion:' || p_teacher::text));
  select * into v_req from public.account_deletion_requests
   where teacher_id = p_teacher and status <> 'completed' for update;
  if found then
    if v_req.lease_until is not null and v_req.lease_until > now() then
      return jsonb_build_object('busy', true);
    end if;
    -- retomada: o cancelamento é reconferido do início (idempotente na AbacatePay)
    update public.account_deletion_requests
       set status = 'started', attempts = attempts + 1, lease_until = now() + interval '3 minutes',
           last_error = null, updated_at = now()
     where id = v_req.id;
    return jsonb_build_object('busy', false, 'request_id', v_req.id, 'attempt', v_req.attempts + 1);
  end if;
  insert into public.account_deletion_requests (teacher_id, lease_until)
  values (p_teacher, now() + interval '3 minutes') returning * into v_req;
  return jsonb_build_object('busy', false, 'request_id', v_req.id, 'attempt', 1);
end $$;

-- 4. Avanço de etapa / falha (nunca 'completed': só a execução atômica conclui) ------------
create or replace function public.account_deletion_mark(
  p_request uuid, p_status text, p_summary jsonb default null, p_error text default null,
  p_storage_removed integer default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_status text;
begin
  if p_status not in ('billing_cleared', 'storage_cleared', 'failed') then
    raise exception 'ACCOUNT_DELETION_INVALID_STATUS' using errcode = '22023';
  end if;
  select status into v_status from public.account_deletion_requests where id = p_request for update;
  if not found or v_status = 'completed' then return false; end if;
  if (p_status = 'billing_cleared' and v_status <> 'started')
     or (p_status = 'storage_cleared' and v_status not in ('billing_cleared', 'storage_cleared')) then
    raise exception 'ACCOUNT_DELETION_OUT_OF_ORDER' using errcode = '22023';
  end if;
  update public.account_deletion_requests
     set status = p_status,
         billing_summary = case when p_summary is null then billing_summary else p_summary end,
         storage_removed = coalesce(p_storage_removed, storage_removed),
         last_error = case when p_status = 'failed' then left(coalesce(p_error, 'ACCOUNT_DELETION_FAILED'), 120) else null end,
         lease_until = case when p_status = 'failed' then null else now() + interval '3 minutes' end,
         updated_at = now()
   where id = p_request;
  return true;
end $$;

-- 5. Arquivos do professor (e dos acessos de aluno criados por ele) ------------------------
create or replace function public.account_deletion_storage_objects(p_request uuid)
returns table (bucket_id text, name text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher uuid;
  v_ids text[];
begin
  select r.teacher_id into v_teacher from public.account_deletion_requests r
   where r.id = p_request and r.status in ('billing_cleared', 'storage_cleared');
  if v_teacher is null then raise exception 'ACCOUNT_DELETION_OUT_OF_ORDER' using errcode = '22023'; end if;
  v_ids := array[v_teacher::text];
  if to_regclass('public.student_portal_accounts') is not null then
    execute 'select coalesce(array_agg(user_id::text), ''{}'') from public.student_portal_accounts
              where teacher_id = $1 and user_id is not null'
      into v_ids using v_teacher;
    v_ids := v_ids || v_teacher::text;
  end if;
  if to_regclass('storage.objects') is null then return; end if;
  return query execute
    'select o.bucket_id::text, o.name::text from storage.objects o
      where (to_jsonb(o) ->> ''owner_id'') = any($1)
         or (to_jsonb(o) ->> ''owner'') = any($1)
         or split_part(o.name, ''/'', 1) = $2'
    using v_ids, v_teacher::text;
end $$;

-- 6. Execução atômica ------------------------------------------------------------------------
create or replace function public.account_deletion_execute(p_request uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req public.account_deletion_requests;
  v_resolved text[];
  v_students integer := 0;
  v_deleted integer := 0;
  v_swept jsonb := '{}'::jsonb;
  v_rows integer;
  r record;
begin
  select * into v_req from public.account_deletion_requests where id = p_request for update;
  if not found or v_req.status <> 'storage_cleared' then
    raise exception 'ACCOUNT_DELETION_OUT_OF_ORDER' using errcode = '22023';
  end if;

  -- defesa em profundidade: toda assinatura que ainda pode cobrar teve o cancelamento confirmado
  select coalesce(array_agg(x), '{}') into v_resolved
    from jsonb_array_elements_text(coalesce(v_req.billing_summary -> 'resolved', '[]'::jsonb)) x;
  if exists (
    select 1 from public.billing_subscriptions b
     where b.teacher_id = v_req.teacher_id
       and b.provider_subscription_id is not null
       and b.status <> 'cancelled'
       and not (b.id::text = any(v_resolved))
       and (b.dev_mode = false or coalesce((v_req.billing_summary ->> 'dev_mode')::boolean, false))
  ) then
    raise exception 'ACCOUNT_DELETION_BILLING_UNRESOLVED' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.billing_subscriptions b
     where b.teacher_id = v_req.teacher_id and b.status = 'pending'
       and b.created_at > now() - interval '24 hours'
  ) then
    raise exception 'ACCOUNT_DELETION_CHECKOUT_PENDING' using errcode = '42501';
  end if;

  -- libera as proteções que existem para o uso normal, só nesta transação e só para este professor
  perform set_config('bloom.account_deletion', v_req.teacher_id::text, true);

  -- avaliação publicada não pode ser excluída: arquivar (status apenas) é a transição permitida
  if to_regclass('public.placement_templates') is not null then
    execute 'update public.placement_templates set status = ''archived'' where teacher_id = $1 and status = ''published'''
      using v_req.teacher_id;
  end if;
  -- versões dos posts do professor (FK RESTRICT para o post) saem antes dos posts
  if to_regclass('public.community_post_versions') is not null and to_regclass('public.community_posts') is not null then
    begin
      execute 'delete from public.community_post_versions v using public.community_posts p
                where v.post_id = p.id and p.author_id = $1' using v_req.teacher_id;
    exception when undefined_column then null;
    end;
  end if;

  -- acessos de aluno criados por este professor (contas de aluno; nunca outra conta de professor)
  if to_regclass('public.student_portal_accounts') is not null then
    execute 'with s as (
               delete from auth.users u using public.student_portal_accounts a
                where a.teacher_id = $1 and a.user_id = u.id
                  and coalesce(u.raw_app_meta_data ->> ''bloom_account'', '''') = ''student''
                returning u.id)
             select count(*) from s' into v_students using v_req.teacher_id;
  end if;

  -- a conta: cascata em todos os dados ligados por FK a auth.users/profiles
  delete from auth.users where id = v_req.teacher_id;
  get diagnostics v_deleted = row_count;

  -- dados sem FK que a cascata não alcança (colunas de dono), exceto a retenção legal
  for r in
    select c.table_name, c.column_name
      from information_schema.columns c
      join pg_class t on t.relname = c.table_name
      join pg_namespace n on n.oid = t.relnamespace and n.nspname = c.table_schema
     where c.table_schema = 'public'
       and t.relkind in ('r', 'p')
       and c.column_name in ('teacher_id', 'user_id', 'author_id', 'owner_id')
       and c.data_type = 'uuid'
       and c.table_name not like 'billing\_%'
       and c.table_name not in ('account_deletion_requests', 'bloom_write_gate_exemptions')
       and not exists (
         select 1 from pg_constraint k
          join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any(k.conkey)
         where k.conrelid = t.oid and k.contype = 'f' and a.attname = c.column_name)
     order by c.table_name, c.column_name
  loop
    begin
      execute format('delete from public.%I where %I = $1', r.table_name, r.column_name) using v_req.teacher_id;
      get diagnostics v_rows = row_count;
    exception when others then
      raise exception 'ACCOUNT_DELETION_SWEEP_FAILED:%', r.table_name using errcode = sqlstate;
    end;
    if v_rows > 0 then
      v_swept := v_swept || jsonb_build_object(r.table_name || '.' || r.column_name, v_rows);
    end if;
  end loop;

  update public.account_deletion_requests
     set status = 'completed', completed_at = now(), lease_until = null, last_error = null, updated_at = now(),
         billing_summary = billing_summary || jsonb_build_object(
           'student_accounts_deleted', v_students, 'auth_user_deleted', v_deleted = 1, 'swept', v_swept)
   where id = p_request;
  return jsonb_build_object('completed', true, 'student_accounts_deleted', v_students, 'auth_user_deleted', v_deleted = 1);
end $$;

-- 7. Permissões: somente o servidor (service_role) -------------------------------------------
revoke all on function public.account_deletion_begin(uuid) from public, anon, authenticated;
revoke all on function public.account_deletion_mark(uuid, text, jsonb, text, integer) from public, anon, authenticated;
revoke all on function public.account_deletion_storage_objects(uuid) from public, anon, authenticated;
revoke all on function public.account_deletion_execute(uuid) from public, anon, authenticated;
grant execute on function public.account_deletion_begin(uuid) to service_role;
grant execute on function public.account_deletion_mark(uuid, text, jsonb, text, integer) to service_role;
grant execute on function public.account_deletion_storage_objects(uuid) to service_role;
grant execute on function public.account_deletion_execute(uuid) to service_role;

commit;
