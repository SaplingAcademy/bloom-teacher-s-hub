-- ============================================================================
-- TESTES LOCAIS — Declaração única sobre alunos menores (20261226120000)
-- NUNCA executar no Supabase de produção. Rode com tests/sql/legal_minors_declaration.run.sh.
-- e0 conta antiga (seed); a1..a5 contas criadas depois da exigência (a3 aluno).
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
create function pg_temp.accepted(p uuid) returns bigint language sql as $$
  select count(*) from public.legal_acceptances where user_id = p $$;


create function pg_temp.status(p uuid) returns jsonb language sql as $$
  select pg_temp.run_as('authenticated', p, 'select public.my_legal_status()::text')::jsonb $$;
create function pg_temp.accept(p uuid, p_terms text, p_minors text) returns text language sql as $$
  select pg_temp.run_as('authenticated', p, format('select public.accept_legal_documents(%L, ''2026-12-08'', ''app'', %L)::text', p_terms, p_minors)) $$;

\o /dev/null
-- m1 cadastro com declaração, m2 cadastro com aceite antigo (sem declaração), m3 aluno
insert into auth.users (id, raw_user_meta_data, raw_app_meta_data) values
  (pg_temp.u('a1'), '{"bloom_legal": {"accepted": true, "terms_version": "2026-12-11", "privacy_version": "2026-12-08", "minors_declaration_version": "2026-12-11"}}', '{"provider": "email"}'),
  (pg_temp.u('a2'), '{"bloom_legal": {"accepted": true, "terms_version": "2026-12-11", "privacy_version": "2026-12-08"}}', '{"provider": "email"}'),
  (pg_temp.u('a3'), '{}', '{"provider": "email", "bloom_account": "student"}'),
  (pg_temp.u('a4'), '{"bloom_legal": {"accepted": true, "terms_version": "2026-12-11", "privacy_version": "2026-12-08", "minors_declaration_version": "1999-01-01"}}', '{"provider": "email"}');
insert into public.profiles (id) values (pg_temp.u('a1')), (pg_temp.u('a2')), (pg_temp.u('a4'));
\o

\echo '--- 1. Versões e estado'
select pg_temp.expect((select terms_version = '2026-12-11' and minors_declaration_version = '2026-12-11' from public.legal_settings),
  'Termos 2026-12-11 e declaração 2026-12-11 vigentes');
select pg_temp.expect(pg_temp.status(pg_temp.u('e0')) @> '{"required": false, "minors_required": true, "minors_accepted": false}',
  'Professor antigo: declaração pendente (uma vez), Termos continuam não exigidos');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('a3'), 'select public.my_legal_status()::text')::jsonb @> '{"minors_required": false}',
  'Conta de aluno: declaração nunca exigida');

\echo '--- 2. Cadastro por e-mail'
select pg_temp.expect((select minors_declaration_version = '2026-12-11' and minors_declaration_accepted_at > now() - interval '1 minute' and source = 'signup'
  from public.legal_acceptances where user_id = pg_temp.u('a1')) and pg_temp.status(pg_temp.u('a1')) @> '{"accepted": true, "minors_accepted": true}',
  'Cadastro com a caixa: Termos e declaração registrados juntos (data do servidor)');
select pg_temp.expect(pg_temp.status(pg_temp.u('a2')) @> '{"accepted": true, "minors_accepted": false}',
  'Cadastro sem a versão da declaração: só os Termos (declaração pedida no 1º acesso)');
select pg_temp.expect(pg_temp.status(pg_temp.u('a4')) @> '{"accepted": true, "minors_accepted": false}',
  'Versão da declaração falsificada no navegador: não registrada');

\echo '--- 3. Trava do onboarding'
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('a2'), 'update public.profiles set onboarding_completed = true where id = auth.uid() returning ''x''') like '42501:LEGAL_ACCEPTANCE_REQUIRED%',
  'Conta nova sem declaração: não conclui o onboarding');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('a1'), 'update public.profiles set onboarding_completed = true where id = auth.uid() returning ''x''') = 'x',
  'Conta nova com declaração: onboarding concluído');

\echo '--- 4. Aceite único no app'
select pg_temp.expect(pg_temp.accept(pg_temp.u('e0'), '2026-12-11', '1999-01-01') like '22023:LEGAL_VERSION_MISMATCH%',
  'Versão da declaração diferente da vigente: recusada');
create temp table e0_acc as select pg_temp.accept(pg_temp.u('e0'), '2026-12-11', '2026-12-11')::jsonb as r;
select pg_temp.expect((select r from e0_acc) @> '{"accepted": true, "minors_accepted": true}'
  and pg_temp.status(pg_temp.u('e0')) @> '{"minors_accepted": true}', 'Professor antigo: declaração aceita');
create temp table first_at as select minors_declaration_accepted_at as at from public.legal_acceptances where user_id = pg_temp.u('e0');
create temp table e0_again as select pg_temp.accept(pg_temp.u('e0'), '2026-12-11', '2026-12-11')::jsonb as r;
select pg_temp.expect((select r from e0_again) @> '{"minors_accepted": true}'
  and (select count(*) from public.legal_acceptances where user_id = pg_temp.u('e0')) = 1
  and (select minors_declaration_accepted_at from public.legal_acceptances where user_id = pg_temp.u('e0')) = (select at from first_at),
  'Repetição: idempotente, data original preservada');
create temp table a2_acc as select pg_temp.accept(pg_temp.u('a2'), '2026-12-11', '2026-12-11')::jsonb as r;
select pg_temp.expect((select r from a2_acc) @> '{"minors_accepted": true}'
  and (select count(*) from public.legal_acceptances where user_id = pg_temp.u('a2')) = 1,
  'Conta com Termos já aceitos: declaração gravada na mesma linha de auditoria');
select pg_temp.expect(pg_temp.accept(pg_temp.u('a4'), '2026-12-11', null)::jsonb @> '{"accepted": true, "minors_accepted": false}',
  'Sem a versão da declaração: só os Termos (a declaração nunca é presumida)');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('a3'), 'select public.accept_legal_documents(''2026-12-11'', ''2026-12-08'', ''app'', ''2026-12-11'')::text') like '42501:LEGAL_NOT_TEACHER%',
  'Conta de aluno não registra a declaração');

\echo '--- 5. Segurança'
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('a4'), 'update public.legal_acceptances set minors_declaration_version = ''2026-12-11'', minors_declaration_accepted_at = now() returning ''x''') like '42501%',
  'Cliente não grava a declaração diretamente');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('a4'), 'select public.legal_has_minors_declaration(auth.uid())::text') like '42501%',
  'Função interna fechada para clientes');
select pg_temp.expect(pg_temp.run_as('anon', null, 'select public.accept_legal_documents(''2026-12-11'', ''2026-12-08'', ''app'', ''2026-12-11'')::text') like '42501%',
  'Anônimo não aceita');

\echo '--- 6. Nova versão dos Termos não reapresenta a declaração'
update public.legal_settings set terms_version = '2027-01-01', updated_at = now();
select pg_temp.expect(pg_temp.status(pg_temp.u('a1')) @> '{"accepted": false, "minors_accepted": true}'
  and pg_temp.status(pg_temp.u('e0')) @> '{"minors_accepted": true}',
  'Termos novos: novo aceite dos Termos exigido; declaração continua válida');
create temp table a1_new as select pg_temp.accept(pg_temp.u('a1'), '2027-01-01', null)::jsonb as r;
select pg_temp.expect((select r from a1_new) @> '{"accepted": true, "minors_accepted": true}'
  and (select count(*) from public.legal_acceptances where user_id = pg_temp.u('a1')) = 2
  and (select count(*) from public.legal_acceptances where user_id = pg_temp.u('a1') and minors_declaration_version = '2026-12-11') = 1,
  'Aceite dos Termos novos separado; registro da declaração preservado');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('a1'), 'update public.profiles set onboarding_completed = false where id = auth.uid() returning ''x''') = 'x'
  and pg_temp.run_as('authenticated', pg_temp.u('a1'), 'update public.profiles set onboarding_completed = true where id = auth.uid() returning ''x''') = 'x',
  'Trava do onboarding aceita a declaração de uma versão anterior dos Termos');
update public.legal_settings set terms_version = '2026-12-11', updated_at = now();

\echo '--- 7. Bloqueio de gravações ligado (local)'
update public.billing_settings set enforce_write_block = true;
insert into auth.users (id, created_at) values (pg_temp.u('a5'), now() - interval '40 days');
select pg_temp.expect(pg_temp.accept(pg_temp.u('a5'), '2026-12-11', '2026-12-11')::jsonb @> '{"minors_accepted": true}',
  'Declaração registrada mesmo com o bloqueio de gravações ligado');
update public.billing_settings set enforce_write_block = false;
