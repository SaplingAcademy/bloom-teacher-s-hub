-- ============================================================================
-- TESTES LOCAIS — convites de acesso gratuito (20270101120000)
-- NUNCA executar no Supabase: este roteiro INSERE dados de teste.
-- Rode com tests/sql/teacher_access_invites.run.sh (Postgres descartável, cadeia do paywall).
-- Cada linha deve começar com OK.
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
create function pg_temp.w_insert(p text) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(p), 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', pg_temp.u(p)::text, true);
  perform set_config('role', 'authenticated', true);
  insert into public.students (teacher_id, full_name) values (auth.uid(), 'Aluno novo ' || p);
  perform pg_temp.clear();
  return 'ok';
exception when others then
  perform pg_temp.clear();
  return sqlstate;
end $$;
create function pg_temp.reads(p text) returns boolean language plpgsql as $$
declare v boolean;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(p), 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', pg_temp.u(p)::text, true);
  perform set_config('role', 'authenticated', true);
  select public.bloom_read_allowed() and public.placement_access_allowed() into v;
  perform pg_temp.clear();
  return v;
end $$;
create function pg_temp.mine(p text) returns jsonb language sql as $$
  select pg_temp.j('authenticated', pg_temp.u(p), 'select coalesce((select to_jsonb(m) from public.my_teacher_invite() m), ''{}''::jsonb)') $$;
create function pg_temp.ev(p_id text, p_type text, p_checkout text, p_subs text, p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('event_id', p_id, 'event_type', p_type, 'dev_mode', false, 'occurred_at', now(),
    'checkout_id', p_checkout, 'subscription_id', p_subs, 'payload', '{}'::jsonb) || p_extra $$;
create function pg_temp.paid(p text) returns void language plpgsql as $$
begin
  perform public.billing_register_checkout(pg_temp.u(p), 'bill_' || p, null, 'PIX', 7880, false);
  perform public.billing_apply_event(pg_temp.ev('ev_' || p, 'subscription.completed', 'bill_' || p, 'subs_' || p,
    jsonb_build_object('method', 'PIX', 'period_end', now() + interval '20 days')));
end $$;
create function pg_temp.trial(p text) returns void language plpgsql as $$
begin
  perform public.billing_register_checkout(pg_temp.u(p), 'bill_' || p, null, 'CARD', 8900, false, true);
  perform public.billing_apply_event(pg_temp.ev('ev_' || p || '_trial', 'subscription.trial_started', 'bill_' || p, 'subs_' || p,
    jsonb_build_object('method', 'CARD', 'trial_ends_at', now() + interval '4 days', 'payment_amount_cents', 0)));
end $$;

\o /dev/null
-- ---------------------------------------------------------------------------------------
-- Contas: sa super_admin · nw nova verificada · nv nova sem e-mail verificado · ot outra conta ·
--   pa assinante ativa · tr em teste com cartão · pc checkout pendente · lc reserva de checkout ·
--   ex convidada que vai vencer · cv convidada que assina · st aluno · mp Pro manual · rv revogada
-- ---------------------------------------------------------------------------------------
alter table auth.users add column if not exists email_confirmed_at timestamptz;
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data)
  select pg_temp.u(x), x || '@invite.test', case when x = 'nv' then null else now() end,
         case when x = 'st' then '{"bloom_account": "student"}'::jsonb else '{}'::jsonb end
    from unnest(array['sa','nw','nv','ot','pa','tr','pc','lc','ex','cv','st','mp','rv','le','oc']) x;
insert into public.profiles (id) select pg_temp.u(x)
  from unnest(array['sa','nw','nv','ot','pa','tr','pc','lc','ex','cv','mp','rv','le','oc']) x on conflict do nothing;
insert into public.user_roles (user_id, role) values (pg_temp.u('sa'), 'super_admin');
update public.teacher_subscriptions set plan = 'pro', access_source = 'manual' where teacher_id = pg_temp.u('mp');
update public.billing_settings set require_subscription_since = now() - interval '1 hour',
       require_subscription_for_new_accounts = true, enforce_write_block = false;
select pg_temp.paid('pa');
select pg_temp.trial('tr');
select public.billing_register_checkout(pg_temp.u('pc'), 'bill_pc', null, 'PIX', 7880, false);
insert into public.billing_checkout_leases (teacher_id, dev_mode, lease_token, expires_at)
values (pg_temp.u('lc'), false, gen_random_uuid(), now() + interval '40 seconds');
insert into public.students (teacher_id, full_name)
  select pg_temp.u(x), 'Aluno existente ' || x from unnest(array['nw','ex','cv']) x;
\o

\echo '--- 1. Somente super_admin administra convites'
select pg_temp.expect(pg_temp.err(pg_temp.j('authenticated', pg_temp.u('nw'),
  $q$select public.admin_create_teacher_invite('x@invite.test', 'X', 30)$q$)) like '42501:%ADMIN_ONLY%',
  'professor comum não cria convite (ADMIN_ONLY)');
select pg_temp.expect(pg_temp.err(pg_temp.j('authenticated', pg_temp.u('nw'),
  $q$select jsonb_agg(l) from public.admin_list_teacher_invites() l$q$)) like '42501:%',
  'professor comum não lista convites');
select pg_temp.expect(pg_temp.err(pg_temp.j('anon', null,
  $q$select public.admin_create_teacher_invite('x@invite.test', 'X', 30)$q$)) like '42501:%',
  'anon não executa as RPCs de convite');
select pg_temp.expect(pg_temp.err(pg_temp.j('anon', null,
  $q$select public.teacher_invite_activate(repeat('a', 64))$q$)) like '42501:%',
  'anon não ativa convite');
select pg_temp.expect(pg_temp.err(pg_temp.j('authenticated', pg_temp.u('nw'),
  $q$select to_jsonb(count(*)) from public.teacher_access_invites$q$)) like '42501:%',
  'tabela de convites sem leitura direta pela API');
select pg_temp.expect(pg_temp.err(pg_temp.invite('ruim', 30)) like '%INVITE_INVALID_EMAIL%'
  and pg_temp.err(pg_temp.invite('ok@invite.test', 0)) like '%INVITE_INVALID_DURATION%'
  and pg_temp.err(pg_temp.invite('ok@invite.test', 400)) like '%INVITE_INVALID_DURATION%',
  'e-mail e duração validados no banco');

\echo '--- 2. Criação: link individual, só o sha256 fica salvo'
create temp table tok (who text primary key, token text, invite uuid);
grant all on tok to public;
insert into tok select 'nw', r ->> 'token', (r ->> 'invite_id')::uuid from pg_temp.invite('  NW@Invite.Test ', 30) r;
select pg_temp.expect((select token ~ '^[0-9a-f]{64}$' from tok where who = 'nw'), 'código de 64 hex devolvido uma única vez');
select pg_temp.expect((select i.email = 'nw@invite.test' and i.token_hash = encode(sha256(convert_to(t.token, 'UTF8')), 'hex')
                         and i.duration_days = 30 and i.link_expires_at > now() + interval '29 days'
                         from public.teacher_access_invites i join tok t on t.invite = i.id where t.who = 'nw'),
  'e-mail normalizado; banco guarda só o hash; link vale 30 dias');
select pg_temp.expect(not exists (select 1 from public.teacher_access_invites i, tok t
                                   where t.who = 'nw' and (i.token_hash = t.token or i.email = t.token))
  and not exists (select 1 from public.teacher_access_invite_actions a, tok t where a.details::text like '%' || t.token || '%'),
  'o código não aparece em nenhuma tabela nem na auditoria');
select pg_temp.expect(pg_temp.err(pg_temp.invite('nw@invite.test', 30)) like '%INVITE_ALREADY_OPEN%',
  'um convite aberto por e-mail');
select pg_temp.expect(exists (select 1 from public.teacher_access_invite_actions a join tok t on t.invite = a.invite_id
                               where t.who = 'nw' and a.action = 'create' and a.actor_id = pg_temp.u('sa')),
  'criação registrada na auditoria com o super_admin');

\echo '--- 3. Antes da ativação nada é liberado'
select pg_temp.expect(pg_temp.gate('nw') = 'subscription_required' and pg_temp.w_insert('nw') = '42501',
  'conta nova convidada continua no paywall até ativar');

\echo '--- 4. Recusas na ativação (o convite continua válido)'
select pg_temp.expect(pg_temp.activate('ot', (select token from tok where who = 'nw')) ->> 'code' = 'email_mismatch'
  and pg_temp.activate('ot', (select token from tok where who = 'nw')) ->> 'invited_email' = 'n•••@•••.test',
  'outra conta: email_mismatch, com o e-mail convidado mascarado');
select pg_temp.expect(pg_temp.activate('nw', repeat('0', 64)) ->> 'code' = 'invalid'
  and pg_temp.activate('nw', 'abc') ->> 'code' = 'invalid', 'código inexistente ou malformado: invalid');
insert into tok select 'nv', r ->> 'token', (r ->> 'invite_id')::uuid from pg_temp.invite('nv@invite.test', 30) r;
select pg_temp.expect(pg_temp.activate('nv', (select token from tok where who = 'nv')) ->> 'code' = 'email_not_verified',
  'e-mail não verificado: email_not_verified');
insert into tok select 'st', r ->> 'token', (r ->> 'invite_id')::uuid from pg_temp.invite('st@invite.test', 30) r;
select pg_temp.expect(pg_temp.err(pg_temp.activate('st', (select token from tok where who = 'st'))) is not null
  or pg_temp.activate('st', (select token from tok where who = 'st')) ->> 'code' = 'not_teacher',
  'conta de aluno não ativa convite');
select pg_temp.expect(exists (select 1 from public.teacher_access_invite_actions a join tok t on t.invite = a.invite_id
                               where t.who = 'nw' and a.action = 'activation_refused' and a.details ->> 'code' = 'email_mismatch'),
  'recusas registradas na auditoria');

\echo '--- 5. Conflitos com cobrança: nada é concedido'
insert into tok select x, (pg_temp.invite(x || '@invite.test', 30)) ->> 'token', null from unnest(array['pa','tr','pc','lc','mp']) x;
select pg_temp.expect(pg_temp.activate('pa', (select token from tok where who = 'pa')) ->> 'code' = 'subscription_conflict',
  'assinatura ativa: subscription_conflict');
select pg_temp.expect(pg_temp.activate('tr', (select token from tok where who = 'tr')) ->> 'code' = 'subscription_conflict',
  'teste com cartão em curso: subscription_conflict');
select pg_temp.expect(pg_temp.activate('pc', (select token from tok where who = 'pc')) ->> 'code' = 'checkout_conflict',
  'checkout pendente recente: checkout_conflict');
select pg_temp.expect(pg_temp.activate('lc', (select token from tok where who = 'lc')) ->> 'code' = 'checkout_conflict',
  'checkout sendo criado (reserva): checkout_conflict');
select pg_temp.expect(pg_temp.activate('mp', (select token from tok where who = 'mp')) ->> 'code' = 'already_has_access',
  'Pro manual: already_has_access');
select pg_temp.expect((select count(*) from public.teacher_access_invites where email in
                        ('pa@invite.test','tr@invite.test','pc@invite.test','lc@invite.test','mp@invite.test')
                          and activated_at is null and token_hash is not null) = 5,
  'convites recusados continuam pendentes (nenhum acesso concedido)');

\echo '--- 5b. Checkout pendente antigo (ainda pagável na AbacatePay) bloqueia, qualquer idade'
\o /dev/null
select public.billing_register_checkout(pg_temp.u('oc'), 'bill_oc', null, 'PIX', 7880, false);
update public.billing_subscriptions set created_at = now() - interval '90 days', updated_at = now() - interval '90 days'
 where provider_checkout_id = 'bill_oc';
insert into tok select 'oc', r ->> 'token', (r ->> 'invite_id')::uuid from pg_temp.invite('oc@invite.test', 30) r;
\o
select pg_temp.expect(pg_temp.activate('oc', (select token from tok where who = 'oc')) ->> 'code' = 'checkout_conflict',
  'checkout pendente criado há 90 dias: checkout_conflict');
select pg_temp.expect(pg_temp.gate('oc') = 'subscription_required'
  and (select activated_at is null and token_hash is not null from public.teacher_access_invites where id = (select invite from tok where who = 'oc'))
  and (select status from public.billing_subscriptions where provider_checkout_id = 'bill_oc') = 'pending'
  and exists (select 1 from public.teacher_access_invite_actions a where a.invite_id = (select invite from tok where who = 'oc')
                 and a.action = 'activation_refused' and a.details ->> 'code' = 'checkout_conflict'),
  'nada concedido, convite continua pendente, checkout intocado e recusa auditada');
\o /dev/null
-- o webhook confirma o pagamento desse checkout antigo (regra existente de confirmação)
select public.billing_apply_event(pg_temp.ev('ev_oc', 'subscription.completed', 'bill_oc', 'subs_oc',
  jsonb_build_object('method', 'PIX', 'period_end', now() + interval '20 days')));
\o
select pg_temp.expect(pg_temp.activate('oc', (select token from tok where who = 'oc')) ->> 'code' = 'subscription_conflict'
  and pg_temp.gate('oc') = 'ok'
  and (select activated_at is null from public.teacher_access_invites where id = (select invite from tok where who = 'oc')),
  'checkout antigo confirmado como pago: vira assinatura e o convite segue sem uso');

\echo '--- 6. Ativação válida libera toda a plataforma'
create temp table before_billing as select count(*) n from public.billing_subscriptions;
create temp table before_plan as select plan, access_source from public.teacher_subscriptions where teacher_id = pg_temp.u('nw');
select pg_temp.expect((pg_temp.activate('nw', (select token from tok where who = 'nw')) ->> 'ok')::boolean,
  'professor com e-mail verificado igual ao convidado ativa');
select pg_temp.expect(pg_temp.gate('nw') = 'ok' and public.teacher_has_pro_access(pg_temp.u('nw')),
  'portão de acesso ok e Pro efetivo durante o período');
select pg_temp.expect(pg_temp.w_insert('nw') = 'ok', 'gravações liberadas (bloqueio de gravações)');
select pg_temp.expect(pg_temp.reads('nw'), 'leituras e Placement liberados (bloqueio de leitura e Pro)');
select pg_temp.expect((select n from before_billing) = (select count(*) from public.billing_subscriptions)
  and (select plan from before_plan) is not distinct from (select plan from public.teacher_subscriptions where teacher_id = pg_temp.u('nw'))
  and (select access_source from before_plan) is not distinct from (select access_source from public.teacher_subscriptions where teacher_id = pg_temp.u('nw')),
  'nenhuma assinatura/checkout criado e plano da conta intocado');
select pg_temp.expect(pg_temp.mine('nw') ->> 'status' = 'active' and (pg_temp.mine('nw') ->> 'days_remaining')::int = 30,
  'my_teacher_invite: ativo, 30 dias restantes');
select pg_temp.expect((select activated_at is not null and teacher_id = pg_temp.u('nw') and token_hash is null
                         and access_ends_at between now() + interval '29 days 23 hours' and now() + interval '30 days 1 minute'
                         from public.teacher_access_invites i join tok t on t.invite = i.id where t.who = 'nw'),
  'início na ativação, fim = ativação + duração, link consumido');
select pg_temp.expect((public.billing_claim_checkout(pg_temp.u('nw'), false, 'PIX', false) ->> 'action') = 'create',
  'durante o convite o professor ainda pode assinar (checkout não é bloqueado)');
delete from public.billing_checkout_leases where teacher_id = pg_temp.u('nw');

\echo '--- 7. Uso único e sem acúmulo'
select pg_temp.expect(pg_temp.activate('nw', (select token from tok where who = 'nw')) ->> 'code' = 'invalid'
  and pg_temp.activate('ot', (select token from tok where who = 'nw')) ->> 'code' = 'invalid',
  'o mesmo link não serve de novo (nem para outra conta)');
select pg_temp.expect(pg_temp.err(pg_temp.invite('nw@invite.test', 30)) like '%INVITE_ALREADY_OPEN%',
  'novo convite para quem está em período gratuito: recusado');
select pg_temp.expect(not public.billing_trial_eligible(pg_temp.u('nw'), false)
  and public.billing_trial_eligible(pg_temp.u('nw'), true)
  and public.billing_trial_eligible(pg_temp.u('ot'), false),
  'quem usou convite perde o teste com cartão (produção); os demais continuam elegíveis');

\echo '--- 8. Prorrogação'
create temp table before_ext as
  select access_ends_at from public.teacher_access_invites i join tok t on t.invite = i.id where t.who = 'nw';
select pg_temp.expect(pg_temp.err(pg_temp.j('authenticated', pg_temp.u('nw'),
  format('select public.admin_extend_teacher_invite(%L, 10)', (select invite from tok where who = 'nw')))) like '42501:%',
  'professor não prorroga o próprio convite');
select pg_temp.expect(pg_temp.admin(format('select public.admin_extend_teacher_invite(%L, 10)', (select invite from tok where who = 'nw')))
  ? 'access_ends_at', 'super_admin prorroga');
select pg_temp.expect((select i.access_ends_at = b.access_ends_at + interval '10 days'
                         from public.teacher_access_invites i join tok t on t.invite = i.id, before_ext b where t.who = 'nw')
  and (pg_temp.mine('nw') ->> 'days_remaining')::int = 40, 'fim avança 10 dias (40 restantes)');
select pg_temp.expect(pg_temp.err(pg_temp.admin(format('select public.admin_extend_teacher_invite(%L, 365)',
  (select invite from tok where who = 'nw')))) like '%INVITE_EXTENSION_TOO_LONG%', 'prorrogação limitada a 1 ano à frente');
select pg_temp.expect(((pg_temp.admin(format('select public.admin_extend_teacher_invite(%L, 5)', (select invite from tok where who = 'nv'))))
  ->> 'duration_days')::int = 35, 'convite pendente: prorrogar aumenta a duração');
select pg_temp.expect(exists (select 1 from public.teacher_access_invite_actions a join tok t on t.invite = a.invite_id
                               where t.who = 'nw' and a.action = 'extend' and (a.details ->> 'days')::int = 10),
  'prorrogação registrada na auditoria');

\echo '--- 9. Novo link invalida o anterior'
create temp table regen as
  select pg_temp.admin(format('select public.admin_regenerate_teacher_invite_link(%L)', (select invite from tok where who = 'nv'))) r;
update auth.users set email_confirmed_at = now() where id = pg_temp.u('nv');
select pg_temp.expect(pg_temp.activate('nv', (select token from tok where who = 'nv')) ->> 'code' = 'invalid',
  'link antigo deixa de valer');
select pg_temp.expect((pg_temp.activate('nv', (select r ->> 'token' from regen)) ->> 'ok')::boolean
  and (pg_temp.mine('nv') ->> 'days_remaining')::int = 35, 'link novo ativa com a duração prorrogada');
select pg_temp.expect(pg_temp.err(pg_temp.admin(format('select public.admin_regenerate_teacher_invite_link(%L)',
  (select invite from tok where who = 'nw')))) like '%INVITE_NOT_PENDING%', 'convite já usado não gera link novo');

\echo '--- 10. Expiração: volta ao paywall, dados preservados'
insert into tok select 'ex', r ->> 'token', (r ->> 'invite_id')::uuid from pg_temp.invite('ex@invite.test', 7) r;
select pg_temp.activate('ex', (select token from tok where who = 'ex')) is not null;
select pg_temp.expect(pg_temp.gate('ex') = 'ok', 'convidada liberada antes de vencer');
update public.teacher_access_invites set activated_at = now() - interval '8 days', access_ends_at = now() - interval '1 day'
 where id = (select invite from tok where who = 'ex');
select pg_temp.expect(pg_temp.gate('ex') = 'subscription_required' and not public.teacher_has_pro_access(pg_temp.u('ex')),
  'ao vencer: portão subscription_required e sem Pro');
select pg_temp.expect(pg_temp.w_insert('ex') = '42501' and not pg_temp.reads('ex'), 'gravações e leituras pagas bloqueadas');
select pg_temp.expect((select count(*) from public.students where teacher_id = pg_temp.u('ex')) = 1,
  'dados cadastrados continuam guardados');
select pg_temp.expect(pg_temp.mine('ex') ->> 'status' = 'expired' and (pg_temp.mine('ex') ->> 'days_remaining')::int = 0,
  'my_teacher_invite: expired (tela de fim do período)');
select pg_temp.expect(pg_temp.err(pg_temp.invite('ex@invite.test', 30)) is null, 'super_admin pode criar outro convite para o e-mail');
select pg_temp.expect(pg_temp.activate('ex', (select r ->> 'token' from (select pg_temp.admin(format(
  'select public.admin_regenerate_teacher_invite_link(%L)', (select id from public.teacher_access_invites
   where email = 'ex@invite.test' and activated_at is null)))) s(r))) ->> 'code' = 'already_used_invite',
  'mas a mesma conta não acumula um segundo período (already_used_invite)');
select pg_temp.expect(pg_temp.admin(format('select public.admin_extend_teacher_invite(%L, 3)', (select invite from tok where who = 'ex'))) ? 'access_ends_at'
  and pg_temp.gate('ex') = 'ok' and (pg_temp.mine('ex') ->> 'days_remaining')::int = 3,
  'prorrogar um convite vencido conta a partir de agora e libera de novo');

\echo '--- 11. Revogação'
insert into tok select 'rv', r ->> 'token', (r ->> 'invite_id')::uuid from pg_temp.invite('rv@invite.test', 30) r;
select pg_temp.activate('rv', (select token from tok where who = 'rv')) is not null;
select pg_temp.expect(pg_temp.gate('rv') = 'ok', 'revogável liberada');
select pg_temp.expect(pg_temp.err(pg_temp.j('authenticated', pg_temp.u('rv'),
  format('select public.admin_revoke_teacher_invite(%L)', (select invite from tok where who = 'rv')))) like '42501:%',
  'professor não revoga');
select pg_temp.expect((pg_temp.admin(format('select public.admin_revoke_teacher_invite(%L, %L)',
  (select invite from tok where who = 'rv'), 'teste'))) ? 'revoked_at', 'super_admin revoga');
select pg_temp.expect(pg_temp.gate('rv') = 'subscription_required' and pg_temp.mine('rv') ->> 'status' = 'revoked',
  'acesso gratuito termina na hora');
select pg_temp.expect(pg_temp.err(pg_temp.admin(format('select public.admin_extend_teacher_invite(%L, 5)',
  (select invite from tok where who = 'rv')))) like '%INVITE_REVOKED%', 'convite revogado não é prorrogado');
insert into tok select 'le', r ->> 'token', (r ->> 'invite_id')::uuid from pg_temp.invite('le@invite.test', 30) r;
select pg_temp.admin(format('select public.admin_revoke_teacher_invite(%L)', (select invite from tok where who = 'le'))) is not null;
select pg_temp.expect(pg_temp.activate('le', (select token from tok where who = 'le')) ->> 'code' = 'invalid',
  'link de convite pendente revogado não ativa');

\echo '--- 12. Link vencido'
insert into tok select 'lk', r ->> 'token', (r ->> 'invite_id')::uuid from pg_temp.invite('ot@invite.test', 30) r;
update public.teacher_access_invites set link_expires_at = now() - interval '1 minute' where id = (select invite from tok where who = 'lk');
select pg_temp.expect(pg_temp.activate('ot', (select token from tok where who = 'lk')) ->> 'code' = 'link_expired'
  and pg_temp.gate('ot') = 'subscription_required', 'link vencido: link_expired, nada liberado');

\echo '--- 13. Conversão para assinatura paga'
insert into tok select 'cv', r ->> 'token', (r ->> 'invite_id')::uuid from pg_temp.invite('cv@invite.test', 30) r;
select pg_temp.activate('cv', (select token from tok where who = 'cv')) is not null;
select pg_temp.paid('cv');
select pg_temp.expect(pg_temp.gate('cv') = 'ok', 'assinou durante o convite: acesso ok');
select pg_temp.admin(format('select public.admin_revoke_teacher_invite(%L)', (select invite from tok where who = 'cv'))) is not null;
select pg_temp.expect(pg_temp.gate('cv') = 'ok' and public.teacher_has_pro_access(pg_temp.u('cv'))
  and (select status from public.billing_subscriptions where teacher_id = pg_temp.u('cv')) = 'active',
  'revogar/vencer o convite nunca tira o acesso nem altera a assinatura paga');
update public.teacher_access_invites set access_ends_at = now() - interval '1 day', activated_at = now() - interval '31 days'
 where email = 'nw@invite.test';
select pg_temp.paid('nw');
select pg_temp.expect(pg_temp.gate('nw') = 'ok' and pg_temp.w_insert('nw') = 'ok',
  'convite vencido + assinatura paga: segue liberado pela assinatura');

\echo '--- 14. Listagem do painel'
select pg_temp.expect((select count(*) from jsonb_array_elements(pg_temp.admin(
  $q$select jsonb_agg(to_jsonb(l)) from public.admin_list_teacher_invites() l$q$)) e
  where e ->> 'status' in ('pending','active','expired','revoked','link_expired')) =
  (select count(*) from public.teacher_access_invites), 'admin lista todos os convites com a situação');
select pg_temp.expect((select e ->> 'status' = 'active' and (e ->> 'days_remaining')::int = 35 and e ->> 'activated_at' is not null
                         from jsonb_array_elements(pg_temp.admin($q$select jsonb_agg(to_jsonb(l)) from public.admin_list_teacher_invites() l$q$)) e
                        where e ->> 'email' = 'nv@invite.test'),
  'situação, ativação, vencimento e dias restantes no painel');

\echo '--- 15. Barreiras do projeto'
select pg_temp.expect(not exists (select 1 from public.bloom_read_gate_rpc_review() r where r::text like '%invite%'),
  'bloqueio de leitura: nenhuma RPC de convite sem revisão');
select pg_temp.expect(to_regprocedure('public.bloom_student_exposure()') is null or not exists (select 1 from public.bloom_student_exposure()),
  'nenhuma função exposta ao papel do aluno');
select pg_temp.expect(not exists (select 1 from public.bloom_write_gate_unclassified() u where u::text like '%invite%'),
  'tabelas de convite classificadas no bloqueio de gravações');
