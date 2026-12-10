-- ============================================================================
-- BLOQUEIO DE LEITURA SEM ASSINATURA — 20261223120000 (contas simuladas)
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Rode com tests/sql/paywall_read_gate.run.sh. Cada linha deve começar com OK.
-- ============================================================================
\set QUIET on
set client_min_messages = warning;
\pset tuples_only on
\pset format unaligned

create function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
create function pg_temp.u(p text) returns uuid language sql as $$ select md5('bloom-read-' || p)::uuid $$;
-- valor escalar como o papel indicado (JWT simulado, como PostgREST/Storage); 'SQLSTATE:mensagem' em erro
create function pg_temp.q(p_role text, p_uid uuid, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims',
    case when p_uid is null then json_build_object('role', p_role)::text
         else json_build_object('sub', p_uid, 'role', p_role)::text end, true);
  perform set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
  if p_role is not null then perform set_config('role', p_role, true); end if;
  execute p_sql into v;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return coalesce(v, '<null>');
exception when others then
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return sqlstate || ':' || sqlerrm;
end $$;
create function pg_temp.r(p text, p_sql text) returns text language sql as $$ select pg_temp.q('authenticated', pg_temp.u(p), p_sql) $$;
create function pg_temp.gate(p text) returns text language sql as $$ select gate from public.billing_access_gate(pg_temp.u(p)) $$;
create function pg_temp.ev(p_id text, p_type text, p_checkout text, p_subs text, p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('event_id', p_id, 'event_type', p_type, 'dev_mode', false, 'occurred_at', now(),
    'checkout_id', p_checkout, 'subscription_id', p_subs, 'payload', '{}'::jsonb) || p_extra $$;
create function pg_temp.trial(p text) returns void language plpgsql as $$
begin
  perform public.billing_register_checkout(pg_temp.u(p), 'bill_r' || p, null, 'CARD', 8900, false, true);
  perform public.billing_apply_event(pg_temp.ev('rev_' || p || '_trial', 'subscription.trial_started', 'bill_r' || p, 'subs_r' || p,
    jsonb_build_object('method', 'CARD', 'trial_ends_at', now() + interval '4 days', 'payment_amount_cents', 0)));
end $$;
create function pg_temp.paid(p text, k text default '') returns void language plpgsql as $$
begin
  perform public.billing_register_checkout(pg_temp.u(p), 'bill_r' || p || k, null, 'PIX', 7880, false);
  perform public.billing_apply_event(pg_temp.ev('rev_' || p || k, 'subscription.completed', 'bill_r' || p || k, 'subs_r' || p || k,
    jsonb_build_object('method', 'PIX', 'period_end', now() + interval '20 days')));
end $$;
-- leituras diretas (REST) de dados da plataforma: alunos, pacotes, jogos, tabela nova protegida
create function pg_temp.reads(p text) returns text language sql as $$
  select pg_temp.r(p, 'select count(*) from public.students')
      || '/' || pg_temp.r(p, 'select count(*) from public.packages')
      || '/' || pg_temp.r(p, 'select count(*) from public.interactive_games')
      || '/' || pg_temp.r(p, $q$select count(*) from storage.objects where bucket_id = 'contracts'$q$) $$;
create function pg_temp.blocked(p text) returns boolean language sql as $$ select pg_temp.reads(p) = '0/0/0/0' $$;
create function pg_temp.open(p text) returns boolean language sql as $$
  select pg_temp.reads(p) = '1/1/1/1' $$;
-- conta (perfil, configurações, plano e assinatura) continua legível
create function pg_temp.account_ok(p text) returns boolean language sql as $$
  select pg_temp.r(p, 'select count(*) from public.profiles where id = auth.uid()') = '1'
     and pg_temp.r(p, 'select count(*) from public.settings where user_id = auth.uid()') = '1'
     and pg_temp.r(p, 'select count(*) from public.onboarding where teacher_id = auth.uid()') = '1' $$;

\o /dev/null
-- ---------------------------------------------------------------------------------------
-- Contas simuladas (todas criadas depois do corte, exceto ol)
--   ne nunca assinou        tr teste confirmado       tx teste vencido       pa paga ativa
--   lv paga vencida         cp cancelou, período pago restante               lc cancelou e terminou
--   mp Pro manual           ex isenta (convidada)     ol antiga              sa super_admin
--   rv vencida que reativa  dl bloqueada que exclui a conta
-- ---------------------------------------------------------------------------------------
insert into auth.users (id, email, created_at)
  select pg_temp.u(x), x || '@read.test', case when x = 'ol' then now() - interval '90 days' else now() end
    from unnest(array['ne','tr','tx','pa','lv','cp','lc','mp','ex','ol','sa','rv','dl']) x;
insert into public.profiles (id) select pg_temp.u(x) from unnest(array['ne','tr','tx','pa','lv','cp','lc','mp','ex','ol','sa','rv','dl']) x
  on conflict do nothing;
insert into public.onboarding (teacher_id, answers) select pg_temp.u(x), '{}'::jsonb
  from unnest(array['ne','tr','tx','pa','lv','cp','lc','mp','ex','ol','sa','rv','dl']) x;
update public.teacher_subscriptions set created_at = now() - interval '90 days' where teacher_id = pg_temp.u('ol');
update public.teacher_subscriptions set subscription_exempt = true where teacher_id = pg_temp.u('ex');
update public.teacher_subscriptions set plan = 'pro', access_source = 'manual' where teacher_id = pg_temp.u('mp');
insert into public.user_roles (user_id, role) values (pg_temp.u('sa'), 'super_admin');
update public.billing_settings set require_subscription_since = now() - interval '1 hour',
       require_subscription_for_new_accounts = true, enforce_write_block = false;
select pg_temp.trial('tr');
select pg_temp.trial('tx');
update public.billing_subscriptions set trial_ends_at = now() - interval '1 day' where provider_checkout_id = 'bill_rtx';
select pg_temp.paid('pa');
select pg_temp.paid('lv');
select pg_temp.paid('rv');
select pg_temp.paid('cp');
select pg_temp.paid('lc');
update public.billing_subscriptions set current_period_end = now() - interval '40 days', grace_until = now() - interval '30 days'
 where provider_checkout_id in ('bill_rlv', 'bill_rrv');
update public.billing_subscriptions set status = 'cancelled', cancel_requested_at = now() - interval '2 days'
 where provider_checkout_id = 'bill_rcp';
update public.billing_subscriptions set status = 'cancelled', cancel_requested_at = now() - interval '40 days',
       current_period_end = now() - interval '10 days', grace_until = now() - interval '5 days'
 where provider_checkout_id = 'bill_rlc';
-- um aluno, um pacote, um jogo e um arquivo privado por conta (gravados pelo sistema)
insert into public.students (teacher_id, full_name)
  select pg_temp.u(x), 'Aluno ' || x from unnest(array['ne','tr','tx','pa','lv','cp','lc','mp','ex','ol','sa','rv','dl']) x;
insert into public.packages (teacher_id, name, price)
  select pg_temp.u(x), 'Pacote ' || x, 100 from unnest(array['ne','tr','tx','pa','lv','cp','lc','mp','ex','ol','sa','rv','dl']) x;
insert into public.interactive_games (teacher_id, kind, title)
  select pg_temp.u(x), 'quiz', 'Jogo ' || x from unnest(array['ne','tr','tx','pa','lv','cp','lc','mp','ex','ol','sa','rv','dl']) x;
insert into storage.objects (bucket_id, name, owner)
  select 'contracts', pg_temp.u(x) || '/contrato.pdf', pg_temp.u(x) from unnest(array['ne','tr','tx','pa','lv','cp','lc','mp','ex','ol','sa','rv','dl']) x;
insert into storage.objects (bucket_id, name, owner) values ('avatars', pg_temp.u('ne') || '/foto.png', pg_temp.u('ne'));
\o

\echo '--- Portão por situação'
select pg_temp.expect(pg_temp.gate('ne') = 'subscription_required' and pg_temp.gate('tx') = 'subscription_required'
  and pg_temp.gate('lv') = 'subscription_required' and pg_temp.gate('lc') = 'subscription_required',
  'Sem assinatura, teste vencido, vencida e cancelada-encerrada: subscription_required');
select pg_temp.expect(pg_temp.gate('tr') = 'trial' and pg_temp.gate('pa') = 'ok' and pg_temp.gate('cp') = 'ok'
  and pg_temp.gate('mp') = 'ok' and pg_temp.gate('ex') = 'ok' and pg_temp.gate('ol') = 'ok' and pg_temp.gate('sa') = 'ok',
  'Teste, paga, cancelada com período restante, Pro manual, isenta, antiga e super_admin: liberadas');

\echo '--- 1. Nunca assinou'
select pg_temp.expect(pg_temp.blocked('ne'), 'Nunca assinou: alunos, pacotes, jogos e arquivos privados invisíveis (' || pg_temp.reads('ne') || ')');
select pg_temp.expect(pg_temp.account_ok('ne'), 'Nunca assinou: perfil, configurações e onboarding seguem legíveis');
select pg_temp.expect(pg_temp.r('ne', 'select count(*) from public.teacher_subscriptions where teacher_id = auth.uid()') = '1'
  and pg_temp.r('ne', 'select gate from public.my_access_gate()') = 'subscription_required',
  'Nunca assinou: plano e portão legíveis (página de assinatura funciona)');
\echo '--- 2. Teste grátis confirmado'
select pg_temp.expect(pg_temp.open('tr'), 'Teste ativo: leitura liberada (' || pg_temp.reads('tr') || ')');
\echo '--- 3. Teste vencido'
select pg_temp.expect(pg_temp.blocked('tx'), 'Teste vencido: leitura bloqueada');
\echo '--- 4. Assinatura paga ativa'
select pg_temp.expect(pg_temp.open('pa'), 'Paga ativa: leitura liberada');
\echo '--- 5. Assinatura vencida'
select pg_temp.expect(pg_temp.blocked('lv'), 'Paga vencida (sem carência): leitura bloqueada');
select pg_temp.expect(pg_temp.r('lv', 'select count(*) from public.billing_subscriptions where teacher_id = auth.uid()') = '1',
  'Paga vencida: a própria assinatura continua legível (reativação)');
\echo '--- 6. Cancelada'
select pg_temp.expect(pg_temp.open('cp'), 'Cancelada com período pago restante: leitura liberada até o fim do período');
select pg_temp.expect(pg_temp.blocked('lc'), 'Cancelada com período encerrado: leitura bloqueada');
\echo '--- 7. Reativação'
select pg_temp.expect(pg_temp.blocked('rv'), 'Antes de reativar: bloqueada');
\o /dev/null
select public.billing_apply_event(pg_temp.ev('rev_rv_renew', 'subscription.renewed', 'bill_rrv', 'subs_rrv',
  jsonb_build_object('method', 'PIX', 'period_end', now() + interval '30 days')));
\o
select pg_temp.expect(pg_temp.gate('rv') = 'ok' and pg_temp.open('rv'),
  'Renovação paga confirmada pelo webhook: leitura volta na hora, mesma sessão, dados intactos');
\echo '--- 8-9. Pro manual, isenta, antiga e super_admin'
select pg_temp.expect(pg_temp.open('mp'), 'Pro manual: leitura liberada');
select pg_temp.expect(pg_temp.open('ex') and pg_temp.open('ol'), 'Isenta e conta antiga: leitura liberada');
select pg_temp.expect(pg_temp.r('sa', 'select count(*) from public.students') = '1', 'super_admin: leitura liberada (próprios dados pelo RLS)');

\echo '--- 10. Acesso direto por REST/RPC'
select pg_temp.expect(pg_temp.r('ne', 'select count(*) from public.list_my_contacts()') like '42501:%ACCESS_SUBSCRIPTION_REQUIRED%'
  and pg_temp.r('ne', 'select count(*) from public.get_public_teacher_profiles()') like '42501:%'
  and pg_temp.r('ne', 'select public.water_idea(1)') like '42501:%'
  and pg_temp.r('ne', format('select public.remove_contact(%L)', gen_random_uuid())) like '42501:%'
  and pg_temp.r('ne', $q$select public.search_teachers('a', 'x', 'y')$q$) like '42501:%',
  'RPCs SECURITY DEFINER de recursos (TABLE, SETOF, escalar, void, VARIADIC): recusadas sem assinatura');
select pg_temp.expect(pg_temp.r('pa', 'select count(*) from public.list_my_contacts()') = '1'
  and pg_temp.r('pa', 'select count(*) from public.get_public_teacher_profiles()') = '3'
  and pg_temp.r('pa', 'select public.water_idea(1)') = '2'
  and pg_temp.r('pa', format('select public.remove_contact(%L)', gen_random_uuid())) = '<null>'
  and pg_temp.r('pa', $q$select public.search_teachers('ab', 'x', 'y')$q$) = '4',
  'Mesmas RPCs: resultado idêntico para quem tem acesso (mesma assinatura e argumentos)');
select pg_temp.expect(pg_temp.r('ne', 'select count(*) from bloom_gated.list_my_contacts()') like '42501:%'
  and pg_temp.r('pa', 'select count(*) from bloom_gated.list_my_contacts()') like '42501:%',
  'Função original em bloom_gated: inalcançável pelo cliente (sem USAGE no schema)');
select pg_temp.expect(not has_function_privilege('anon', 'public.list_my_contacts()', 'execute')
  and has_function_privilege('authenticated', 'public.list_my_contacts()', 'execute')
  and has_function_privilege('anon', 'public.water_idea(integer)', 'execute'),
  'Invólucros mantêm exatamente os grants da original');
select pg_temp.expect(pg_temp.r('ne', 'select public.bloom_read_allowed()::text') = 'false'
  and pg_temp.r('pa', 'select public.bloom_read_allowed()::text') = 'true',
  'bloom_read_allowed: falso para bloqueada, verdadeiro para assinante');
select pg_temp.expect(pg_temp.r('ne', 'select public.bloom_read_gate_assert()') like '42501:%'
  and pg_temp.r('ne', 'select count(*) from public.bloom_read_gate_rules') like '42501:%'
  and pg_temp.r('ne', 'select count(*) from public.bloom_read_gate_status()') like '42501:%',
  'Funções e regras internas inacessíveis ao cliente');
select pg_temp.expect(pg_temp.r('ne', 'update public.billing_settings set enforce_read_block = false returning 1') like '42501:%'
  and coalesce((select enforce_read_block from public.billing_settings), false),
  'Professor não desliga o interruptor de leitura');
select pg_temp.expect(pg_temp.r('ne', $q$insert into public.bloom_read_gate_rules (table_name, mode, reason) values ('students', 'open', 'x') returning 1$q$) like '42501:%',
  'Professor não reclassifica tabelas');
select pg_temp.expect(pg_temp.q('authenticated', null, 'select count(*) from public.students') = '0',
  'JWT authenticated sem sub: nada legível (fail closed)');

\echo '--- 11. Arquivos privados'
select pg_temp.expect(pg_temp.r('ne', $q$select count(*) from storage.objects where bucket_id = 'contracts'$q$) = '0'
  and pg_temp.r('lv', $q$select count(*) from storage.objects where bucket_id = 'contracts'$q$) = '0',
  'Bloqueada: arquivos dos buckets privados invisíveis (download, listagem e URL assinada)');
select pg_temp.expect(pg_temp.r('ne', $q$select count(*) from storage.objects where bucket_id = 'avatars'$q$) = '1',
  'Bloqueada: foto de perfil (avatars) continua legível');
select pg_temp.expect(pg_temp.r('pa', $q$select count(*) from storage.objects where bucket_id = 'contracts'$q$) = '1',
  'Assinante: só o próprio arquivo privado');

\echo '--- 12. Exportação sem assinatura (servidor com service_role, filtro pelo dono)'
select pg_temp.expect(pg_temp.q('service_role', null, format('select count(*) from public.students where teacher_id = %L', pg_temp.u('ne'))) = '1'
  and pg_temp.q('service_role', null, format('select count(*) from public.packages where teacher_id = %L', pg_temp.u('ne'))) = '1'
  and pg_temp.q('service_role', null, format($q$select count(*) from storage.objects where bucket_id = 'contracts' and name like %L$q$, pg_temp.u('ne') || '/%')) = '1',
  'Servidor (service_role) lê os dados e arquivos da conta bloqueada para a exportação');
select pg_temp.expect(pg_temp.q('service_role', null, format('select string_agg(distinct teacher_id::text, '','') from public.students where teacher_id = %L', pg_temp.u('ne'))) = pg_temp.u('ne')::text,
  'Filtro pelo dono: somente linhas da própria conta');
select pg_temp.expect(pg_temp.blocked('ne'), 'A exportação não abre leitura genérica: a sessão da conta segue bloqueada');

\echo '--- 13. Exclusão da conta sem assinatura'
\o /dev/null
select public.account_deletion_begin(pg_temp.u('dl'));
select public.account_deletion_mark((select id from public.account_deletion_requests where teacher_id = pg_temp.u('dl') order by created_at desc limit 1),
  'billing_cleared', '{"resolved": [], "checkouts_resolved": [], "dev_mode": false}'::jsonb);
create temp table dl_result as
  select pg_temp.gate('dl') as gate_before,
         public.account_deletion_execute((select id from public.account_deletion_requests where teacher_id = pg_temp.u('dl') order by created_at desc limit 1)) as res;
\o
select pg_temp.expect((select gate_before = 'subscription_required' and res ->> 'files_queued' = '1' from dl_result)
  and not exists (select 1 from auth.users where id = pg_temp.u('dl'))
  and not exists (select 1 from public.students where teacher_id = pg_temp.u('dl')),
  'Conta bloqueada é excluída pelo servidor (dados apagados, 1 arquivo na fila)');

\echo '--- 14. Dados de outros professores'
select pg_temp.expect(pg_temp.r('ol', format('select count(*) from public.students where teacher_id = %L', pg_temp.u('pa'))) = '0'
  and pg_temp.r('ol', format($q$select count(*) from storage.objects where name like %L$q$, pg_temp.u('pa') || '/%')) = '0',
  'Conta liberada não lê alunos nem arquivos de outro professor');
select pg_temp.expect(pg_temp.r('ne', format('select count(*) from public.students where teacher_id = %L', pg_temp.u('pa'))) = '0',
  'Conta bloqueada não lê nada de outro professor');

\echo '--- 15. Tarefas internas, webhook e outros papéis'
select pg_temp.expect((select count(*) from public.students) >= 12, 'Chamada interna (pg_cron/SQL Editor, sem papel de API): lê tudo');
select pg_temp.expect(pg_temp.q('service_role', null, 'select count(*) from public.students')::int >= 12, 'service_role (servidor, webhook, cron): lê tudo');
\o /dev/null
select pg_temp.trial('ne');
\o
select pg_temp.expect(pg_temp.gate('ne') = 'trial' and pg_temp.open('ne'),
  'Webhook (billing_apply_event) segue funcionando: teste confirmado libera a leitura na hora');
select pg_temp.expect(pg_temp.q('anon', null, 'select public.bloom_read_allowed()::text') like '42501:%'
  and pg_temp.q('anon', null, 'select count(*) from public.students') like '42501:%',
  'anon: sem acesso a dados (links públicos seguem pelas RPCs próprias)');
select pg_temp.expect(not exists (select 1 from pg_policy p where p.polname = 'bloom_read_gate'
                                   and p.polroles <> array[(select oid from pg_roles where rolname = 'authenticated')]),
  'Políticas de leitura só atingem authenticated (bloom_student, anon e service_role intocados)');
select pg_temp.expect(pg_temp.q('bloom_student', pg_temp.u('ne'), 'select public.student_portal_available()::text') not like '42501:%ACCESS_SUBSCRIPTION%',
  'Bloom Student: RPC do aluno não passa pelo portão do professor');

\echo '--- Classificação e manutenção'
select pg_temp.expect(not exists (select 1 from public.bloom_read_gate_unclassified()),
  'Nenhuma tabela com classificação incoerente' || coalesce(' — ' || (select string_agg(table_name || '=' || status, ', ') from public.bloom_read_gate_unclassified()), ''));
select pg_temp.expect((select status from public.bloom_read_gate_status() where table_name = 'students') = 'bloqueada'
  and (select status from public.bloom_read_gate_status() where table_name = 'profiles') = 'aberta'
  and (select status from public.bloom_read_gate_status() where table_name = 'billing_subscriptions') = 'aberta'
  and (select status from public.bloom_read_gate_status() where table_name = 'legal_acceptances') = 'aberta',
  'Alunos bloqueada; perfil, assinatura e aceite jurídico abertos');
create table public.zz_nova (id uuid primary key default gen_random_uuid(), teacher_id uuid not null);
alter table public.zz_nova enable row level security;
grant select on public.zz_nova to authenticated;
create policy own on public.zz_nova for select to authenticated using (teacher_id = auth.uid());
\o /dev/null
select public.bloom_write_gate_protect('public.zz_nova');
insert into public.zz_nova (teacher_id) values (pg_temp.u('lv')), (pg_temp.u('pa'));
\o
select pg_temp.expect(pg_temp.r('lv', 'select count(*) from public.zz_nova') = '0' and pg_temp.r('pa', 'select count(*) from public.zz_nova') = '1',
  'Tabela nova protegida com bloom_write_gate_protect() recebe o bloqueio de leitura junto');
select pg_temp.expect((select string_agg(signature || '=' || reason, ',') from bloom_gated.blocked_candidates()) like '%send_contact_request(uuid)=DEPENDENCIAS'
  and to_regprocedure('public.send_contact_request(uuid)') is not null,
  'RPC usada por política não é movida (fica listada para revisão manual)');
select pg_temp.expect((select count(*) from bloom_gated.wrapped_functions
    where function_name in ('list_my_contacts', 'get_public_teacher_profiles', 'water_idea', 'remove_contact', 'search_teachers')) = 5
  and (select count(*) from bloom_gated.wrapped_functions where function_name like 'student_portal_%') = 4,
  'RPCs simuladas e as do portal do aluno (lado do professor) envolvidas');

\echo '--- Interruptor de reversão imediata'
\o /dev/null
update public.billing_settings set enforce_read_block = false;
\o
select pg_temp.expect(pg_temp.open('lv') and pg_temp.r('lv', 'select count(*) from public.list_my_contacts()') = '1',
  'enforce_read_block = false: leituras e RPCs como antes');
\o /dev/null
update public.billing_settings set enforce_read_block = true;
\o
select pg_temp.expect(pg_temp.blocked('lv'), 'Religado: bloqueio volta');
select pg_temp.expect((select count(*) from public.students where teacher_id = pg_temp.u('lv')) = 1,
  'Nada foi apagado por causa do bloqueio');
