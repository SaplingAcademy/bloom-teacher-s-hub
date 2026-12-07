-- ============================================================================
-- TESTES LOCAIS — Bloqueio de gravações por assinatura (20261207120000)
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Rode com tests/sql/subscription_write_gate.run.sh. Cada linha deve começar com OK.
-- ============================================================================
\set QUIET on
set client_min_messages = warning;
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
-- Chamada interna (pg_cron, SQL Editor): nenhum JWT e nenhum papel de API.
create function pg_temp.run_internal(p_sql text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate || ':' || sqlerrm;
end $$;
-- Resultado de app_write_allowed() para um papel/usuário (JWT simulado).
create function pg_temp.allowed_as(p_role text, p_uid text) returns boolean language plpgsql as $$
declare v boolean;
begin
  perform set_config('request.jwt.claims',
    case when p_uid is null then json_build_object('role', p_role)::text
         else json_build_object('sub', p_uid, 'role', p_role)::text end, true);
  perform set_config('request.jwt.claim.sub', coalesce(p_uid, ''), true);
  v := public.app_write_allowed(); -- papel vem do JWT simulado (anon não tem EXECUTE nesta função)
  return v;
end $$;
create function pg_temp.u(p text) returns text language sql as $$
  select '00000000-0000-0000-0000-0000000000' || p $$;
create function pg_temp.blocked(p_res text) returns boolean language sql as $$
  select p_res = '42501:ACCESS_SUBSCRIPTION_REQUIRED' $$;
create function pg_temp.gate(p text) returns text language sql as $$
  select gate from public.billing_access_gate(pg_temp.u(p)::uuid) $$;
create function pg_temp.enforce(p_on boolean) returns void language sql as $$
  update public.billing_settings set enforce_write_block = p_on $$;

\echo '--- Aplicação: dados preservados; só o backfill intencional de 20261212120000 muda contas elegíveis'
select pg_temp.expect(not exists (
  select 1 from public.zz_test_snapshot s
   where s.tabela <> 'teacher_subscriptions'
     and s.hash is distinct from case s.tabela
     when 'billing_subscriptions' then (select md5(string_agg(b::text, '|' order by b.id)) from public.billing_subscriptions b)
     when 'students' then (select md5(string_agg(x::text, '|' order by x.id)) from public.students x)
     when 'storage.objects' then (select md5(string_agg(o::text, '|' order by o.id)) from storage.objects o) end),
  'Migrations (aplicadas duas vezes) não alteraram cobrança, alunos nem arquivos');
select pg_temp.expect((select count(*) from public.zz_test_snapshot_teachers) = (select count(*) from public.teacher_subscriptions)
  and not exists (select 1 from public.zz_test_snapshot_teachers z
                   left join public.teacher_subscriptions t on t.teacher_id = z.teacher_id where t.teacher_id is null),
  'Nenhuma conta de professor criada ou removida pelas migrations');
select pg_temp.expect(not exists (
  select 1 from public.zz_test_snapshot_teachers z join public.teacher_subscriptions t using (teacher_id)
   where not z.backfill_eligible and to_jsonb(t) is distinct from z.row_before),
  'Contas não elegíveis (existente, Pro manual, super_admin, sem assinatura, teste vencido, paga) permanecem idênticas');
select pg_temp.expect((select array_agg(teacher_id order by teacher_id) from public.zz_test_snapshot_teachers where backfill_eligible)
    = array[pg_temp.u('d1')::uuid],
  'Elegível ao backfill: somente a conta com teste grátis de produção vigente (t)');
select pg_temp.expect(not exists (
  select 1 from public.zz_test_snapshot_teachers z join public.teacher_subscriptions t using (teacher_id)
   where z.backfill_eligible
     and not (t.plan = 'pro' and t.access_source = 'paid' and t.upgrade_acknowledged_at is not null
              and t.upgrade_source = 'purchase' and t.upgraded_to_plan = 'pro'
              and (to_jsonb(t) - array['plan','access_source','updated_at','free_since','upgraded_at','upgrade_source','upgraded_to_plan','upgrade_free_seconds','upgrade_student_count','upgrade_acknowledged_at'])
                = (z.row_before - array['plan','access_source','updated_at','free_since','upgraded_at','upgrade_source','upgraded_to_plan','upgrade_free_seconds','upgrade_student_count','upgrade_acknowledged_at']))),
  'Conta elegível recebeu Pro (plan pro, access_source paid, registro de upgrade já reconhecido); demais campos intactos');
select pg_temp.expect(public.teacher_has_pro_access(pg_temp.u('d1')::uuid)
  and public.teacher_has_pro_access(pg_temp.u('b1')::uuid) and public.teacher_has_pro_access(pg_temp.u('11')::uuid)
  and not public.teacher_has_pro_access(pg_temp.u('a1')::uuid) and not public.teacher_has_pro_access(pg_temp.u('e1')::uuid)
  and not public.teacher_has_pro_access(pg_temp.u('f1')::uuid),
  'Pro efetivo: teste vigente, Pro manual e paga sim; existente free, sem assinatura e teste vencido não');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e1'),
    $$update public.teacher_subscriptions set plan = 'pro', access_source = 'paid' where teacher_id = auth.uid()$$) <> 'ok'
  or (select plan = 'free' from public.teacher_subscriptions where teacher_id = pg_temp.u('e1')::uuid),
  'Professor não concede Pro a si mesmo');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e1'),
    $$select public.billing_teacher_access('00000000-0000-0000-0000-0000000000d1'::uuid, now())$$) like '42501:%'
  and pg_temp.run_as('authenticated', pg_temp.u('e1'),
    $$select public.apply_plan_purchase(auth.uid(), 'pro')$$) like '42501:%'
  and pg_temp.run_as('anon', null, $$select public.billing_trial_access('trialing', null, now() + interval '1 day', null, now())$$) like '42501:%',
  'Isolamento: professor não lê o acesso de outro nem chama a concessão; anon sem acesso à regra do teste');
select pg_temp.expect((select enforce_write_block = false from public.billing_settings), 'Interruptor criado desligado (FALSE)');
select pg_temp.expect(pg_temp.gate('a1') = 'ok' and pg_temp.gate('b1') = 'ok' and pg_temp.gate('c1') = 'ok'
  and pg_temp.gate('d1') = 'trial' and pg_temp.gate('11') = 'ok'
  and pg_temp.gate('e1') = 'subscription_required' and pg_temp.gate('f1') = 'subscription_required',
  'Portões das contas de teste: existente/Pro manual/super_admin/paga = ok, teste = trial, x e y = subscription_required');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e1'),
  $$insert into public.students (name) values ('x livre')$$) = 'ok', 'Interruptor desligado: conta sem assinatura grava normalmente');
select pg_temp.expect((select count(*) = 3 and bool_and(tgtype & 1 = 0 and tgtype & 2 = 0 and tgoldtable is not distinct from case when tgname = 'bloom_write_gate_ins' then null else 'bloom_old' end)
    from pg_trigger where tgname like 'bloom_write_gate%' and tgrelid = 'public.students'::regclass),
  'Três gatilhos AFTER por comando com tabelas de transição; reaplicar não duplica');
select pg_temp.expect(not exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
  where t.tgname like 'bloom_write_gate%' and c.relname = any (public.bloom_write_gate_exempt_tables())),
  'Tabelas isentas (profiles, cobrança...) sem gatilho');
select pg_temp.expect(not exists (select 1 from public.bloom_write_gate_unclassified()),
  'Classificação completa: toda tabela de public está protegida ou isenta (inclui as tabelas reais da cadeia de migrations)');
select pg_temp.expect((select count(*) from public.bloom_write_gate_status() where status = 'protegida') >= 5,
  'Tabelas reais do projeto (planos, cobrança, Biblioteca, Placement...) recebem proteção: '
  || (select count(*) from public.bloom_write_gate_status() where status = 'protegida') || ' protegidas, '
  || (select count(*) from public.bloom_write_gate_status() where status = 'isenta') || ' isentas');
select pg_temp.expect(not exists (select 1 from pg_trigger where tgrelid = 'public.zz_extension_table'::regclass and not tgisinternal)
  and not exists (select 1 from public.bloom_write_gate_status() where table_name = 'zz_extension_table'),
  'Tabela de extensão ignorada (sem gatilho e fora da classificação)');
select pg_temp.expect(pg_temp.run_internal($$select public.bloom_write_gate_protect('public.zz_extension_table')$$) like '%pertence a uma extensão%',
  'bloom_write_gate_protect recusa tabela de extensão');
select pg_temp.expect(pg_temp.run_internal($$select public.bloom_write_gate_protect('public.profiles')$$) like '%está isenta%',
  'bloom_write_gate_protect recusa tabela isenta');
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
  and not pg_temp.allowed_as('authenticated', pg_temp.u('e1')) and pg_temp.allowed_as('authenticated', pg_temp.u('a1')),
  'app_write_allowed() disponível ao app: FALSE para a conta bloqueada, TRUE para a ativa');

\echo '--- Só gravações reais são bloqueadas; a exceção desfaz tudo'
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e1'), $$update public.students set name = 'x' where name = 'não existe'$$) = 'ok',
  'UPDATE que não altera nenhuma linha passa');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e1'), $$delete from public.students where name = 'não existe'$$) = 'ok',
  'DELETE que não remove nenhuma linha passa');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e1'),
  $$insert into public.students (id, teacher_id, name) select id, teacher_id, name from public.students where teacher_id = auth.uid()
    on conflict (id) do nothing$$) = 'ok', 'INSERT ... ON CONFLICT DO NOTHING sobre registros existentes passa');
select pg_temp.expect(pg_temp.blocked(pg_temp.run_as('authenticated', pg_temp.u('e1'),
  $$insert into public.students (teacher_id, name) values (auth.uid(), 'novo') on conflict (id) do nothing$$)),
  'INSERT ... ON CONFLICT DO NOTHING que insere de fato é bloqueado');
select pg_temp.expect(pg_temp.blocked(pg_temp.run_as('authenticated', pg_temp.u('e1'),
  $$insert into public.students (id, teacher_id, name) select id, teacher_id, 'upsert' from public.students where teacher_id = auth.uid()
    on conflict (id) do update set name = excluded.name$$)), 'UPSERT que atualiza é bloqueado');
select pg_temp.expect(pg_temp.blocked(pg_temp.run_as('authenticated', pg_temp.u('e1'),
  $$insert into public.students (teacher_id, name) values (auth.uid(), 'upsert novo') on conflict (id) do update set name = excluded.name$$)),
  'UPSERT que insere é bloqueado');
select pg_temp.expect(pg_temp.blocked(pg_temp.run_as('authenticated', pg_temp.u('e1'),
  $$insert into public.students (teacher_id, name) select auth.uid(), 'lote ' || g from generate_series(1, 2) g$$)),
  'Inserção em lote bloqueada');
select pg_temp.expect(pg_temp.blocked(pg_temp.run_as('authenticated', pg_temp.u('e1'), $$select public.test_definer_profile_and_student('mudei')$$)),
  'RPC que grava em tabela isenta e protegida é bloqueada');
select pg_temp.expect((select full_name is distinct from 'mudei' from public.profiles where id = pg_temp.u('e1')::uuid)
  and not exists (select 1 from public.students where name = 'mudei'), '... e tudo foi desfeito, inclusive a parte na tabela isenta');
insert into public.bloom_write_gate_exemptions (table_name, reason) values ('zz_exempt_parent', 'teste: pai isento');
do $$ begin execute 'drop trigger bloom_write_gate_ins on public.zz_exempt_parent';
  execute 'drop trigger bloom_write_gate_upd on public.zz_exempt_parent'; execute 'drop trigger bloom_write_gate_del on public.zz_exempt_parent'; end $$;
select pg_temp.expect(pg_temp.blocked(pg_temp.run_as('authenticated', pg_temp.u('e1'),
  $$delete from public.zz_exempt_parent where id = 1$$)),
  'Cascata a partir de tabela isenta que atinge tabela protegida é bloqueada');
select pg_temp.expect(exists (select 1 from public.zz_exempt_parent where id = 1)
  and exists (select 1 from public.zz_exempt_child where parent_id = 1), '... e totalmente revertida (pai isento e filho intactos)');
select pg_temp.expect(pg_temp.blocked(pg_temp.run_as('authenticated', pg_temp.u('e1'),
  $$delete from public.students where name = 'Aluno X'$$)),
  'DELETE com cascata (aluno → anotações) bloqueado');
select pg_temp.expect(exists (select 1 from public.zz_student_notes n join public.students s on s.id = n.student_id where s.name = 'Aluno X'),
  '... aluno e anotações intactos');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('a1'), $$delete from public.students where name = 'Aluno A'$$) = 'ok',
  'Conta ativa apaga com cascata normalmente');
select pg_temp.expect(not exists (select 1 from public.students where name = 'Aluno A')
  and (select count(*) = 1 from public.zz_student_notes), 'Cascata da conta ativa removeu aluno e anotações');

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
select pg_temp.expect(pg_temp.run_internal($$insert into public.students (teacher_id, name) values ('00000000-0000-0000-0000-0000000000f1', 'cron')$$) = 'ok',
  'Chamada interna sem JWT (pg_cron, SQL Editor) grava');
select pg_temp.expect(pg_temp.allowed_as('service_role', null) and not pg_temp.allowed_as('anon', null)
  and not pg_temp.allowed_as('authenticated', null),
  'Origem diferenciada: service_role permitido; anon e authenticated sem usuário bloqueados (não basta auth.uid() nulo)');

\echo '--- anon com o interruptor ligado'
select pg_temp.expect(pg_temp.blocked(pg_temp.run_as('anon', null, $$insert into public.public_signups (email) values ('lead')$$)),
  'anon não grava em tabela protegida, mesmo com política que permitiria');
select pg_temp.expect(pg_temp.blocked(pg_temp.run_as('anon', null,
  $$select public.test_anon_definer_add_student('00000000-0000-0000-0000-0000000000b1', 'via anon')$$)),
  'RPC SECURITY DEFINER anônima não serve para contornar o bloqueio');
select pg_temp.expect(not exists (select 1 from public.students where name = 'via anon'), '... e não deixou nenhuma linha');
select pg_temp.expect(pg_temp.run_as('anon', null, $$insert into public.students (teacher_id, name) values ('00000000-0000-0000-0000-0000000000e1', 'anon')$$) like '42501:permission denied%',
  'anon sem grant continua sem acesso (o bloqueio não abre nada)');
insert into public.bloom_write_gate_exemptions (table_name, reason) values ('public_signups', 'teste: formulário público');
do $$ begin execute 'drop trigger bloom_write_gate_ins on public.public_signups';
  execute 'drop trigger bloom_write_gate_upd on public.public_signups'; execute 'drop trigger bloom_write_gate_del on public.public_signups'; end $$;
select pg_temp.expect(pg_temp.run_as('anon', null, $$insert into public.public_signups (email) values ('lead')$$) = 'ok',
  'Escrita pública só com isenção explícita (e segue limitada pela RLS)');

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
select pg_temp.expect(pg_temp.run_as('anon', null,
  $$select public.test_anon_definer_add_student('00000000-0000-0000-0000-0000000000b1', 'anon livre')$$) = 'ok'
  and pg_temp.allowed_as('anon', null), 'Interruptor desligado: anon volta ao comportamento atual');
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

\echo '--- Tabela nova sem proteção é detectada'
create table public.zz_tabela_nova (id int);
select pg_temp.expect((select status = 'SEM_CLASSIFICACAO' from public.bloom_write_gate_unclassified() where table_name = 'zz_tabela_nova'),
  'Tabela criada depois da migration aparece como SEM_CLASSIFICACAO');
select public.bloom_write_gate_protect('public.zz_tabela_nova');
select pg_temp.expect(not exists (select 1 from public.bloom_write_gate_unclassified()), 'bloom_write_gate_protect classifica a tabela nova');
drop trigger bloom_write_gate_upd on public.zz_tabela_nova;
select pg_temp.expect((select status = 'PROTECAO_PARCIAL' from public.bloom_write_gate_unclassified() where table_name = 'zz_tabela_nova'),
  'Gatilho removido por engano é detectado (PROTECAO_PARCIAL)');
select public.bloom_write_gate_protect('public.zz_tabela_nova');

\echo '--- Desempenho: o gatilho roda uma vez por comando'
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b1'),
  $$insert into public.students (name) select 'massa ' || g from generate_series(1, 200) g$$) = 'ok'
  and (select bool_and(tgtype & 1 = 0) from pg_trigger where tgname like 'bloom_write_gate%' and tgrelid = 'public.students'::regclass),
  'Gatilho FOR EACH STATEMENT (inserção de 200 linhas = 1 verificação)');
select pg_temp.enforce(false);
