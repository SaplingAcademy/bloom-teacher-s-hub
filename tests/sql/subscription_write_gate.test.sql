-- ============================================================================
-- TESTES LOCAIS — Bloqueio de gravações por assinatura (20261207120000)
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Rode com tests/sql/subscription_write_gate.run.sh. Cada linha deve começar com OK.
-- ============================================================================
\set QUIET on
\pset tuples_only on
\pset format unaligned

create function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
-- Executa p_sql como o papel/usuário indicado (JWT simulado). 'ok' ou 'SQLSTATE:mensagem'.
create function pg_temp.run_as(p_role text, p_uid text, p_sql text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    case when p_uid is null then json_build_object('role', p_role)::text
         else json_build_object('sub', p_uid, 'role', p_role)::text end, true);
  perform set_config('request.jwt.claim.sub', coalesce(p_uid, ''), true);
  perform set_config('role', p_role, true);
  execute p_sql;
  perform set_config('role', 'none', true);
  return 'ok';
exception when others then
  return sqlstate || ':' || sqlerrm;
end $$;
create function pg_temp.u(p text) returns text language sql as $$
  select '00000000-0000-0000-0000-0000000000' || p $$;
create function pg_temp.blocked(p_res text) returns boolean language sql as $$
  select p_res = '42501:ACCESS_SUBSCRIPTION_REQUIRED' $$;
create function pg_temp.gate(p text) returns text language sql as $$
  select gate from public.billing_access_gate(pg_temp.u(p)::uuid) $$;
create function pg_temp.enforce(p_on boolean) returns void language sql as $$
  update public.billing_settings set enforce_write_block = p_on $$;

\echo '--- Aplicação: nada muda nos dados nem no comportamento'
select pg_temp.expect(not exists (
  select 1 from public.zz_test_snapshot s
   where s.hash is distinct from case s.tabela
     when 'teacher_subscriptions' then (select md5(string_agg(t::text, '|' order by t.teacher_id)) from public.teacher_subscriptions t)
     when 'billing_subscriptions' then (select md5(string_agg(b::text, '|' order by b.id)) from public.billing_subscriptions b)
     when 'students' then (select md5(string_agg(x::text, '|' order by x.id)) from public.students x)
     when 'storage.objects' then (select md5(string_agg(o::text, '|' order by o.id)) from storage.objects o) end),
  'Migration (aplicada duas vezes) não alterou dados de professores, cobrança, alunos nem arquivos');
select pg_temp.expect((select enforce_write_block = false from public.billing_settings), 'Interruptor criado desligado (FALSE)');
select pg_temp.expect(pg_temp.gate('a1') = 'ok' and pg_temp.gate('b1') = 'ok' and pg_temp.gate('c1') = 'ok'
  and pg_temp.gate('d1') = 'trial' and pg_temp.gate('11') = 'ok'
  and pg_temp.gate('e1') = 'subscription_required' and pg_temp.gate('f1') = 'subscription_required',
  'Portões das contas de teste: existente/Pro manual/super_admin/paga = ok, teste = trial, x e y = subscription_required');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e1'),
  $$insert into public.students (name) values ('x livre')$$) = 'ok', 'Interruptor desligado: conta sem assinatura grava normalmente');
select pg_temp.expect((select count(*) = 1 from pg_trigger where tgname = 'bloom_write_gate' and tgrelid = 'public.students'::regclass),
  'Reaplicar não duplica o gatilho');
select pg_temp.expect(not exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
  where t.tgname = 'bloom_write_gate' and c.relname = any (public.bloom_write_gate_exempt_tables())),
  'Tabelas isentas (profiles, cobrança...) sem gatilho');
select pg_temp.expect((select count(*) = 3 from pg_policies where schemaname = 'storage' and policyname like 'bloom_write_gate_storage_%'
  and permissive = 'RESTRICTIVE' and roles = array['authenticated']::name[]), 'Três políticas RESTRICTIVE no Storage, só para authenticated');
select pg_temp.expect(not exists (select 1 from pg_policies where schemaname = 'public' and policyname like 'bloom_write_gate%'),
  'Nenhuma política RLS de tabela criada ou alterada');

\echo '--- Interruptor ligado: contas liberadas continuam gravando'
select pg_temp.enforce(true);
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u(p), format(
  $$insert into public.students (name) values ('novo %s'); update public.students set name = name || '!' where name = 'novo %s';
    delete from public.students where name = 'novo %s!'$$, p, p, p)) = 'ok',
  'INSERT/UPDATE/DELETE liberados: ' || d)
  from (values ('a1', 'conta existente'), ('b1', 'Pro manual'), ('c1', 'super_admin'), ('d1', 'teste vigente'),
               ('11', 'assinatura paga ativa')) v(p, d);
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('a1'), $$select public.test_definer_add_student(auth.uid(), 'via rpc')$$) = 'ok',
  'RPC SECURITY DEFINER liberada para conta ativa');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('a1'),
  $$select public.test_definer_add_student('00000000-0000-0000-0000-0000000000e1', 'criado por outro')$$) = 'ok',
  'Ação de conta ativa que grava em nome de conta vencida segue liberada (regra é de quem chama)');

\echo '--- Interruptor ligado: contas com subscription_required'
select pg_temp.expect(pg_temp.blocked(pg_temp.run_as('authenticated', pg_temp.u(p), $$insert into public.students (name) values ('bloq')$$)),
  'INSERT bloqueado (42501 ACCESS_SUBSCRIPTION_REQUIRED): ' || d)
  from (values ('e1', 'nunca assinou'), ('f1', 'teste vencido')) v(p, d);
select pg_temp.expect(pg_temp.blocked(pg_temp.run_as('authenticated', pg_temp.u('e1'), $$update public.students set name = 'mudou'$$)),
  'UPDATE bloqueado');
select pg_temp.expect(pg_temp.blocked(pg_temp.run_as('authenticated', pg_temp.u('e1'), $$delete from public.students$$)),
  'DELETE bloqueado');
select pg_temp.expect(pg_temp.blocked(pg_temp.run_as('authenticated', pg_temp.u('e1'),
  $$select public.test_definer_add_student(auth.uid(), 'contorno')$$)), 'RPC SECURITY DEFINER não contorna o bloqueio');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e1'),
  $q$do $b$ begin if (select count(*) from public.students) < 2 then raise exception 'leitura falhou'; end if; end $b$$q$) = 'ok',
  'Leitura dos próprios dados continua disponível');
select pg_temp.expect((select count(*) from public.students where teacher_id = pg_temp.u('e1')::uuid and name in ('mudou', 'contorno', 'bloq')) = 0
  and (select count(*) from public.students where teacher_id = pg_temp.u('e1')::uuid) = 3,
  'Nenhuma linha da conta bloqueada foi criada, alterada ou apagada');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e1'),
  $$update public.profiles set locale = 'en' where id = auth.uid()$$) = 'ok', 'Tabela isenta (profiles) segue gravável');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e1'), $$select public.app_write_allowed()$$) = 'ok'
  and not (select public.app_write_allowed() from (select set_config('request.jwt.claim.sub', pg_temp.u('e1'), true)) s),
  'app_write_allowed() disponível ao app e FALSE para a conta bloqueada');

\echo '--- Storage'
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e1'),
  $$insert into storage.objects (bucket_id, name, owner) values ('resources', 'x/novo.pdf', auth.uid())$$) like '42501:%',
  'Upload em resources bloqueado');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e1'),
  $$insert into storage.objects (bucket_id, name, owner) values ('contracts', 'x/c.pdf', auth.uid())$$) like '42501:%',
  'Upload em contracts bloqueado');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e1'),
  $$insert into storage.objects (bucket_id, name, owner) values ('workspace-media', 'x/i.png', auth.uid())$$) like '42501:%',
  'Upload em workspace-media bloqueado');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e1'), $$delete from storage.objects where bucket_id = 'resources'$$) = 'ok',
  'DELETE no Storage pela conta bloqueada é filtrado pela política (sem erro, sem efeito)');
select pg_temp.expect((select count(*) = 1 from storage.objects where name = 'x/antigo.pdf'), 'Arquivo existente não é apagado pela conta bloqueada');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e1'),
  $$insert into storage.objects (bucket_id, name, owner) values ('avatars', 'x/foto.png', auth.uid())$$) = 'ok',
  'Avatar (bucket fora da lista) segue liberado');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('a1'),
  $$insert into storage.objects (bucket_id, name, owner) values ('resources', 'a/ok.pdf', auth.uid())$$) = 'ok',
  'Conta ativa faz upload normalmente');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('a1'),
  $$insert into storage.objects (bucket_id, name, owner) values ('resources', 'proibido/a.pdf', auth.uid())$$) like '42501:%',
  'RESTRICTIVE pré-existente continua valendo para conta ativa');

\echo '--- Caminhos do sistema preservados'
select pg_temp.expect(pg_temp.run_as('service_role', null,
  $$insert into public.students (teacher_id, name) values ('00000000-0000-0000-0000-0000000000e1', 'service')$$) = 'ok',
  'service_role (sem usuário) grava');
select pg_temp.expect(pg_temp.run_as('service_role', pg_temp.u('e1'),
  $$insert into public.students (teacher_id, name) values ('00000000-0000-0000-0000-0000000000e1', 'service2')$$) = 'ok',
  'service_role com sub no JWT também grava');
select pg_temp.expect(pg_temp.run_as('anon', null, $$insert into public.public_signups (email) values ('lead')$$) = 'ok',
  'anon continua decidido apenas pela RLS (insert permitido pela política segue funcionando)');
select pg_temp.expect(pg_temp.run_as('anon', null, $$insert into public.students (teacher_id, name) values ('00000000-0000-0000-0000-0000000000e1', 'anon')$$) like '42501:permission denied%',
  'anon sem grant continua sem acesso (o bloqueio não abre nada)');
select pg_temp.expect(pg_temp.run_as('postgres', null, $$insert into public.students (teacher_id, name) values ('00000000-0000-0000-0000-0000000000f1', 'cron')$$) = 'ok',
  'pg_cron / dono sem usuário grava');

\echo '--- Webhooks mudam o acesso na hora'
select pg_temp.expect(public.billing_register_checkout(pg_temp.u('e1')::uuid, 'bill_x', null, 'PIX', 7880, false) is not null
  and public.billing_apply_event(jsonb_build_object('event_id', 'ev_x', 'event_type', 'subscription.completed', 'dev_mode', false,
      'occurred_at', now(), 'checkout_id', 'bill_x', 'subscription_id', 'subs_x', 'payload', '{}'::jsonb,
      'method', 'PIX', 'period_end', now() + interval '30 days'))->>'outcome' = 'activated',
  'Checkout e webhook de pagamento funcionam com o interruptor ligado');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e1'), $$insert into public.students (name) values ('pagou')$$) = 'ok',
  'Pagamento confirmado libera a gravação imediatamente');
select pg_temp.expect(public.billing_apply_event(jsonb_build_object('event_id', 'ev_k_cancel', 'event_type', 'subscription.cancelled',
    'dev_mode', false, 'occurred_at', now(), 'checkout_id', 'bill_k', 'subscription_id', 'subs_k', 'payload', '{}'::jsonb,
    'cancel_policy', 'NOW', 'canceled_at', now()))->>'outcome' = 'cancelled', 'Cancelamento imediato (reembolso) aplicado');
select pg_temp.expect(pg_temp.blocked(pg_temp.run_as('authenticated', pg_temp.u('11'), $$insert into public.students (name) values ('cancelado')$$)),
  'Cancelamento imediato bloqueia a gravação');
select pg_temp.expect(public.billing_apply_event(jsonb_build_object('event_id', 'ev_dev', 'event_type', 'subscription.completed', 'dev_mode', true,
    'occurred_at', now(), 'checkout_id', 'bill_dev', 'subscription_id', 'subs_dev', 'payload', '{}'::jsonb))->>'outcome' is not null
  and pg_temp.blocked(pg_temp.run_as('authenticated', pg_temp.u('f1'), $$insert into public.students (name) values ('sandbox')$$)),
  'Evento sandbox (dev_mode) não libera nada');

\echo '--- Limite de 5 alunos inalterado'
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('a1'),
  $$insert into public.students (name) select 'lote ' || g from generate_series(1, 6) g$$) like '%FREE_PLAN_ACTIVE_STUDENT_LIMIT%',
  'Conta free liberada pelo portão continua limitada a 5 alunos ativos');

\echo '--- Rollback imediato pelo interruptor'
select pg_temp.enforce(false);
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('f1'), $$insert into public.students (name) values ('liberado')$$) = 'ok'
  and pg_temp.run_as('authenticated', pg_temp.u('f1'),
    $$insert into storage.objects (bucket_id, name, owner) values ('resources', 'y/ok.pdf', auth.uid())$$) = 'ok',
  'enforce_write_block = false libera tabelas e Storage na hora');
select pg_temp.expect(pg_temp.gate('f1') = 'subscription_required',
  'Desligar o interruptor não altera a conta (gate continua subscription_required para a tela)');

\echo '--- Liberação por conta'
select pg_temp.enforce(true);
update public.teacher_subscriptions set requires_subscription = false where teacher_id = pg_temp.u('f1')::uuid;
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('f1'), $$insert into public.students (name) values ('liberada')$$) = 'ok',
  'requires_subscription = false libera uma conta específica');
select pg_temp.expect(pg_temp.blocked(pg_temp.run_as('authenticated', pg_temp.u('11'), $$insert into public.students (name) values ('ainda não')$$)),
  'As demais contas bloqueadas continuam bloqueadas');
select pg_temp.expect(public.billing_settings.require_subscription_for_new_accounts = false, 'require_subscription_for_new_accounts continua FALSE')
  from public.billing_settings;
select pg_temp.expect(pg_temp.blocked(pg_temp.run_as('authenticated', pg_temp.u('11'), $$insert into public.students (name) values ('flag')$$)),
  'Com require_subscription_for_new_accounts = FALSE a conta já marcada segue bloqueada (a flag não reverte)');

\echo '--- Desempenho: o gatilho roda uma vez por comando'
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b1'),
  $$insert into public.students (name) select 'massa ' || g from generate_series(1, 200) g$$) = 'ok'
  and (select tgtype & 1 = 0 from pg_trigger where tgname = 'bloom_write_gate' and tgrelid = 'public.students'::regclass),
  'Gatilho FOR EACH STATEMENT (inserção de 200 linhas = 1 verificação)');
select pg_temp.enforce(false);
