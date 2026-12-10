-- ============================================================================
-- PORTAL DO ALUNO E JOGOS PARA TODOS OS PLANOS — 20261225120000 (contas simuladas)
-- NUNCA executar no Supabase de produção: este roteiro INSERE dados de teste.
-- Rode com tests/sql/portal_games_all_plans.run.sh. Cada linha deve começar com OK.
-- Fase 'before' (antes da migration) e 'after' (depois): psql -v phase=before|after
-- ============================================================================
\set QUIET on
set client_min_messages = warning;
\pset tuples_only on
\pset format unaligned

create function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
create function pg_temp.u(p text) returns uuid language sql as $$ select md5('bloom-plans-' || p)::uuid $$;
create function pg_temp.st(p text) returns uuid language sql as $$ select md5('bloom-plans-student-' || p)::uuid $$;
create function pg_temp.q(p_role text, p_uid uuid, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims',
    case when p_uid is null then json_build_object('role', p_role)::text
         else json_build_object('sub', p_uid, 'role', p_role)::text end, true);
  perform set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
  perform set_config('role', p_role, true);
  if p_sql ~* '^\s*(insert|update|delete)' and p_sql !~* '\mreturning\M' then execute p_sql; v := 'ok';
  else execute p_sql into v; end if;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return coalesce(v, '<null>');
exception when others then
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return sqlstate || ':' || sqlerrm;
end $$;
create function pg_temp.r(p text, p_sql text) returns text language sql as $$ select pg_temp.q('authenticated', pg_temp.u(p), p_sql) $$;
create function pg_temp.gate(p text) returns text language sql as $$ select gate from public.billing_access_gate(pg_temp.u(p)) $$;
-- emite o código do portal para o próprio aluno (como a aba Acesso do professor)
create function pg_temp.issue(p text, p_student uuid) returns text language sql as $$
  select pg_temp.r(p, format($q$select (code is not null)::text from public.student_portal_issue_code(%L, %L)$q$,
                              p_student, p || '.aluno@plans.test')) $$;
-- cria e edita um jogo interativo e lê os próprios jogos
create function pg_temp.games(p text) returns text language sql as $$
  select pg_temp.r(p, format($q$insert into public.interactive_games (kind, title) values ('quiz', 'Quiz %s')$q$, p))
      || '/' || pg_temp.r(p, format($q$update public.interactive_games set title = 'Quiz editado %s' where title = 'Quiz %s'$q$, p, p))
      || '/' || pg_temp.r(p, format($q$select count(*) from public.interactive_games where title = 'Quiz editado %s'$q$, p)) $$;

\if :{?phase}
\else
\set phase after
\endif

select (:'phase' = 'before') as is_before \gset

\if :is_before
\o /dev/null
-- ---------------------------------------------------------------------------------------
-- Contas simuladas
--   fr antiga no plano free (sem exigência de assinatura: acesso válido, plano inferior ao Pro)
--   pa paga ativa (Pro)      tr teste confirmado      lv paga vencida
--   ne nunca assinou          mp Pro manual            ex isenta (convidada)
-- ---------------------------------------------------------------------------------------
insert into auth.users (id, email, created_at)
  select pg_temp.u(x), x || '@plans.test', case when x = 'fr' then now() - interval '90 days' else now() end
    from unnest(array['fr','pa','tr','lv','ne','mp','ex']) x;
insert into public.profiles (id) select pg_temp.u(x) from unnest(array['fr','pa','tr','lv','ne','mp','ex']) x on conflict do nothing;
insert into public.onboarding (teacher_id, answers) select pg_temp.u(x), '{}'::jsonb from unnest(array['fr','pa','tr','lv','ne','mp','ex']) x;
update public.teacher_subscriptions set created_at = now() - interval '90 days' where teacher_id = pg_temp.u('fr');
update public.teacher_subscriptions set subscription_exempt = true where teacher_id = pg_temp.u('ex');
update public.teacher_subscriptions set plan = 'pro', access_source = 'manual' where teacher_id = pg_temp.u('mp');
update public.billing_settings set require_subscription_since = now() - interval '1 hour',
       require_subscription_for_new_accounts = true, enforce_write_block = false;
select public.billing_register_checkout(pg_temp.u('tr'), 'bill_ptr', null, 'CARD', 8900, false, true);
select public.billing_apply_event(jsonb_build_object('event_id', 'pev_tr', 'event_type', 'subscription.trial_started', 'dev_mode', false,
  'occurred_at', now(), 'checkout_id', 'bill_ptr', 'subscription_id', 'subs_ptr', 'payload', '{}'::jsonb,
  'method', 'CARD', 'trial_ends_at', now() + interval '4 days', 'payment_amount_cents', 0));
select public.billing_register_checkout(pg_temp.u(x), 'bill_p' || x, null, 'PIX', 7880, false) from unnest(array['pa','lv']) x;
select public.billing_apply_event(jsonb_build_object('event_id', 'pev_' || x, 'event_type', 'subscription.completed', 'dev_mode', false,
  'occurred_at', now(), 'checkout_id', 'bill_p' || x, 'subscription_id', 'subs_p' || x, 'payload', '{}'::jsonb,
  'method', 'PIX', 'period_end', now() + interval '20 days')) from unnest(array['pa','lv']) x;
update public.billing_subscriptions set current_period_end = now() - interval '40 days', grace_until = now() - interval '30 days'
 where provider_checkout_id = 'bill_plv';
-- um aluno por professor (gravado pelo sistema)
insert into public.students (id, teacher_id, full_name)
  select pg_temp.st(x), pg_temp.u(x), 'Aluno ' || x from unnest(array['fr','pa','tr','lv','ne','mp','ex']) x;
\o

\echo '--- Situação de cada conta'
select pg_temp.expect(pg_temp.gate('fr') = 'ok' and (select plan from public.teacher_subscriptions where teacher_id = pg_temp.u('fr')) = 'free',
  'Conta antiga no plano free (inferior ao Pro) com acesso válido: portão ok');
select pg_temp.expect(pg_temp.gate('pa') = 'ok' and pg_temp.gate('tr') = 'trial' and pg_temp.gate('mp') = 'ok' and pg_temp.gate('ex') = 'ok',
  'Paga ativa, teste, Pro manual e isenta: liberadas pelo paywall');
select pg_temp.expect(pg_temp.gate('lv') = 'subscription_required' and pg_temp.gate('ne') = 'subscription_required',
  'Vencida e sem assinatura: subscription_required');

\echo '--- Antes (portal desligado, como hoje em produção)'
select pg_temp.expect(pg_temp.r('pa', 'select public.student_portal_available()::text') = 'false'
  and pg_temp.issue('pa', pg_temp.st('pa')) like '42501:portal_disabled%',
  'Antes: até a assinante Pro recebe portal_disabled (a única trava era o interruptor global, não o plano)');
select pg_temp.expect(pg_temp.games('fr') = 'ok/ok/1' and pg_temp.games('pa') = 'ok/ok/1',
  'Antes: Jogos já funcionavam no plano free ativo e no Pro (sem trava por plano)');
\else

\echo '--- Depois (20261225120000 aplicada)'
select pg_temp.expect(pg_temp.r(x, 'select public.student_portal_available()::text') = 'true',
  'Portal disponível para ' || x) from unnest(array['fr','pa','tr','mp','ex']) x;
select pg_temp.expect(pg_temp.issue(x, pg_temp.st(x)) = 'true',
  'Portal: ' || x || ' emite o código de acesso do próprio aluno') from unnest(array['fr','pa','tr','mp','ex']) x;
select pg_temp.expect(pg_temp.issue(x, pg_temp.st(x)) like '42501:%ACCESS_SUBSCRIPTION_REQUIRED%',
  'Portal: ' || x || ' (sem acesso válido) é recusado pelo paywall: ' || pg_temp.issue(x, pg_temp.st(x)))
  from unnest(array['lv','ne']) x;
select pg_temp.expect(pg_temp.r(x, 'select count(*) from public.student_portal_accounts') = '0',
  'Portal: ' || x || ' não lê as tabelas do portal') from unnest(array['lv','ne']) x;
select pg_temp.expect(pg_temp.games(x) like 'ok/ok/1', 'Jogos: ' || x || ' cria, edita e lê o próprio jogo')
  from unnest(array['tr','mp','ex']) x;
select pg_temp.expect(pg_temp.games(x) like '42501:%', 'Jogos: ' || x || ' (sem acesso válido) não cria jogos: ' || pg_temp.games(x))
  from unnest(array['lv','ne']) x;
select pg_temp.expect(pg_temp.r(x, 'select count(*) from public.interactive_games') = '0',
  'Jogos: ' || x || ' não lê jogos') from unnest(array['lv','ne']) x;

\echo '--- Isolamento entre professores'
select pg_temp.expect(pg_temp.issue('pa', pg_temp.st('tr')) like '42501:student_not_found%',
  'Portal: professor não emite código para aluno de outro professor');
select pg_temp.expect(pg_temp.r('pa', 'select count(*) from public.student_portal_accounts') = '1'
  and pg_temp.r('pa', format('select count(*) from public.student_portal_accounts where teacher_id <> %L', pg_temp.u('pa'))) = '0',
  'Portal: professor vê só os próprios acessos de alunos');
select pg_temp.expect(pg_temp.r('pa', 'select count(*) from public.interactive_games') = '1'
  and pg_temp.r('pa', format($q$update public.interactive_games set title = 'invadido' where teacher_id = %L returning id$q$, pg_temp.u('tr'))) = '<null>',
  'Jogos: professor lê só os próprios jogos e não altera jogos de outro');

\echo '--- Aluno'
select pg_temp.expect(
  pg_temp.q('service_role', null, format($q$select count(*) from public.student_portal_claim_code(
      (select code_hash from public.student_portal_accounts where student_id = %L))$q$, pg_temp.st('pa'))) = '1',
  'Ativação do aluno (backend com service role) aceita o código emitido pela professora');
select pg_temp.expect(pg_temp.q('bloom_student', pg_temp.u('pa'), 'select count(*) from public.interactive_games') like '42501:%'
  and pg_temp.q('bloom_student', pg_temp.u('pa'), 'select count(*) from public.students') like '42501:%',
  'Papel do aluno continua sem acesso direto às tabelas (só RPCs student_portal_*)');
select pg_temp.expect(not exists (select 1 from public.bloom_student_isolation_status() s where s.status <> 'ok' and s.table_name not like 'zz\_%')
  and not exists (select 1 from public.bloom_student_exposure()),
  'Isolamento do aluno intacto (isolation_status só ok fora das fixtures zz_ do teste; exposure vazio)');
\endif
