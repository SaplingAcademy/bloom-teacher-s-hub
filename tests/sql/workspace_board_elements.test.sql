-- ============================================================================
-- TESTES LOCAIS — Quadro branco: elementos (20261227120000)
-- NUNCA executar no Supabase de produção. Rode com tests/sql/workspace_board_elements.run.sh.
-- b1 dono do projeto, b2 participante aceito, b3 sem acesso.
-- ============================================================================
\set QUIET on
set client_min_messages = warning;
\pset tuples_only on
\pset format unaligned

create function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
create function pg_temp.u(p text) returns uuid language sql as $$
  select ('00000000-0000-0000-0000-0000000000' || p)::uuid $$;
create function pg_temp.run_as(p_role text, p_uid uuid, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', p_role)::text, true);
  perform set_config('role', p_role, true);
  execute p_sql into v;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return coalesce(v, 'ok');
exception when others then
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return sqlstate || ':' || sqlerrm;
end $$;

\echo '--- 1. Meu Mural (pessoal)'
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b1'),
  'insert into public.workspace_board_elements (id, user_id, kind, data) values (''10000000-0000-0000-0000-000000000001'', auth.uid(), ''stroke'', ''{"points":[0,0,10,10]}'') returning ''x''') = 'x',
  'Dono cria um traço no próprio mural');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b1'), 'select count(*)::text from public.workspace_board_elements') = '1',
  'Dono lê o próprio mural');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b2'), 'select count(*)::text from public.workspace_board_elements') = '0',
  'Outro professor não vê o mural pessoal');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b2'),
  'update public.workspace_board_elements set z = 9 returning ''x''') = 'ok',
  'Outro professor não edita o mural pessoal (nenhuma linha)');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b2'),
  'insert into public.workspace_board_elements (user_id, kind) values (''00000000-0000-0000-0000-0000000000b1'', ''text'') returning ''x''') like '42501%',
  'Ninguém cria elemento em nome de outro autor');

\echo '--- 2. Quadro de projeto'
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b1'),
  'insert into public.workspace_board_elements (id, user_id, project_id, kind, data) values (''10000000-0000-0000-0000-000000000002'', auth.uid(), ''00000000-0000-0000-0000-00000000f001'', ''widget'', ''{"widget":"score"}'') returning ''x''') = 'x',
  'Dono cria um placar no quadro do projeto');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b2'),
  'update public.workspace_board_elements set data = ''{"widget":"score","teams":[{"name":"A","score":3}]}'' where id = ''10000000-0000-0000-0000-000000000002'' returning ''x''') = 'x',
  'Participante edita qualquer elemento do projeto ativo');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b3'), 'select count(*)::text from public.workspace_board_elements') = '0',
  'Sem acesso ao projeto: não vê o quadro');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b2'),
  'update public.workspace_board_elements set project_id = null where id = ''10000000-0000-0000-0000-000000000002'' returning ''x''') like '%BOARD_ELEMENT_SCOPE_LOCKED%'
  or pg_temp.run_as('authenticated', pg_temp.u('b2'),
  'update public.workspace_board_elements set project_id = null where id = ''10000000-0000-0000-0000-000000000002'' returning ''x''') like '42501%',
  'Quadro do elemento não pode ser trocado');

\echo '--- 3. Projeto arquivado: só leitura'
insert into public.workspace_board_elements (id, user_id, project_id, kind) values
  ('10000000-0000-0000-0000-000000000003', pg_temp.u('b1'), '00000000-0000-0000-0000-00000000f002', 'text');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b2'),
  'select count(*)::text from public.workspace_board_elements where project_id = ''00000000-0000-0000-0000-00000000f002''') = '1',
  'Participante ainda lê o quadro arquivado');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b1'),
  'delete from public.workspace_board_elements where id = ''10000000-0000-0000-0000-000000000003'' returning ''x''') = 'ok',
  'Nem o dono apaga elementos de projeto arquivado');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b1'),
  'insert into public.workspace_board_elements (user_id, project_id, kind) values (auth.uid(), ''00000000-0000-0000-0000-00000000f002'', ''text'') returning ''x''') like '42501%',
  'Projeto arquivado não recebe elementos novos');

\echo '--- 4. Limites e classificação'
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b1'),
  'insert into public.workspace_board_elements (user_id, kind) values (auth.uid(), ''video'') returning ''x''') like '23514%',
  'Tipo desconhecido recusado');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('b1'),
  format('insert into public.workspace_board_elements (user_id, kind, data) values (auth.uid(), ''image'', %L) returning ''x''',
         jsonb_build_object('src', repeat('a', 1600000))::text)) like '23514%',
  'Imagem acima do limite recusada');
select pg_temp.expect(pg_temp.run_as('anon', null, 'select count(*)::text from public.workspace_board_elements') like '42501%',
  'Anônimo sem acesso');
select pg_temp.expect(not exists (select 1 from public.bloom_write_gate_unclassified() u where u::text like '(workspace_board_elements,%'), 'Tabela classificada no bloqueio de gravações');
select pg_temp.expect((select status = 'ok' from public.bloom_student_isolation_status() where table_name = 'workspace_board_elements'), 'Isolamento do Bloom Student ok');
select pg_temp.expect((select count(*) = 3 from pg_trigger where tgrelid = 'public.workspace_board_elements'::regclass
  and tgname in ('bloom_write_gate_ins', 'bloom_write_gate_upd', 'bloom_write_gate_del'))
  and exists (select 1 from pg_trigger where tgrelid = 'public.workspace_board_elements'::regclass and tgname = 'bloom_student_write_block'),
  'Gatilhos do bloqueio por assinatura e barreira do Bloom Student instalados');
