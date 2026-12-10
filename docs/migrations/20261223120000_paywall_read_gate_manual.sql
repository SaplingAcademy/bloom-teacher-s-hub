-- =============================================================================================
-- Paywall completo — bloqueio de LEITURA sem assinatura                        20261223120000
-- =============================================================================================
-- APLICAÇÃO MANUAL (SQL Editor do Supabase), depois de 20261221120000_paywall_hardening_manual.sql.
-- Idempotente; tudo em uma transação. NÃO apaga nem altera dados de professores, NÃO muda
-- cobrança, checkout, webhook, planos, trial, aceite jurídico nem o portão de gravação.
--
-- O QUE FAZ
--   Professor (papel authenticated) cujo billing_access_gate NÃO é 'ok'/'trial' deixa de LER os
--   dados da plataforma, decidido pelo banco a cada comando (sessão antiga não ajuda: o JWT não
--   carrega plano). Reativar a assinatura devolve o acesso na hora; nada é apagado.
--   1. billing_settings.enforce_read_block (padrão TRUE): interruptor de reversão imediata.
--   2. public.bloom_read_allowed(): regra única (fail closed). service_role, chamadas internas
--      (pg_cron, SQL Editor), anon (links públicos) e bloom_student (portal do aluno, que já tem
--      isolamento próprio) seguem as próprias políticas; authenticated precisa do portão
--      'ok'/'trial' (super_admin, Pro manual, Pro pago, carência, contas antigas e isentas = 'ok').
--   3. Política RESTRICTIVE "bloom_read_gate" FOR SELECT TO authenticated em toda tabela de public
--      PROTEGIDA pelo portão de gravação (mesma classificação: alunos, aulas, agenda, turmas,
--      planos, financeiro, CRM, workspace, biblioteca, jogos, comunidade, relatórios, contratos,
--      etc.), combinada com AND às políticas existentes — nenhuma política existente muda. Tabelas
--      ISENTAS do portão de gravação (perfil, configurações, onboarding, cobrança, papéis, aceite
--      jurídico, avisos) continuam legíveis. Exceções explícitas em public.bloom_read_gate_rules
--      ('open' = legível mesmo protegida; 'gated' = bloqueada mesmo isenta), sempre com motivo.
--      Tabela nova protegida com bloom_write_gate_protect() recebe o bloqueio de leitura junto.
--   4. Storage: política RESTRICTIVE de SELECT (download, listagem e URL assinada) nos buckets
--      privados do portão (resources, contracts, workspace-media). avatars fica de fora.
--   5. RPCs SECURITY DEFINER de recursos do professor (ignoram RLS): a função original vai para o
--      schema interno bloom_gated (fora da API) e em public fica um invólucro com a MESMA
--      assinatura e os mesmos grants que checa o portão antes de chamar a original.
--
-- O QUE CONTINUA DISPONÍVEL SEM ASSINATURA
--   Página de assinatura e checkout (servidor), login/logout/recuperação (Supabase Auth), aceite
--   jurídico, perfil/conta (alterar senha), exportação dos próprios dados (endpoint do servidor:
--   src/lib/account/data-export.server.ts, service role com lista fixa e filtro pelo dono),
--   exclusão da conta (servidor) e solicitações de suporte/privacidade.
--
-- Verificação: 20261223120000_paywall_read_gate_verify.sql (todas ok = true; listas vazias)
-- Reversão imediata: update public.billing_settings set enforce_read_block = false;
-- Reversão completa: 20261223120000_paywall_read_gate_rollback.sql
-- =============================================================================================

begin;
set local client_min_messages = warning;

-- 0. Pré-verificações ---------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.billing_access_gate(uuid, timestamp with time zone)') is null
     or to_regprocedure('public.bloom_write_gate_protect(regclass)') is null
     or to_regprocedure('public.bloom_write_gate_bucket(text)') is null
     or to_regclass('public.bloom_write_gate_exemptions') is null then
    raise exception 'PRECHECK: aplique antes 20261207120000_subscription_write_gate_manual.sql e a cadeia do paywall';
  end if;
  if position('auth.users' in pg_get_functiondef('public.billing_account_requires_subscription(uuid)'::regprocedure)) = 0 then
    raise exception 'PRECHECK: aplique antes 20261221120000_paywall_hardening_manual.sql';
  end if;
  if (select count(*) from public.billing_settings) <> 1 then
    raise exception 'PRECHECK: billing_settings deve ter exatamente uma linha';
  end if;
end $$;

-- 1. Interruptor ---------------------------------------------------------------------------
alter table public.billing_settings
  add column if not exists enforce_read_block boolean not null default true;

comment on column public.billing_settings.enforce_read_block is
  'Bloqueio de LEITURA para professores com billing_access_gate = subscription_required (20261223120000). FALSE = leituras como antes.';

-- 2. Exceções explícitas da classificação de leitura ---------------------------------------
create table if not exists public.bloom_read_gate_rules (
  table_name text primary key,
  mode       text not null check (mode in ('open', 'gated')),
  reason     text not null check (length(btrim(reason)) > 0),
  created_at timestamptz not null default now()
);
alter table public.bloom_read_gate_rules enable row level security;
revoke all on public.bloom_read_gate_rules from public, anon, authenticated;
grant select on public.bloom_read_gate_rules to service_role;

insert into public.bloom_write_gate_exemptions (table_name, reason)
values ('bloom_read_gate_rules', 'classificação interna do bloqueio de leitura; sem acesso de clientes')
on conflict (table_name) do nothing;

insert into public.bloom_read_gate_rules (table_name, mode, reason) values
  ('teacher_payment_preferences',  'open',  'cobrança: preferência de pagamento lida na página de assinatura'),
  ('student_activity_submissions', 'gated', 'Bloom Student: respostas dos alunos lidas pelo professor'),
  ('student_game_attempts',        'gated', 'Bloom Student: tentativas dos alunos lidas pelo professor'),
  ('student_library_views',        'gated', 'Bloom Student: visualizações lidas pelo professor'),
  ('student_library_saves',        'gated', 'Bloom Student: itens salvos pelos alunos'),
  ('attendance_records',           'gated', 'dados acadêmicos: presença'),
  ('lesson_plan_documents',        'gated', 'dados acadêmicos: planos de aula')
on conflict (table_name) do nothing;

-- 3. Regra central -------------------------------------------------------------------------
-- Mesma leitura de papel de app_write_allowed(): JWT verificado (request.jwt.claims) e papel da
-- sessão (SET ROLE da API; não muda dentro de SECURITY DEFINER). Qualquer erro nega (fail closed).
create or replace function public.bloom_read_allowed()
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

  -- Só o papel authenticated (professor) passa pelo portão de leitura. service_role, chamadas
  -- internas sem papel de API, anon (links públicos) e bloom_student seguem as próprias políticas.
  if v_session_role is distinct from 'authenticated'
     and not (coalesce(v_session_role, 'none') not in ('anon', 'service_role', 'bloom_student')
              and v_role = 'authenticated') then
    return true;
  end if;
  if not coalesce((select s.enforce_read_block from public.billing_settings s limit 1), true) then
    return true;
  end if;
  v_uid := auth.uid();
  if v_uid is null then
    return false;
  end if;
  return exists (select 1 from public.billing_access_gate(v_uid) g where g.gate in ('ok', 'trial'));
exception when others then
  return false;
end;
$$;

-- usada pelas políticas (avaliadas com o papel de quem consulta); devolve só o próprio booleano
revoke all on function public.bloom_read_allowed() from public, anon;
grant execute on function public.bloom_read_allowed() to authenticated, service_role;

create or replace function public.bloom_read_gate_assert()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.bloom_read_allowed() then
    raise exception using
      errcode = '42501',
      message = 'ACCESS_SUBSCRIPTION_REQUIRED',
      hint = 'Assinatura ou teste grátis confirmado necessário para acessar os dados da plataforma.';
  end if;
end;
$$;

revoke all on function public.bloom_read_gate_assert() from public, anon, authenticated;
grant execute on function public.bloom_read_gate_assert() to service_role;

-- 4. Classificação por tabela -------------------------------------------------------------
-- Bloqueada = regra 'gated', ou protegida pelo portão de gravação (não isenta) sem regra 'open'.
create or replace function public.bloom_read_gate_expected(p_table_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select r.mode = 'gated' from public.bloom_read_gate_rules r where r.table_name = p_table_name),
    not exists (select 1 from public.bloom_write_gate_exemptions e where e.table_name = p_table_name))
$$;

revoke all on function public.bloom_read_gate_expected(text) from public, anon, authenticated;
grant execute on function public.bloom_read_gate_expected(text) to service_role;

-- Aplica (ou retira) a política conforme a classificação. Só tabelas de public fora de extensões.
create or replace function public.bloom_read_gate_sync_table(p_table regclass)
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
    raise exception 'bloom_read_gate_sync_table: % não é tabela de public', p_table;
  end if;
  if exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = p_table and d.deptype = 'e') then
    return;
  end if;
  execute format('drop policy if exists bloom_read_gate on %s', p_table);
  if public.bloom_read_gate_expected(v_name) then
    execute format('create policy bloom_read_gate on %s as restrictive for select to authenticated '
                   'using ((select public.bloom_read_allowed()))', p_table);
  end if;
end;
$$;

revoke all on function public.bloom_read_gate_sync_table(regclass) from public, anon, authenticated;

-- Situação de cada tabela: bloqueada | aberta | SEM_BLOQUEIO | BLOQUEIO_INDEVIDO | RLS_DESLIGADA
create or replace function public.bloom_read_gate_status()
returns table (table_name text, status text)
language sql
stable
security definer
set search_path = ''
as $$
  with t as (
    select c.oid, c.relname, c.relrowsecurity,
           public.bloom_read_gate_expected(c.relname) as esperado,
           exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = 'bloom_read_gate'
                    and not p.polpermissive and p.polcmd = 'r') as politica
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
       and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
  )
  select relname::text,
         case when esperado and not relrowsecurity then 'RLS_DESLIGADA'
              when esperado and politica then 'bloqueada'
              when esperado then 'SEM_BLOQUEIO'
              when politica then 'BLOQUEIO_INDEVIDO'
              else 'aberta' end
    from t
   order by 1
$$;

create or replace function public.bloom_read_gate_unclassified()
returns table (table_name text, status text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.table_name, s.status from public.bloom_read_gate_status() s where s.status not in ('bloqueada', 'aberta')
$$;

revoke all on function public.bloom_read_gate_status() from public, anon, authenticated;
revoke all on function public.bloom_read_gate_unclassified() from public, anon, authenticated;
grant execute on function public.bloom_read_gate_status() to service_role;
grant execute on function public.bloom_read_gate_unclassified() to service_role;

-- 5. Tabela nova protegida pelo portão de gravação recebe o bloqueio de leitura junto ------
-- Mesmo corpo de 20261207120000, mais a sincronização da leitura no final.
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
  -- 20261223120000: bloqueio de leitura conforme a classificação
  perform public.bloom_read_gate_sync_table(p_table);
end;
$$;

revoke all on function public.bloom_write_gate_protect(regclass) from public, anon, authenticated;

-- Instalação: todas as tabelas de public (exceto extensões).
do $$
declare
  r record;
begin
  for r in
    select c.oid::regclass as tbl
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
       and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
  loop
    perform public.bloom_read_gate_sync_table(r.tbl);
  end loop;
  if exists (select 1 from public.bloom_read_gate_unclassified() u where u.status <> 'RLS_DESLIGADA') then
    raise exception 'Bloqueio de leitura incompleto após a instalação: %',
      (select string_agg(u.table_name || '=' || u.status, ', ') from public.bloom_read_gate_unclassified() u);
  end if;
end $$;

-- A própria tabela de regras: isolada do Bloom Student, como toda tabela nova.
do $$
begin
  if to_regprocedure('public.bloom_student_isolate(regclass)') is not null then
    perform public.bloom_student_isolate('public.bloom_read_gate_rules');
  end if;
end $$;

-- 6. Storage: download, listagem e URL assinada dos buckets privados -----------------------
drop policy if exists bloom_read_gate_storage_select on storage.objects;
create policy bloom_read_gate_storage_select on storage.objects
  as restrictive for select to authenticated
  using (not public.bloom_write_gate_bucket(bucket_id) or (select public.bloom_read_allowed()));

-- 7. RPCs SECURITY DEFINER de recursos do professor ---------------------------------------
-- A original vai para bloom_gated (schema fora da API, sem USAGE para clientes); em public fica
-- um invólucro com a mesma assinatura, os mesmos grants e a checagem do portão antes da chamada.
create schema if not exists bloom_gated;
revoke all on schema bloom_gated from public, anon, authenticated;

create table if not exists bloom_gated.wrapped_functions (
  function_name       text not null,
  identity_args       text not null,
  grant_anon          boolean not null,
  grant_authenticated boolean not null,
  grant_service_role  boolean not null,
  wrapped_at          timestamptz not null default now(),
  primary key (function_name, identity_args)
);
revoke all on bloom_gated.wrapped_functions from public, anon, authenticated;

-- RPCs de recursos pagos (comunidade, contatos, workspace, agenda, CRM, contratos, portal do
-- aluno do lado do professor, Placement). Só as que existem, são SECURITY DEFINER e o cliente executa.
create or replace function bloom_gated.target_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'activate_student_contract', 'cancel_contact_request', 'convert_lead_to_student', 'create_project_task',
    'edit_community_post', 'get_community_leaderboard', 'get_public_teacher_profiles', 'list_my_contacts',
    'placement_finish_guided_application', 'placement_import_bank_items', 'placement_record_guided_response',
    'placement_start_guided_application', 'remove_contact', 'reschedule_calendar_occurrence',
    'respond_contact_request', 'restore_community_post_version', 'search_teachers', 'send_contact_request',
    'set_project_item_assignees', 'soft_delete_community_post', 'student_portal_grade_submission',
    'student_portal_issue_code', 'student_portal_set_access', 'student_portal_teacher_progress', 'water_idea'
  ]::text[]
$$;

-- Funções SECURITY DEFINER expostas revisadas e mantidas abertas (conta, cobrança, aceite,
-- onboarding, links públicos, administração e auxiliares de políticas).
create or replace function bloom_gated.reviewed_open_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'accept_legal_documents', 'acknowledge_plan_upgrade', 'app_write_allowed', 'assert_library_resource_access',
    'bloom_event_belongs_to_teacher', 'bloom_onboarding_initial_setup', 'bloom_read_allowed',
    'bloom_student_in_event', 'can_access_academy', 'has_role', 'interactive_game_check', 'interactive_game_public',
    'interactive_game_start', 'list_admin_teachers', 'list_teacher_diagnostics', 'my_access_gate',
    'my_billing_access', 'my_legal_status', 'placement_access_allowed', 'placement_template_readable',
    'placement_template_writable', 'set_library_resource_access', 'set_library_resource_availability',
    'set_teacher_plan', 'student_portal_available'
  ]::text[]
$$;

revoke all on function bloom_gated.target_names() from public, anon, authenticated;
revoke all on function bloom_gated.reviewed_open_names() from public, anon, authenticated;

create or replace function bloom_gated.wrap(p_fn regprocedure)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v record;
  v_call text;
  v_body text;
  v_anon boolean;
  v_auth boolean;
  v_service boolean;
  v_set boolean;
begin
  select p.oid, p.proname, p.pronargs, p.provariadic, p.proretset, p.prorettype, p.provolatile,
         pg_get_function_arguments(p.oid) as args,
         pg_get_function_identity_arguments(p.oid) as ident,
         pg_get_function_result(p.oid) as result
    into v
    from pg_proc p where p.oid = p_fn;

  v_anon := has_function_privilege('anon', v.oid, 'execute');
  v_auth := has_function_privilege('authenticated', v.oid, 'execute');
  v_service := has_function_privilege('service_role', v.oid, 'execute');

  select string_agg(case when i = v.pronargs and v.provariadic <> 0 then 'variadic $' || i else '$' || i end, ', ' order by i)
    into v_call from generate_series(1, v.pronargs) i;
  v_call := format('bloom_gated.%I(%s)', v.proname, coalesce(v_call, ''));
  v_set := v.proretset or v.prorettype = 'record'::regtype
           or exists (select 1 from pg_type t where t.oid = v.prorettype and t.typtype = 'c');
  v_body := 'select public.bloom_read_gate_assert();' || chr(10)
         || case when v_set then 'select * from ' || v_call else 'select ' || v_call end || ';';

  execute format('alter function public.%I(%s) set schema bloom_gated', v.proname, v.ident);
  execute format('revoke all on function bloom_gated.%I(%s) from public, anon, authenticated', v.proname, v.ident);
  execute format('create function public.%I(%s) returns %s language sql %s security definer set search_path = %L as %L',
                 v.proname, v.args, v.result, case when v.provolatile = 'v' then 'volatile' else 'stable' end, '', v_body);
  execute format('revoke all on function public.%I(%s) from public, anon, authenticated, service_role', v.proname, v.ident);
  if v_anon then execute format('grant execute on function public.%I(%s) to anon', v.proname, v.ident); end if;
  if v_auth then execute format('grant execute on function public.%I(%s) to authenticated', v.proname, v.ident); end if;
  if v_service then execute format('grant execute on function public.%I(%s) to service_role', v.proname, v.ident); end if;
  execute format('comment on function public.%I(%s) is %L', v.proname, v.ident,
                 'bloom_read_gate_wrapper: checa o portão de leitura (20261223120000) e chama bloom_gated.' || v.proname);
  insert into bloom_gated.wrapped_functions (function_name, identity_args, grant_anon, grant_authenticated, grant_service_role)
  values (v.proname, v.ident, v_anon, v_auth, v_service)
  on conflict (function_name, identity_args) do nothing;
  return v.proname || '(' || v.ident || ')';
end;
$$;

revoke all on function bloom_gated.wrap(regprocedure) from public, anon, authenticated;

-- Candidatas que NÃO podem ser envolvidas com segurança (usadas por políticas, views ou outras
-- funções): ficam como estão e aparecem na verificação para revisão manual.
create or replace function bloom_gated.blocked_candidates()
returns table (signature text, reason text)
language sql
stable
set search_path = ''
as $$
  select p.oid::regprocedure::text,
         case when exists (select 1 from pg_depend d where d.refclassid = 'pg_proc'::regclass and d.refobjid = p.oid and d.deptype = 'n')
              then 'DEPENDENCIAS' else 'OUTRO' end
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = any (bloom_gated.target_names())
     and p.prosecdef and p.prokind = 'f'
     and coalesce(obj_description(p.oid, 'pg_proc'), '') not like 'bloom_read_gate_wrapper:%'
     and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))
     and exists (select 1 from pg_depend d where d.refclassid = 'pg_proc'::regclass and d.refobjid = p.oid and d.deptype = 'n')
$$;

revoke all on function bloom_gated.blocked_candidates() from public, anon, authenticated;

do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as fn
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = any (bloom_gated.target_names())
       and p.prosecdef and p.prokind = 'f'
       and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
       and coalesce(obj_description(p.oid, 'pg_proc'), '') not like 'bloom_read_gate_wrapper:%'
       and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))
       and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
       and not exists (select 1 from pg_depend d where d.refclassid = 'pg_proc'::regclass and d.refobjid = p.oid and d.deptype = 'n')
       and (to_regprocedure('public.bloom_student_rpcs()') is null
            or p.oid not in (select f::oid from public.bloom_student_rpcs() f))
  loop
    perform bloom_gated.wrap(r.fn);
  end loop;
end $$;

-- Funções SECURITY DEFINER de public expostas ao professor que não estão envolvidas nem na lista
-- revisada (deve ser vazia; função nova = revisar e incluir em uma das duas listas).
create or replace function public.bloom_read_gate_rpc_review()
returns table (signature text, status text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.oid::regprocedure::text,
         case when p.proname = any (bloom_gated.target_names()) then 'NAO_ENVOLVIDA' else 'NAO_REVISADA' end
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef and p.prokind in ('f', 'p')
     and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
     and has_function_privilege('authenticated', p.oid, 'execute')
     and coalesce(obj_description(p.oid, 'pg_proc'), '') not like 'bloom_read_gate_wrapper:%'
     and not (p.proname = any (bloom_gated.reviewed_open_names()))
     and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
   order by 1
$$;

revoke all on function public.bloom_read_gate_rpc_review() from public, anon, authenticated;
grant execute on function public.bloom_read_gate_rpc_review() to service_role;
grant usage on schema bloom_gated to service_role;
grant execute on function bloom_gated.target_names() to service_role;
grant execute on function bloom_gated.reviewed_open_names() to service_role;

-- Nenhuma SECURITY DEFINER nova executável pelo papel do aluno.
do $$
begin
  if to_regprocedure('public.bloom_student_lock_functions()') is not null then
    perform public.bloom_student_lock_functions();
  end if;
end $$;

commit;
