-- =========================================================================================
-- DIAGNÓSTICO (SOMENTE LEITURA) — conta de aluno do Bloom Student caiu no Teacher's Hub
-- Rodar no SQL Editor do Supabase. Só SELECTs: não grava, não altera contas nem permissões.
-- Antes: troque ALUNO@EXEMPLO.COM pelo e-mail do aluno (aparece 1 vez, no CTE "alvo").
-- Esperado para uma conta de aluno correta: todas as linhas com "ok".
-- =========================================================================================
with alvo as (select lower(btrim('ALUNO@EXEMPLO.COM')) as email),
u as (select x.* from auth.users x join alvo on lower(x.email) = alvo.email),
a as (select s.* from public.student_portal_accounts s join alvo on s.email = alvo.email)
select '1_auth_usuario' as item,
       coalesce((select id::text from u), '-') as detalhe,
       case when not exists (select 1 from u) then 'AUSENTE (ativação não concluída ou e-mail diferente)'
            when (select count(*) from u) > 1 then 'DUPLICADO'
            else 'ok' end as resultado
union all
select '2_claim_role (JWT role = auth.users.role)', coalesce((select role from u), '-'),
       case when (select role from u) = 'bloom_student' then 'ok' else 'ERRADO: deveria ser bloom_student' end
union all
select '3_app_metadata.bloom_account', coalesce((select raw_app_meta_data ->> 'bloom_account' from u), '-'),
       case when (select raw_app_meta_data ->> 'bloom_account' from u) = 'student' then 'ok' else 'ERRADO: deveria ser student' end
union all
select '4_app_metadata.student_portal_account_id', coalesce((select raw_app_meta_data ->> 'student_portal_account_id' from u), '-'),
       case when (select raw_app_meta_data ->> 'student_portal_account_id' from u) = (select id::text from a) then 'ok' else 'NAO_CONFERE com student_portal_accounts.id' end
union all
select '5_conta_portal (status / user_id)', coalesce((select status || ' / ' || coalesce(user_id::text, 'null') from a), '-'),
       case when (select status from a) = 'active' and (select user_id from a) = (select id from u) then 'ok' else 'CONFERIR' end
union all
select '6_rastro_de_professor_em_public (profiles, settings, ranking, teacher_subscriptions, user_roles...)',
       coalesce((select string_agg(f, ', ') from u, public.bloom_student_footprint(u.id) f), '-'),
       case when exists (select 1 from u, public.bloom_student_footprint(u.id) f) then 'PROBLEMA: aluno com linha de professor'
            else 'ok' end
union all
select '7_guarda_de_identidade_nas_tabelas_do_cadastro', coalesce((
         select string_agg(t::text, ', ') from public.bloom_student_identity_tables() t
          where not exists (select 1 from pg_trigger g where g.tgrelid = t and g.tgname = 'aaa_bloom_student_identity_guard')), '-'),
       case when exists (select 1 from public.bloom_student_identity_tables() t
                          where not exists (select 1 from pg_trigger g where g.tgrelid = t and g.tgname = 'aaa_bloom_student_identity_guard'))
            then 'PROBLEMA: tabela gravada no cadastro sem guarda' else 'ok' end
union all
select '8_exposicao_do_papel_aluno', coalesce((select string_agg(kind || ' ' || object_name, ', ') from public.bloom_student_exposure()), '-'),
       case when exists (select 1 from public.bloom_student_exposure()) then 'PROBLEMA' else 'ok' end
union all
select '9_isolamento_das_tabelas', coalesce((select string_agg(table_name || '=' || status, ', ') from public.bloom_student_isolation_status() where status <> 'ok'), '-'),
       case when exists (select 1 from public.bloom_student_isolation_status() where status <> 'ok') then 'PROBLEMA' else 'ok' end
union all
select '10_papel_bloom_student_sem_privilegio_em_tabelas',
       coalesce((select string_agg(table_name, ', ') from information_schema.role_table_grants
                  where grantee = 'bloom_student' and table_schema = 'public'), '-'),
       case when exists (select 1 from information_schema.role_table_grants where grantee = 'bloom_student' and table_schema = 'public')
            then 'PROBLEMA' else 'ok' end
union all
select '11_portal_global', (select enabled::text from public.student_portal_settings limit 1), 'informativo';

-- 12. Gatilhos de auth.users e o que gravam (informativo: confirmar quais tabelas o cadastro toca).
select t.tgname as gatilho, p.proname as funcao,
       (select string_agg(distinct lower(m[2]), ', ')
          from regexp_matches(p.prosrc, 'insert\s+into\s+("?[a-z_][a-z0-9_]*"?\s*\.\s*)?"?([a-z_][a-z0-9_]*)"?', 'gi') m) as grava_em
  from pg_trigger t join pg_proc p on p.oid = t.tgfoid
 where t.tgrelid = 'auth.users'::regclass and not t.tgisinternal;

-- 13. (tabelas do Supabase Auth; não existem no banco local de testes) Quem entrou neste navegador/horário: logins e sessões das últimas 6 horas (ajuste a janela).
--     Se o aluno não aparece logando e a professora aparece, o painel exibido era a sessão da professora.
select e.created_at, e.payload ->> 'action' as acao, e.payload ->> 'actor_username' as conta,
       (select x.role from auth.users x where x.id::text = e.payload ->> 'actor_id') as papel, e.ip_address
  from auth.audit_log_entries e
 where e.created_at > now() - interval '6 hours'
   and e.payload ->> 'action' in ('login', 'logout', 'user_signedup', 'token_refreshed', 'user_modified')
 order by e.created_at desc
 limit 100;

select s.created_at, s.updated_at, x.email, x.role,
       (to_jsonb(s) ->> 'user_agent') as user_agent, (to_jsonb(s) ->> 'ip') as ip
  from auth.sessions s join auth.users x on x.id = s.user_id
 where s.created_at > now() - interval '6 hours' or s.updated_at > now() - interval '6 hours'
 order by coalesce(s.updated_at, s.created_at) desc
 limit 50;
