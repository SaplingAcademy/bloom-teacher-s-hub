-- ============================================================================
-- TESTES LOCAIS — formas de pagamento dos pacotes e Nº de aulas opcional (20261230120000)
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Rodado por tests/sql/package_methods_optional_lessons.run.sh DEPOIS de
-- onboarding_write_gate.test.sql (mesmo banco, bloqueio de gravações ligado).
-- Contas criadas aqui: ca nova sem assinatura (só a configuração inicial), cb antiga (grava).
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
create function pg_temp.setup(p text, p_packages jsonb) returns text language sql as $$
  select pg_temp.run_as('authenticated', pg_temp.u(p),
    format('select public.bloom_onboarding_initial_setup(%L::jsonb, null, ''[]''::jsonb)', p_packages)) $$;
create function pg_temp.pkg(p text, p_name text) returns public.packages language sql as $$
  select * from public.packages where teacher_id = pg_temp.u(p) and name = p_name order by created_at desc limit 1 $$;

\o /dev/null
insert into auth.users (id) select pg_temp.u(x) from unnest(array['ca','cb']) x;
update public.billing_settings set require_subscription_for_new_accounts = false;
insert into public.profiles (id) values (pg_temp.u('cb'));
update public.billing_settings set require_subscription_for_new_accounts = true;
insert into public.profiles (id) values (pg_temp.u('ca'));
create temp table before_pkgs as select id, lessons, method from public.packages;
-- A suíte anterior termina com o interruptor desligado: religado aqui (somente neste banco local).
update public.billing_settings set enforce_write_block = true;
\o

\echo '--- 1. Estrutura'
select pg_temp.expect((select is_nullable = 'YES' from information_schema.columns
  where table_schema = 'public' and table_name = 'packages' and column_name = 'lessons'),
  'packages.lessons era NOT NULL neste banco e passou a aceitar vazio');
select pg_temp.expect((select gate from public.billing_access_gate(pg_temp.u('ca'))) = 'subscription_required'
  and (select gate from public.billing_access_gate(pg_temp.u('cb'))) = 'ok',
  'ca nova sem assinatura (bloqueada); cb antiga (grava)');

\echo '--- 2. Onboarding sem assinatura: formas de pagamento e aulas vazias'
select pg_temp.expect(pg_temp.setup('ca', jsonb_build_array(
    jsonb_build_object('teacher_id', pg_temp.u('cb'), 'name', 'Curso livre', 'price', 900, 'lessons', null,
      'lesson_duration_minutes', 60, 'frequency', 'total', 'default_installment_count', 3,
      'billing_model', 'installment_total', 'method', 'PIX | Barter | Vale-presente'),
    jsonb_build_object('name', 'Mensal 8', 'price', 400, 'lessons', 8, 'frequency', 'Monthly'))) = 'ok',
  'RPC aceita pacote com várias formas e sem Nº de aulas');
select pg_temp.expect((select count(*) from public.packages where teacher_id = pg_temp.u('ca')) = 2
  and (select count(*) from public.packages where teacher_id = pg_temp.u('cb')) = 0,
  'teacher_id enviado é ignorado (pacotes ficam com o professor autenticado)');
select pg_temp.expect((pg_temp.pkg('ca', 'Curso livre')).method = 'PIX | Barter | Vale-presente'
  and (pg_temp.pkg('ca', 'Curso livre')).lessons is null,
  'Formas gravadas como enviadas; Nº de aulas vazio fica NULL (nem 0, nem o padrão)');
select pg_temp.expect((pg_temp.pkg('ca', 'Mensal 8')).method = 'Pix' and (pg_temp.pkg('ca', 'Mensal 8')).lessons = 8,
  'Sem method enviado: Pix, como antes; Nº de aulas informado é mantido');
select pg_temp.expect(pg_temp.setup('ca', jsonb_build_array(jsonb_build_object('name', 'Repetido', 'price', 1, 'method', 'Cash'))) = 'ok'
  and (select count(*) from public.packages where teacher_id = pg_temp.u('ca')) = 2,
  'Sem assinatura: só a primeira configuração (chamada repetida não grava pacotes)');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('ca'),
  $$insert into public.packages (teacher_id, name, price, method) values (auth.uid(), 'direto', 1, 'Barter')$$)
  = '42501:ACCESS_SUBSCRIPTION_REQUIRED', 'Gravação direta continua bloqueada sem assinatura');

\echo '--- 3. Validação dos pacotes'
select pg_temp.expect(pg_temp.setup('cb', jsonb_build_array(jsonb_build_object('name', 'Zero', 'price', 1, 'lessons', 0)))
  = '22023:INVALID_ONBOARDING_PACKAGE', 'Nº de aulas 0 é recusado');
select pg_temp.expect(pg_temp.setup('cb', jsonb_build_array(jsonb_build_object('name', 'Texto', 'price', 1, 'lessons', '4')))
  = '22023:INVALID_ONBOARDING_PACKAGE', 'Nº de aulas que não é número é recusado');
select pg_temp.expect(pg_temp.setup('cb', jsonb_build_array(jsonb_build_object('name', 'Método', 'price', 1, 'method', 5)))
  = '22023:INVALID_ONBOARDING_PACKAGE', 'method que não é texto é recusado');
select pg_temp.expect((select count(*) from public.packages where teacher_id = pg_temp.u('cb')) = 0,
  'Recusas não gravam nada (transação inteira desfeita)');
select pg_temp.expect(pg_temp.setup('cb', jsonb_build_array(
    jsonb_build_object('name', 'Longo', 'price', 1, 'method', repeat('x', 400)),
    jsonb_build_object('name', 'Branco', 'price', 1, 'method', '   ', 'lessons', 12))) = 'ok'
  and length((pg_temp.pkg('cb', 'Longo')).method) = 300
  and (pg_temp.pkg('cb', 'Branco')).method = 'Pix' and (pg_temp.pkg('cb', 'Branco')).lessons = 12,
  'Conta que grava: method limitado a 300 caracteres; em branco = Pix');

\echo '--- 4. Permissões e dados existentes'
select pg_temp.expect(pg_temp.run_as('anon', null,
  $$select public.bloom_onboarding_initial_setup('[]'::jsonb, null, '[]'::jsonb)$$) like '42501:%',
  'anon não executa o RPC');
select pg_temp.expect(not exists (
    select 1 from before_pkgs b join public.packages p using (id)
     where p.lessons is distinct from b.lessons or p.method is distinct from b.method)
  and (select count(*) from before_pkgs) = (select count(*) from public.packages p where p.id in (select id from before_pkgs)),
  'Pacotes existentes intactos (Nº de aulas e formas de pagamento)');
select pg_temp.expect(not exists (select 1 from public.bloom_onboarding_setup_passes),
  'Nenhuma permissão de onboarding pendente');
