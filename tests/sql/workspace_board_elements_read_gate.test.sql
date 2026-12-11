-- ============================================================================
-- TESTES LOCAIS — Quadro branco × bloqueio de LEITURA por assinatura (20261223120000)
-- NUNCA executar no Supabase de produção: INSERE contas e dados de teste.
-- Rode com tests/sql/workspace_board_elements.run.sh (cadeia com o bloqueio de leitura).
-- Leituras feitas como o PostgREST faz (papel authenticated + JWT simulado).
-- b1 dono do projeto (conta antiga), b2 participante (antiga); contas novas, todas participantes
-- do projeto ativo: ne nunca assinou, tx teste vencido, tr teste ativo, ex isenta, mp Pro manual.
-- ============================================================================
\set QUIET on
set client_min_messages = warning;
\pset tuples_only on
\pset format unaligned

create function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
create function pg_temp.u(p text) returns uuid language sql as $$
  select case when p like 'b_' then ('00000000-0000-0000-0000-0000000000' || p)::uuid
              else md5('bloom-board-read-' || p)::uuid end $$;
create function pg_temp.q(p_role text, p_uid uuid, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims',
    case when p_uid is null then json_build_object('role', p_role)::text
         else json_build_object('sub', p_uid, 'role', p_role)::text end, true);
  perform set_config('role', p_role, true);
  execute p_sql into v;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return coalesce(v, '<null>');
exception when others then
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return sqlstate || ':' || sqlerrm;
end $$;
create function pg_temp.n(p text) returns text language sql as $$
  select pg_temp.q('authenticated', pg_temp.u(p), 'select count(*)::text from public.workspace_board_elements') $$;
create function pg_temp.gate(p text) returns text language sql as $$ select gate from public.billing_access_gate(pg_temp.u(p)) $$;
create function pg_temp.ev(p_id text, p_type text, p_checkout text, p_subs text, p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('event_id', p_id, 'event_type', p_type, 'dev_mode', false, 'occurred_at', now(),
    'checkout_id', p_checkout, 'subscription_id', p_subs, 'payload', '{}'::jsonb) || p_extra $$;
create function pg_temp.trial(p text) returns void language plpgsql as $$
begin
  perform public.billing_register_checkout(pg_temp.u(p), 'bill_wb' || p, null, 'CARD', 8900, false, true);
  perform public.billing_apply_event(pg_temp.ev('wb_' || p || '_trial', 'subscription.trial_started', 'bill_wb' || p, 'subs_wb' || p,
    jsonb_build_object('method', 'CARD', 'trial_ends_at', now() + interval '4 days', 'payment_amount_cents', 0)));
end $$;

\o /dev/null
-- Contas antigas do seed (b1, b2, b3) ficam antes do corte; contas novas exigem assinatura.
update auth.users set created_at = now() - interval '90 days' where id in (pg_temp.u('b1'), pg_temp.u('b2'), pg_temp.u('b3'));
update public.teacher_subscriptions set created_at = now() - interval '90 days'
 where teacher_id in (pg_temp.u('b1'), pg_temp.u('b2'), pg_temp.u('b3'));
insert into auth.users (id, email, created_at)
  select pg_temp.u(x), x || '@board-read.test', now() from unnest(array['ne','tx','tr','ex','mp']) x;
insert into public.profiles (id) select pg_temp.u(x) from unnest(array['ne','tx','tr','ex','mp']) x on conflict do nothing;
update public.teacher_subscriptions set subscription_exempt = true where teacher_id = pg_temp.u('ex');
update public.teacher_subscriptions set plan = 'pro', access_source = 'manual' where teacher_id = pg_temp.u('mp');
update public.billing_settings set require_subscription_since = now() - interval '1 hour',
       require_subscription_for_new_accounts = true, enforce_write_block = false, enforce_read_block = true;
select pg_temp.trial('tr');
select pg_temp.trial('tx');
update public.billing_subscriptions set trial_ends_at = now() - interval '1 day' where provider_checkout_id = 'bill_wbtx';
insert into public.zz_board_members (project_id, user_id)
  select '00000000-0000-0000-0000-00000000f001', pg_temp.u(x) from unnest(array['ne','tx','tr','ex','mp']) x;
-- Elementos gravados pelo sistema: um no mural pessoal de b1, ne, tx, tr, ex e um no projeto ativo.
delete from public.workspace_board_elements;
insert into public.workspace_board_elements (user_id, project_id, kind, data)
  select pg_temp.u(x), null, 'stroke', '{"points":[0,0,5,5]}' from unnest(array['b1','ne','tx','tr','ex']) x;
insert into public.workspace_board_elements (user_id, project_id, kind, data)
  values (pg_temp.u('b1'), '00000000-0000-0000-0000-00000000f001', 'text', '{"text":"projeto"}');
\o

\echo '--- 5. Bloqueio de LEITURA por assinatura (acesso direto, como o REST)'
select pg_temp.expect(pg_temp.gate('ne') = 'subscription_required' and pg_temp.gate('tx') = 'subscription_required'
  and pg_temp.gate('tr') = 'trial' and pg_temp.gate('ex') = 'ok' and pg_temp.gate('mp') = 'ok'
  and pg_temp.gate('b1') = 'ok' and pg_temp.gate('b2') = 'ok', 'Situações simuladas: ne/tx bloqueadas; tr teste; ex, mp, b1, b2 liberadas');
select pg_temp.expect(pg_temp.n('ne') = '0', 'Nunca assinou: não lê o próprio mural nem o quadro do projeto (' || pg_temp.n('ne') || ' linhas)');
select pg_temp.expect(pg_temp.n('tx') = '0', 'Teste vencido: não lê nada do quadro (' || pg_temp.n('tx') || ')');
select pg_temp.expect(pg_temp.q('authenticated', pg_temp.u('ne'),
  'select count(*)::text from public.workspace_board_elements where project_id = ''00000000-0000-0000-0000-00000000f001''') = '0',
  'Nunca assinou: filtro direto pelo projeto também volta vazio');
select pg_temp.expect(pg_temp.q('authenticated', pg_temp.u('ne'),
  'insert into public.workspace_board_elements (user_id, kind) values (auth.uid(), ''stroke'') returning ''gravou''') like '42501:%',
  'Nunca assinou: gravação recusada (42501)');
\echo '--- 6. Exceções legítimas continuam'
select pg_temp.expect(pg_temp.n('tr') = '2', 'Teste ativo: lê o próprio mural e o projeto (' || pg_temp.n('tr') || ')');
select pg_temp.expect(pg_temp.n('ex') = '2', 'Conta isenta (convidada): lê o próprio mural e o projeto (' || pg_temp.n('ex') || ')');
select pg_temp.expect(pg_temp.n('mp') = '1', 'Pro manual: lê o quadro do projeto (' || pg_temp.n('mp') || ')');
select pg_temp.expect(pg_temp.n('b1') = '2' and pg_temp.n('b2') = '1',
  'Conta antiga (antes do corte): dono lê mural + projeto; participante só o projeto (RLS mantida)');
select pg_temp.expect(pg_temp.q('service_role', null, 'select count(*)::text from public.workspace_board_elements') = '6',
  'service_role (servidor, exportação de dados) lê tudo');
select pg_temp.expect(pg_temp.q('anon', null, 'select count(*)::text from public.workspace_board_elements') like '42501:%',
  'Anônimo sem acesso (42501)');
select pg_temp.expect((select count(*) = 6 from public.workspace_board_elements), 'Chamadas internas (SQL Editor, rotinas) leem tudo');
\echo '--- 7. Interruptor e bloqueio isolado'
update public.billing_settings set enforce_read_block = false;
select pg_temp.expect(pg_temp.n('ne') = '2', 'Interruptor desligado: a mesma conta volta a ler (' || pg_temp.n('ne') || ') — a política é o que bloqueia');
update public.billing_settings set enforce_read_block = true;
select pg_temp.expect(pg_temp.n('ne') = '0', 'Interruptor religado: bloqueio volta');
