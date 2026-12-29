-- ============================================================================
-- TESTES LOCAIS — limite e precisão da meta mensal do onboarding (20270102120000)
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Rodado por tests/sql/onboarding_monthly_goal_limit.run.sh DEPOIS das suítes de 20261213120000
-- e 20261230120000 (mesmo banco, bloqueio de gravações ligado).
-- Contas criadas aqui: da nova sem assinatura (só a configuração inicial), db antiga (grava).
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
begin
  perform set_config('request.jwt.claims',
    case when p_uid is null then json_build_object('role', p_role)::text
         else json_build_object('sub', p_uid, 'role', p_role)::text end, true);
  perform set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
  perform set_config('role', p_role, true);
  execute p_sql;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return 'ok';
exception when others then
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return sqlstate || ':' || sqlerrm;
end $$;
create function pg_temp.goal(p text, p_goal text) returns text language sql as $$
  select pg_temp.run_as('authenticated', pg_temp.u(p),
    format('select public.bloom_onboarding_initial_setup(''[]''::jsonb, %s, ''[]''::jsonb)', p_goal)) $$;
create function pg_temp.target(p text) returns numeric language sql as $$
  select target_value from public.business_goals where teacher_id = pg_temp.u(p) and metric_name = 'monthly_revenue' $$;

\o /dev/null
insert into auth.users (id) select pg_temp.u(x) from unnest(array['da','db']) x;
update public.billing_settings set require_subscription_for_new_accounts = false;
insert into public.profiles (id) values (pg_temp.u('db'));
update public.billing_settings set require_subscription_for_new_accounts = true;
insert into public.profiles (id) values (pg_temp.u('da'));
create temp table before_goals as select id, target_value from public.business_goals;
update public.billing_settings set enforce_write_block = true;
\o

\echo '--- 1. Valores recusados (nada é gravado)'
select pg_temp.expect(pg_temp.goal('db', '10000000') = '22023:INVALID_MONTHLY_GOAL', 'Acima de R$ 9.999.999,99 é recusado');
select pg_temp.expect(pg_temp.goal('db', '9999999.991') = '22023:INVALID_MONTHLY_GOAL', 'Mais de 2 casas decimais é recusado (sem arredondar em silêncio)');
select pg_temp.expect(pg_temp.goal('db', '10.005') = '22023:INVALID_MONTHLY_GOAL', '10,005 é recusado');
select pg_temp.expect(pg_temp.goal('db', '-500') = '22023:INVALID_MONTHLY_GOAL' and pg_temp.goal('db', '0') = '22023:INVALID_MONTHLY_GOAL',
  'Negativo e zero continuam recusados');
select pg_temp.expect(pg_temp.goal('db', '0.01') = '22023:INVALID_MONTHLY_GOAL' and pg_temp.goal('db', '0.99') = '22023:INVALID_MONTHLY_GOAL'
  and pg_temp.goal('db', '0.5') = '22023:INVALID_MONTHLY_GOAL',
  'Abaixo de R$ 1,00 é recusado (nunca arredondado para 1)');
select pg_temp.expect(pg_temp.target('db') is null and pg_temp.target('da') is null, 'Recusas não gravam meta');

\echo '--- 2. Valores aceitos'
select pg_temp.expect(pg_temp.goal('db', '10000') = 'ok' and pg_temp.target('db') = 10000,
  '10000 grava exatamente dez mil reais');
select pg_temp.expect(pg_temp.goal('db', '1') = 'ok' and pg_temp.target('db') = 1,
  'O mínimo exato R$ 1,00 é aceito');
select pg_temp.expect(pg_temp.goal('db', '1.01') = 'ok' and pg_temp.target('db') = 1.01,
  'R$ 1,01 é gravado exatamente como enviado');
select pg_temp.expect(pg_temp.goal('db', '9999999.99') = 'ok' and pg_temp.target('db') = 9999999.99
  and (select count(*) from public.business_goals where teacher_id = pg_temp.u('db')) = 1,
  'O limite exato R$ 9.999.999,99 é aceito; continua uma única meta por professor');
select pg_temp.expect(pg_temp.goal('db', 'null') = 'ok' and pg_temp.target('db') = 9999999.99,
  'Meta pulada (NULL) não grava nem apaga nada');

\echo '--- 3. Conta sem assinatura (só a primeira configuração)'
select pg_temp.expect(pg_temp.goal('da', '12000000') = '22023:INVALID_MONTHLY_GOAL' and pg_temp.target('da') is null,
  'Sem assinatura: valor acima do limite também é recusado');
select pg_temp.expect(pg_temp.goal('da', '12000.5') = 'ok' and pg_temp.target('da') = 12000.5,
  'Sem assinatura: primeira meta válida gravada');
select pg_temp.expect(pg_temp.goal('da', '15000') = 'ok' and pg_temp.target('da') = 12000.5,
  'Sem assinatura: chamada repetida não altera a meta');

\echo '--- 4. Permissões e dados existentes'
select pg_temp.expect(pg_temp.run_as('anon', null,
  $$select public.bloom_onboarding_initial_setup('[]'::jsonb, 100, '[]'::jsonb)$$) like '42501:%', 'anon não executa o RPC');
select pg_temp.expect(not exists (select 1 from before_goals b join public.business_goals g using (id)
     where g.target_value is distinct from b.target_value)
  and (select count(*) from before_goals) = (select count(*) from public.business_goals g where g.id in (select id from before_goals)),
  'Metas existentes intactas');
select pg_temp.expect(not exists (select 1 from public.bloom_onboarding_setup_passes), 'Nenhuma permissão de onboarding pendente');
