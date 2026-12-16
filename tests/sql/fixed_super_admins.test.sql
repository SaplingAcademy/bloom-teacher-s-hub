-- ============================================================================
-- TESTES LOCAIS — Administradores fixos por e-mail (20261231120000)
-- NUNCA executar no Supabase de produção. Rode com tests/sql/fixed_super_admins.run.sh.
-- ============================================================================
\set QUIET on
set client_min_messages = error;
\pset tuples_only on
\pset format unaligned

create function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
create function pg_temp.u(p text) returns uuid language sql as $$
  select ('00000000-0000-0000-0000-0000000000' || p)::uuid $$;
create function pg_temp.admin(p uuid) returns boolean language sql as $$
  select exists (select 1 from public.user_roles where user_id = p and role = 'super_admin') $$;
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

\echo '--- 1. Regularização de conta existente'
select pg_temp.expect(pg_temp.admin(pg_temp.u('a0')), 'Conta autorizada já verificada (e-mail com maiúsculas): super_admin após aplicar');

\echo '--- 2. Cadastro por e-mail'
\o /dev/null
insert into auth.users (id, email, confirmation_sent_at, raw_user_meta_data)
values (pg_temp.u('b1'), 'nataliasantos.ingles@gmail.com', now(), '{"role": "super_admin", "is_admin": true}');
insert into public.profiles (id) values (pg_temp.u('b1'));
\o
select pg_temp.expect(not pg_temp.admin(pg_temp.u('b1')), 'E-mail autorizado ainda não verificado: sem super_admin (metadados ignorados)');
update auth.users set email_confirmed_at = now() + interval '1 second' where id = pg_temp.u('b1');
select pg_temp.expect(pg_temp.admin(pg_temp.u('b1')), 'Após o Supabase confirmar o e-mail: super_admin');
select pg_temp.expect(public.has_role(pg_temp.u('b1'), 'teacher') and public.has_role(pg_temp.u('b1'), 'super_admin'),
  'Mesmo sistema de papéis (user_roles/has_role): teacher + super_admin');
update auth.users set email_confirmed_at = now() + interval '2 seconds' where id = pg_temp.u('b1');
select pg_temp.expect((select count(*) from public.user_roles where user_id = pg_temp.u('b1') and role = 'super_admin') = 1,
  'Repetição idempotente: um único papel');

\echo '--- 3. Login Google'
\o /dev/null
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data)
values (pg_temp.u('c1'), 'teachergiovanabotelho@gmail.com', now(), '{"provider": "google"}');
\o
select pg_temp.expect(not pg_temp.admin(pg_temp.u('c1')), 'Google: antes da identidade verificada, nada');
insert into auth.identities (user_id, provider, identity_data)
values (pg_temp.u('c1'), 'google', '{"email": "teachergiovanabotelho@gmail.com", "email_verified": true}');
select pg_temp.expect(pg_temp.admin(pg_temp.u('c1')), 'Google com e-mail autorizado verificado: super_admin');
\o /dev/null
insert into auth.users (id, email, email_confirmed_at) values (pg_temp.u('c2'), 'nataliasantos.ingles@gmail.com.br', now());
insert into auth.users (id, email, email_confirmed_at) values (pg_temp.u('c3'), 'nataliasantos.ingles@gmail.com', now());
insert into auth.identities (user_id, provider, identity_data)
values (pg_temp.u('c3'), 'google', '{"email": "nataliasantos.ingles@gmail.com", "email_verified": false}');
\o
select pg_temp.expect(not pg_temp.admin(pg_temp.u('c3')), 'Google com email_verified = false: sem super_admin');
select pg_temp.expect(not pg_temp.admin(pg_temp.u('c2')), 'E-mail parecido (.com.br): sem super_admin');

\echo '--- 4. Confirmação automática sem verificação real'
\o /dev/null
insert into auth.users (id, email, email_confirmed_at) values (pg_temp.u('d1'), 'nataliasantos.ingles@gmail.com', now());
\o
select pg_temp.expect(not pg_temp.admin(pg_temp.u('d1')), 'Confirmado sem e-mail enviado e sem Google (autoconfirm): sem super_admin');

\echo '--- 5. Outros e-mails e alunos'
\o /dev/null
insert into auth.users (id, email, confirmation_sent_at, email_confirmed_at, raw_user_meta_data)
values (pg_temp.u('e1'), 'professora@example.com', now(), now() + interval '1 second', '{"role": "super_admin"}');
insert into auth.users (id, email, confirmation_sent_at, email_confirmed_at, raw_app_meta_data)
values (pg_temp.u('e2'), 'nataliasantos.ingles@gmail.com', now(), now() + interval '1 second', '{"bloom_account": "student"}');
\o
select pg_temp.expect(not pg_temp.admin(pg_temp.u('e1')), 'Cadastro verificado com outro e-mail (mesmo pedindo super_admin nos metadados): nada');
select pg_temp.expect(not pg_temp.admin(pg_temp.u('e2')), 'Conta de aluno com e-mail autorizado: nada');

\echo '--- 6. Atribuição indevida'
\o /dev/null
insert into public.profiles (id) values (pg_temp.u('e1'));
\o
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e1'),
  $$insert into public.user_roles (user_id, role) values ('00000000-0000-0000-0000-0000000000e1', 'super_admin') returning 'inserted'$$) like '42501:%',
  'Professor não insere super_admin para si (permission denied)');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e1'),
  $$select public.bloom_fixed_super_admin_sync('00000000-0000-0000-0000-0000000000e1')::text$$) like '42501:%',
  'Professor não executa a função de concessão');
select pg_temp.expect(pg_temp.run_as('anon', null,
  $$select array_to_string(public.bloom_fixed_super_admin_emails(), ',')$$) like '42501:%',
  'anon não lê a lista de e-mails');
select pg_temp.expect(pg_temp.run_as('authenticated', pg_temp.u('e1'),
  $$update public.user_roles set role = 'super_admin' where user_id = '00000000-0000-0000-0000-0000000000e1' returning 'x'$$) like '42501:%',
  'Professor não promove o próprio papel teacher');
select pg_temp.expect(not pg_temp.admin(pg_temp.u('e1')), 'Depois das tentativas: continua sem super_admin');

\echo '--- 7. Exclusão e recriação'
\o /dev/null
delete from public.profiles where id = pg_temp.u('b1');
delete from auth.users where id = pg_temp.u('b1');
\o
select pg_temp.expect(not exists (select 1 from public.user_roles where user_id = pg_temp.u('b1')),
  'Conta excluída: papéis do user_id antigo removidos (cascade)');
\o /dev/null
insert into auth.users (id, email, confirmation_sent_at) values (pg_temp.u('b2'), 'NATALIASANTOS.INGLES@GMAIL.COM', now());
\o
select pg_temp.expect(not pg_temp.admin(pg_temp.u('b2')), 'Conta recriada (novo user_id), e-mail não verificado: nada');
update auth.users set email_confirmed_at = now() + interval '1 second' where id = pg_temp.u('b2');
select pg_temp.expect(pg_temp.admin(pg_temp.u('b2')), 'Conta recriada após verificar o e-mail: super_admin');

\echo '--- 8. Falha na concessão nunca bloqueia o cadastro'
\o /dev/null
create function pg_temp.boom() returns trigger language plpgsql as $$ begin raise exception 'falha simulada'; end $$;
create trigger zz_boom before insert on public.user_roles for each row when (new.role = 'super_admin') execute function pg_temp.boom();
insert into auth.users (id, email, confirmation_sent_at, email_confirmed_at)
values (pg_temp.u('f1'), 'teachergiovanabotelho@gmail.com', now(), now() + interval '1 second');
drop trigger zz_boom on public.user_roles;
\o
select pg_temp.expect(exists (select 1 from auth.users where id = pg_temp.u('f1')) and not pg_temp.admin(pg_temp.u('f1')),
  'Erro ao gravar o papel: conta criada mesmo assim, sem papel (warning)');
