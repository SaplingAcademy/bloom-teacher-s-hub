-- ============================================================================
-- TESTES LOCAIS — Aceite dos documentos legais (20261216120000)
-- NUNCA executar no Supabase de produção. Rode com tests/sql/legal_acceptance.run.sh.
-- e0 conta antiga, e1 cadastro com aceite, e2 cadastro sem aceite, e3 versões falsas,
-- e4 Google, e5 convite, e6 aluno (Bloom Student).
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

\o /dev/null
-- simula o GoTrue: signUp por e-mail com as versões declaradas, Google, convite e aluno
insert into auth.users (id, raw_user_meta_data, raw_app_meta_data) values
  (pg_temp.u('e1'), '{"bloom_legal": {"accepted": true, "terms_version": "2026-12-08", "privacy_version": "2026-12-08"}}', '{"provider": "email"}'),
  (pg_temp.u('e2'), '{}', '{"provider": "email"}'),
  (pg_temp.u('e3'), '{"bloom_legal": {"accepted": true, "terms_version": "1999-01-01", "privacy_version": "2026-12-08", "accepted_at": "2000-01-01"}}', '{"provider": "email"}'),
  (pg_temp.u('e4'), '{"full_name": "Prof Google"}', '{"provider": "google"}'),
  (pg_temp.u('e6'), '{"bloom_legal": {"accepted": true, "terms_version": "2026-12-08", "privacy_version": "2026-12-08"}}', '{"provider": "email", "bloom_account": "student"}');
insert into auth.users (id, invited_at, raw_app_meta_data) values (pg_temp.u('e5'), now(), '{"provider": "email"}');
insert into public.profiles (id) select pg_temp.u('e' || g) from generate_series(1, 5) g;
\o

\echo '--- 1. Cadastro por e-mail'
select pg_temp.expect(pg_temp.accepted(pg_temp.u('e1')) = 1
  and (select source = 'signup' and terms_version = '2026-12-08' and privacy_version = '2026-12-08'
              and accepted_at > now() - interval '1 minute' from public.legal_acceptances where user_id = pg_temp.u('e1')),
  'Cadastro com aceite: registro com usuário, versões e data do servidor');
select pg_temp.expect(pg_temp.accepted(pg_temp.u('e2')) = 0, 'Cadastro sem aceite: nada registrado');
select pg_temp.expect(pg_temp.accepted(pg_temp.u('e3')) = 0, 'Versão falsificada no navegador: recusada (e data enviada ignorada)');
select pg_temp.expect(pg_temp.accepted(pg_temp.u('e6')) = 0 and not public.legal_acceptance_required(pg_temp.u('e6')),
  'Conta de aluno (Bloom Student): sem exigência nem registro de professor');

\echo '--- 2. Exigência e contas antigas'
select pg_temp.expect(not public.legal_acceptance_required(pg_temp.u('e0')), 'Conta anterior à exigência: não afetada');
select pg_temp.expect(public.legal_acceptance_required(pg_temp.u('e2')) and public.legal_acceptance_required(pg_temp.u('e4'))
  and public.legal_acceptance_required(pg_temp.u('e5')), 'Contas novas (e-mail, Google, convite): exigem aceite');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e2'), 'select public.my_legal_status()::text')::jsonb
  @> '{"required": true, "accepted": false, "terms_version": "2026-12-08"}', 'Estado próprio: exigido e pendente');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e1'), 'select public.my_legal_status()::text')::jsonb
  @> '{"required": true, "accepted": true}', 'Cadastro com aceite: estado aceito');

\echo '--- 3. Trava do onboarding (servidor)'
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e2'), 'update public.profiles set onboarding_completed = true where id = auth.uid() returning ''x''') like '42501:LEGAL_ACCEPTANCE_REQUIRED%',
  'Sem aceite: concluir o onboarding é recusado');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e2'), 'insert into public.onboarding (teacher_id, answers) values (auth.uid(), ''{"status":"skipped"}'') returning ''x''') like '42501:LEGAL_ACCEPTANCE_REQUIRED%',
  'Sem aceite: pular o onboarding também é recusado (rota alternativa)');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e2'), 'insert into public.onboarding (teacher_id, answers) values (auth.uid(), ''{"status":"in_progress","step":2}'') returning ''x''') = 'x',
  'Sem aceite: respostas parciais continuam sendo salvas');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e1'), 'update public.profiles set onboarding_completed = true where id = auth.uid() returning ''x''') = 'x',
  'Com aceite: onboarding concluído normalmente');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e0'), 'update public.profiles set onboarding_completed = true where id = auth.uid() returning ''x''') = 'x',
  'Conta antiga: onboarding inalterado');
update public.profiles set onboarding_completed = true where id = pg_temp.u('e4');
select pg_temp.expect((select onboarding_completed from public.profiles where id = pg_temp.u('e4')),
  'Servidor/SQL Editor (sem papel de API) não é bloqueado');
update public.profiles set onboarding_completed = false where id = pg_temp.u('e4');

\echo '--- 4. Google e convite: aceite no 1º acesso'
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e4'), 'select public.accept_legal_documents(''2026-12-08'', ''2026-12-08'', ''oauth'')::text')::jsonb @> '{"accepted": true}',
  'Google: aceite aceito pelo servidor');
select pg_temp.expect((select source = 'oauth' from public.legal_acceptances where user_id = pg_temp.u('e4')), 'Google: aceite registrado (origem oauth)');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e5'), 'select public.accept_legal_documents(''2026-12-08'', ''2026-12-08'', ''invite'')::text')::jsonb @> '{"accepted": true}',
  'Convite: aceite registrado (origem invite)');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e4'), 'select public.accept_legal_documents(''2026-12-08'', ''2026-12-08'', ''oauth'')::text')::jsonb @> '{"accepted": true}'
  and pg_temp.accepted(pg_temp.u('e4')) = 1, 'Aceite repetido: idempotente');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e2'), 'select public.accept_legal_documents(''2025-01-01'', ''2026-12-08'', ''app'')::text') like '22023:LEGAL_VERSION_MISMATCH%',
  'Versão diferente da vigente: recusada');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e2'), 'select public.accept_legal_documents(''2026-12-08'', ''2026-12-08'', ''signup'')::text') like '22023:LEGAL_INVALID_SOURCE%',
  'Origem "signup" só pelo banco: recusada pelo cliente');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e6'), 'select public.accept_legal_documents(''2026-12-08'', ''2026-12-08'', ''app'')::text') like '42501:LEGAL_NOT_TEACHER%',
  'Conta de aluno não registra aceite de professor');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e4'), 'update public.profiles set onboarding_completed = true where id = auth.uid() returning ''x''') = 'x',
  'Depois do aceite o onboarding pode ser concluído');

\echo '--- 5. Segurança do registro'
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e2'), 'insert into public.legal_acceptances (user_id, terms_version, privacy_version, source, accepted_at) values (auth.uid(), ''2026-12-08'', ''2026-12-08'', ''app'', ''2000-01-01'') returning ''x''') like '42501%',
  'Cliente não grava aceite direto (nem com data falsa)');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e4'), 'update public.legal_acceptances set accepted_at = ''2000-01-01'' returning ''x''') like '42501%',
  'Cliente não altera aceite');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e4'), 'delete from public.legal_acceptances returning ''x''') like '42501%',
  'Cliente não apaga aceite');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e2'), 'select count(*)::text from public.legal_acceptances') = '0',
  'Isolamento: professor não vê aceites de outros');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e4'), 'select count(*)::text from public.legal_acceptances') = '1',
  'Professor lê só o próprio aceite');
select pg_temp.expect(pg_temp.run_as('anon', null, 'select public.my_legal_status()::text') like '42501%',
  'Anônimo não consulta estado');
select pg_temp.expect(pg_temp.run_as('anon', null, 'select terms_version from public.legal_settings') = '2026-12-08',
  'Versões vigentes legíveis antes do login (formulário de cadastro)');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e2'), 'update public.legal_settings set terms_version = ''x'' returning ''x''') like '42501%',
  'Cliente não altera versões vigentes');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e2'), 'select public.legal_acceptance_required(auth.uid())::text') like '42501%',
  'Funções internas fechadas para clientes');

\echo '--- 6. Nova versão dos documentos'
update public.legal_settings set terms_version = '2027-01-01', updated_at = now();
select pg_temp.expect(not public.legal_has_current_acceptance(pg_temp.u('e1')) and pg_temp.accepted(pg_temp.u('e1')) = 1,
  'Nova versão: aceite anterior preservado e novo aceite exigido');
update public.legal_settings set terms_version = '2026-12-08', updated_at = now();

\echo '--- 7. Bloqueio de gravações ligado (local)'
update public.billing_settings set enforce_write_block = true;
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e2'), 'select public.accept_legal_documents(''2026-12-08'', ''2026-12-08'', ''app'')::text')::jsonb @> '{"accepted": true}',
  'Aceite funciona mesmo com o bloqueio de gravações ligado');
update public.billing_settings set enforce_write_block = false;
