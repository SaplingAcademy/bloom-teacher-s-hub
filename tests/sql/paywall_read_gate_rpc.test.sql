-- ============================================================================
-- BLOQUEIO DE LEITURA — complemento 20261224120000 (revisão das RPCs da auditoria de produção)
-- Rode com tests/sql/paywall_read_gate.run.sh (depois de paywall_read_gate.test.sql, que cria as
-- contas 'lv' = paga vencida e 'pa' = paga ativa). NUNCA executar no Supabase de produção.
-- ============================================================================
\set QUIET on
set client_min_messages = warning;
\pset tuples_only on
\pset format unaligned

create function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
create function pg_temp.u(p text) returns uuid language sql as $$ select md5('bloom-read-' || p)::uuid $$;
create function pg_temp.r(p text, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(p), 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', pg_temp.u(p)::text, true);
  perform set_config('role', 'authenticated', true);
  execute p_sql into v;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return coalesce(v, '<null>');
exception when others then
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return sqlstate || ':' || sqlerrm;
end $$;
create function pg_temp.wrapped(p_name text) returns boolean language sql as $$
  select exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'public' and p.proname = p_name
                    and obj_description(p.oid, 'pg_proc') like 'bloom_read_gate_wrapper:%') $$;

\echo '--- 20261224120000: RPCs de membros e convites de projetos'
select pg_temp.expect(pg_temp.wrapped('list_project_members') and pg_temp.wrapped('list_my_project_invites')
  and pg_temp.wrapped('invite_project_member') and pg_temp.wrapped('respond_project_invite')
  and pg_temp.wrapped('remove_project_member') and pg_temp.wrapped('leave_project'),
  'As 6 RPCs de membros/convites de projetos estão protegidas pelo portão');
select pg_temp.expect(pg_temp.r('lv', format('select count(*) from public.list_project_members(%L)', gen_random_uuid())) like '42501:%ACCESS_SUBSCRIPTION_REQUIRED%'
  and pg_temp.r('lv', 'select count(*) from public.list_my_project_invites()') like '42501:%'
  and pg_temp.r('lv', format('select status from public.invite_project_member(%L, %L)', gen_random_uuid(), 'a@b.c')) like '42501:%'
  and pg_temp.r('lv', format('select public.respond_project_invite(%L, true)', gen_random_uuid())) like '42501:%'
  and pg_temp.r('lv', format('select public.remove_project_member(%L)', gen_random_uuid())) like '42501:%'
  and pg_temp.r('lv', format('select public.leave_project(%L)', gen_random_uuid())) like '42501:%',
  'Sem assinatura: membros, convites, convidar, responder, remover e sair recusados (42501)');
select pg_temp.expect(pg_temp.r('pa', format('select count(*) from public.list_project_members(%L)', gen_random_uuid())) = '1'
  and pg_temp.r('pa', 'select count(*) from public.list_my_project_invites()') = '1'
  and pg_temp.r('pa', format('select status from public.invite_project_member(%L, %L)', gen_random_uuid(), 'a@b.c')) = 'invited'
  and pg_temp.r('pa', format('select public.respond_project_invite(%L, false)', gen_random_uuid())) = 'declined'
  and pg_temp.r('pa', format('select public.leave_project(%L)', gen_random_uuid())) = '<null>',
  'Com assinatura: mesmos resultados de antes (assinatura e argumentos preservados)');
select pg_temp.expect(not has_function_privilege('anon', 'public.list_project_members(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.list_project_members(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.leave_project(uuid)', 'execute'),
  'Invólucros mantêm exatamente os grants das originais');

\echo '--- 20261224120000: revisadas e mantidas abertas'
select pg_temp.expect(not pg_temp.wrapped('is_my_contact') and not pg_temp.wrapped('workspace_project_accessible')
  and not pg_temp.wrapped('get_my_teacher_diagnostic') and not pg_temp.wrapped('activate_due_scheduled_contracts'),
  'Auxiliares de política, diagnóstico e ativação de contratos não são envolvidos');
select pg_temp.expect(pg_temp.r('lv', 'select count(*) from public.get_my_teacher_diagnostic()') = '1'
  and pg_temp.r('lv', 'select public.activate_due_scheduled_contracts()') = '0'
  and pg_temp.r('lv', format('select public.is_my_contact(%L)::text', pg_temp.u('lv'))) = 'true',
  'Abertas continuam respondendo para contas sem assinatura (sem dados Premium)');
select pg_temp.expect(pg_temp.r('lv', 'select count(*) from public.zz_ws_projects') = '0'
  and pg_temp.r('pa', 'select count(*) from public.zz_ws_projects') = '1',
  'Tabela que usa o auxiliar de política continua bloqueada para quem não assina');

\echo '--- 20261224120000: inventário'
-- fora as funções simuladas da cadeia de teste (bloom_student_portal.setup.sql / paywall_read_gate.seed.sql)
create temp view pg_temp.review as
  select * from public.bloom_read_gate_rpc_review()
   where signature !~ '^public\.(\w+_demo|test_definer_add_student|send_contact_request)\(';
select pg_temp.expect(not exists (select 1 from pg_temp.review),
  'bloom_read_gate_rpc_review() vazia' || coalesce(' — ' || (select string_agg(signature, ', ') from pg_temp.review), ''));
select pg_temp.expect((select count(*) from bloom_gated.wrapped_functions) = 15,
  'Invólucros: 9 de 20261223120000 + 6 deste complemento (reaplicação não duplica)');
