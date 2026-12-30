-- ============================================================================
-- TESTES LOCAIS — duração dos convites (20270103120000)
-- NUNCA executar no Supabase: este roteiro INSERE dados de teste.
-- Rodado por tests/sql/teacher_invite_duration.run.sh DEPOIS da suíte de 20270101120000
-- (mesmo banco: a conta sa é super_admin). Cada linha deve começar com OK.
-- ============================================================================
\set QUIET on
set client_min_messages = warning;
\pset tuples_only on
\pset format unaligned

create function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
create function pg_temp.u(p text) returns uuid language sql as $$
  select md5('bloom-invite-' || p)::uuid $$;
create function pg_temp.clear() returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;
-- Executa p_sql (que devolve jsonb) como o usuário; erro vira {"error": "SQLSTATE:mensagem"}.
create function pg_temp.j(p_role text, p_uid uuid, p_sql text) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform set_config('request.jwt.claims',
    case when p_uid is null then json_build_object('role', p_role)::text
         else json_build_object('sub', p_uid, 'role', p_role)::text end, true);
  perform set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
  perform set_config('role', p_role, true);
  execute p_sql into v;
  perform pg_temp.clear();
  return v;
exception when others then
  perform pg_temp.clear();
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $$;
create function pg_temp.err(p jsonb) returns text language sql as $$ select p ->> 'error' $$;
create function pg_temp.admin(p_sql text) returns jsonb language sql as $$
  select pg_temp.j('authenticated', pg_temp.u('sa'), p_sql) $$;
create function pg_temp.invite(p_email text, p_days integer default 30) returns jsonb language sql as $$
  select pg_temp.admin(format('select public.admin_create_teacher_invite(%L, %L, %s)', p_email, 'Prof ' || p_email, p_days)) $$;
create function pg_temp.activate(p text, p_token text) returns jsonb language sql as $$
  select pg_temp.j('authenticated', pg_temp.u(p), format('select public.teacher_invite_activate(%L)', p_token)) $$;
create function pg_temp.gate(p text) returns text language sql as $$
  select gate from public.billing_access_gate(pg_temp.u(p)) $$;
create function pg_temp.mine(p text) returns jsonb language sql as $$
  select pg_temp.j('authenticated', pg_temp.u(p), 'select coalesce((select to_jsonb(m) from public.my_teacher_invite() m), ''{}''::jsonb)') $$;
create function pg_temp.set_days(p_invite uuid, p_days text, p_who text default 'sa') returns jsonb language sql as $$
  select pg_temp.j('authenticated', pg_temp.u(p_who), format('select public.admin_set_teacher_invite_duration(%L::uuid, %s)', p_invite, p_days)) $$;
create function pg_temp.row_of(p_invite uuid) returns public.teacher_access_invites language sql as $$
  select * from public.teacher_access_invites where id = p_invite $$;
create function pg_temp.listed_days(p_invite uuid) returns integer language sql as $$
  select (l ->> 'days_remaining')::int from jsonb_array_elements(
           pg_temp.j('authenticated', pg_temp.u('sa'), 'select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from public.admin_list_teacher_invites() x')) l
   where l ->> 'id' = p_invite::text $$;
create function pg_temp.listed_duration(p_invite uuid) returns integer language sql as $$
  select (l ->> 'duration_days')::int from jsonb_array_elements(
           pg_temp.j('authenticated', pg_temp.u('sa'), 'select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from public.admin_list_teacher_invites() x')) l
   where l ->> 'id' = p_invite::text $$;
-- fim exato = ativação + N dias (sem arredondar)
create function pg_temp.exact(p_invite uuid, p_days int) returns boolean language sql as $$
  select r.access_ends_at = r.activated_at + make_interval(days => p_days) from pg_temp.row_of(p_invite) r $$;

\o /dev/null
insert into auth.users (id, email, email_confirmed_at)
  select pg_temp.u(x), x || '@invite.test', now()
    from unnest(array['d7','d15','d30','d60','e1','e2','e3','e4']) x;
insert into public.profiles (id) select pg_temp.u(x)
  from unnest(array['d7','d15','d30','d60','e1','e2','e3','e4']) x on conflict do nothing;
create temp table tok (who text primary key, token text, invite uuid);
insert into tok select x, r ->> 'token', (r ->> 'invite_id')::uuid
  from unnest(array['d7','d15','d30','d60']) x,
       lateral pg_temp.invite(x || '@invite.test', substr(x, 2)::int) r;
insert into tok select x, r ->> 'token', (r ->> 'invite_id')::uuid
  from unnest(array['e1','e2','e3','e4']) x, lateral pg_temp.invite(x || '@invite.test', 30) r;
\o

\echo '--- 1. Convites de 7, 15, 30 e 60 dias: período exato a partir da ativação'
select pg_temp.expect((select bool_and(pg_temp.listed_duration(t.invite) = substr(t.who, 2)::int
                                       and pg_temp.listed_days(t.invite) = substr(t.who, 2)::int
                                       and (pg_temp.row_of(t.invite)).duration_days = substr(t.who, 2)::int)
                         from tok t where t.who like 'd%'),
  'Pendentes: duração gravada e listada exatamente como escolhida (7, 15, 30, 60)');
select pg_temp.expect((select bool_and(pg_temp.activate(t.who, t.token) ->> 'code' = 'activated') from tok t where t.who like 'd%'),
  'Os quatro convites ativam');
select pg_temp.expect((select bool_and(pg_temp.exact(t.invite, substr(t.who, 2)::int)) from tok t where t.who like 'd%'),
  'Vencimento = ativação + exatamente 7, 15, 30 e 60 dias');
select pg_temp.expect((select bool_and(pg_temp.listed_days(t.invite) = substr(t.who, 2)::int
                                       and (pg_temp.mine(t.who) ->> 'days_remaining')::int = substr(t.who, 2)::int
                                       and (pg_temp.mine(t.who) ->> 'access_ends_at')::timestamptz = (pg_temp.row_of(t.invite)).access_ends_at)
                         from tok t where t.who like 'd%'),
  'Dias restantes (painel e professor) e data de vencimento refletem a duração');
select pg_temp.expect((select bool_and(pg_temp.gate(t.who) = 'ok') from tok t where t.who like 'd%'),
  'Acesso liberado durante o período');
select pg_temp.expect((select bool_and(
           public.teacher_invite_access_until(pg_temp.u(t.who), r.activated_at + make_interval(days => substr(t.who, 2)::int) - interval '1 minute') is not null
       and public.teacher_invite_access_until(pg_temp.u(t.who), r.activated_at + make_interval(days => substr(t.who, 2)::int) + interval '1 second') is null)
     from tok t, lateral pg_temp.row_of(t.invite) r where t.who like 'd%'),
  'O acesso vale até o último minuto do período e termina logo depois (7, 15, 30, 60)');

\echo '--- 2. Alterar a duração de um convite pendente (30 → 15)'
select pg_temp.expect(pg_temp.set_days((select invite from tok where who = 'e1'), '15') ->> 'duration_days' = '15'
  and (pg_temp.row_of((select invite from tok where who = 'e1'))).duration_days = 15
  and pg_temp.listed_duration((select invite from tok where who = 'e1')) = 15
  and pg_temp.listed_days((select invite from tok where who = 'e1')) = 15,
  'Pendente de 30 dias alterado para 15: gravado e listado com 15');
select pg_temp.expect(pg_temp.activate('e1', (select token from tok where who = 'e1')) ->> 'duration_days' = '15'
  and pg_temp.exact((select invite from tok where who = 'e1'), 15)
  and (pg_temp.mine('e1') ->> 'days_remaining')::int = 15,
  'Ao ativar, o período é de 15 dias (não 30) contados da ativação');
select pg_temp.expect((select a.details = jsonb_build_object('previous_duration_days', 30, 'duration_days', 15) and a.actor_id = pg_temp.u('sa')
    from public.teacher_access_invite_actions a where a.invite_id = (select invite from tok where who = 'e1') and a.action = 'set_duration'),
  'Alteração auditada (30 → 15, por super_admin)');
select pg_temp.expect(pg_temp.set_days((select invite from tok where who = 'e2'), '7') ->> 'duration_days' = '7'
  and pg_temp.set_days((select invite from tok where who = 'e2'), '60') ->> 'duration_days' = '60'
  and (pg_temp.row_of((select invite from tok where who = 'e2'))).duration_days = 60,
  'Definir não soma: 30 → 7 → 60 termina em 60');

\echo '--- 3. Alterar a duração de um convite já ativado (sempre a partir da ativação)'
select pg_temp.expect(pg_temp.activate('e3', (select token from tok where who = 'e3')) ->> 'code' = 'activated'
  and pg_temp.exact((select invite from tok where who = 'e3'), 30), 'Convite de 30 dias ativado');
select pg_temp.expect(pg_temp.set_days((select invite from tok where who = 'e3'), '15') ->> 'duration_days' = '15'
  and pg_temp.exact((select invite from tok where who = 'e3'), 15)
  and pg_temp.listed_days((select invite from tok where who = 'e3')) = 15
  and (pg_temp.mine('e3') ->> 'days_remaining')::int = 15
  and pg_temp.gate('e3') = 'ok',
  'Ativado 30 → 15: vence em ativação + 15 dias, 15 dias restantes, acesso mantido');
select pg_temp.expect(pg_temp.set_days((select invite from tok where who = 'e3'), '60') ->> 'duration_days' = '60'
  and pg_temp.exact((select invite from tok where who = 'e3'), 60) and pg_temp.listed_days((select invite from tok where who = 'e3')) = 60,
  'Ativado 15 → 60: vence em ativação + 60 dias');
\o /dev/null
-- convite ativado há 20 dias (simulado só neste banco local)
select pg_temp.activate('e4', (select token from tok where who = 'e4'));
update public.teacher_access_invites set activated_at = now() - interval '20 days', access_ends_at = now() + interval '10 days'
 where id = (select invite from tok where who = 'e4');
\o
select pg_temp.expect(pg_temp.err(pg_temp.set_days((select invite from tok where who = 'e4'), '15')) like '%INVITE_DURATION_ALREADY_ENDED%'
  and (pg_temp.row_of((select invite from tok where who = 'e4'))).access_ends_at > now() + interval '9 days'
  and (pg_temp.row_of((select invite from tok where who = 'e4'))).duration_days = 30,
  'Ativado há 20 dias: 15 dias já teriam terminado → recusado, nada muda (para encerrar: Revogar)');
select pg_temp.expect(pg_temp.set_days((select invite from tok where who = 'e4'), '21') ->> 'duration_days' = '21'
  and pg_temp.exact((select invite from tok where who = 'e4'), 21) and pg_temp.listed_days((select invite from tok where who = 'e4')) = 1,
  'Ativado há 20 dias → 21 dias: vence em ativação + 21, resta 1 dia');

\echo '--- 4. Segurança e validação'
select pg_temp.expect(pg_temp.err(pg_temp.set_days((select invite from tok where who = 'e2'), '15', 'd7')) like '42501:%ADMIN_ONLY%'
  and pg_temp.err(pg_temp.j('anon', null, format('select public.admin_set_teacher_invite_duration(%L::uuid, 15)', (select invite from tok where who = 'e2')))) like '42501:%'
  and (pg_temp.row_of((select invite from tok where who = 'e2'))).duration_days = 60,
  'Professor comum e anon não alteram a duração');
select pg_temp.expect(pg_temp.err(pg_temp.set_days((select invite from tok where who = 'e2'), '0')) like '%INVITE_INVALID_DURATION%'
  and pg_temp.err(pg_temp.set_days((select invite from tok where who = 'e2'), '366')) like '%INVITE_INVALID_DURATION%'
  and pg_temp.err(pg_temp.set_days((select invite from tok where who = 'e2'), 'null')) like '%INVITE_INVALID_DURATION%'
  and pg_temp.err(pg_temp.set_days(gen_random_uuid(), '15')) like '%INVITE_NOT_FOUND%',
  'Dias fora de 1–365 ou convite inexistente: recusado');
\o /dev/null
select pg_temp.admin(format('select public.admin_revoke_teacher_invite(%L::uuid, %L)', (select invite from tok where who = 'e2'), 'teste'));
\o
select pg_temp.expect(pg_temp.err(pg_temp.set_days((select invite from tok where who = 'e2'), '15')) like '%INVITE_REVOKED%',
  'Convite revogado não muda');
select pg_temp.expect(not exists (select 1 from public.billing_subscriptions b where b.teacher_id in (select pg_temp.u(who) from tok))
  and (select bool_and(s.plan is distinct from 'pro' or s.access_source is distinct from 'paid')
         from public.teacher_subscriptions s where s.teacher_id in (select pg_temp.u(who) from tok)),
  'Nenhuma assinatura/cobrança criada ou alterada pelos convites');
