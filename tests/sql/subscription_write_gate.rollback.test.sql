-- ============================================================================
-- TESTES LOCAIS — rollback completo do bloqueio de gravações (20261207120000)
-- Rode com tests/sql/subscription_write_gate.run.sh (depois do arquivo de rollback, 2x).
-- ============================================================================
\set QUIET on
\pset tuples_only on
\pset format unaligned

create function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
create function pg_temp.run_as(p_uid text, p_sql text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  execute p_sql;
  perform set_config('role', 'none', true);
  return 'ok';
exception when others then
  return sqlstate || ':' || sqlerrm;
end $$;

\echo '--- Rollback completo'
select pg_temp.expect(not exists (select 1 from pg_trigger where tgname = 'bloom_write_gate'), 'Nenhum gatilho bloom_write_gate restante');
select pg_temp.expect(not exists (select 1 from pg_policies where policyname like 'bloom_write_gate_%'), 'Políticas do Storage removidas');
select pg_temp.expect(exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'existing_restrictive_insert'),
  'Política RESTRICTIVE pré-existente preservada');
select pg_temp.expect(not exists (select 1 from pg_proc where proname in
  ('app_write_allowed', 'bloom_write_gate_guard', 'bloom_write_gate_bucket', 'bloom_write_gate_exempt_tables')), 'Funções da etapa removidas');
select pg_temp.expect(not exists (select 1 from information_schema.columns where table_schema = 'public'
  and table_name = 'billing_settings' and column_name = 'enforce_write_block'), 'Coluna enforce_write_block removida');
select pg_temp.expect(pg_temp.run_as('00000000-0000-0000-0000-000000000011',
  $$insert into public.students (name) values ('pós-rollback')$$) = 'ok', 'Conta antes bloqueada volta a gravar');
select pg_temp.expect((select count(*) from public.teacher_subscriptions) = 7 and exists (select 1 from public.billing_settings),
  'Contas e configuração de cobrança intactas');
