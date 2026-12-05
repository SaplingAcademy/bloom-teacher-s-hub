-- =========================================================================================
-- VERIFICAÇÃO (SOMENTE LEITURA) — Bloom Student (portal do aluno)           20261208120000
-- Nome sugerido no SQL Editor: "Bloom Student — portal do aluno (verificação)"
-- Um único SELECT. Antes de aplicar: mostra os gatilhos de auth.users e as tabelas que eles
-- gravam (a migration guarda todas). Depois: interruptor, isolamento por tabela, guardas de
-- identidade, contas de aluno com rastro de professor (precisa ser 0) e permissões das RPCs.
-- Papel do aluno: existe, só o authenticator assume, e "exposicao_aluno" precisa ser "-"
-- (nenhuma tabela/view/sequência de public/storage nem RPC SECURITY DEFINER fora das 8 do aluno).
-- Antes de aplicar: "definer_publico" conta as RPCs SECURITY DEFINER de public executáveis por
-- PUBLIC (serão convertidas) e "definer_sem_permissao" lista as que pertencem a outro dono
-- (a migration aborta se o aluno puder executá-las). "schemas_api" mostra os schemas expostos
-- pelo PostgREST (pgrst.db_schemas), quando configurados no banco. "pre_requisito" (antes de
-- aplicar): o usuário precisa de CREATEROLE e dos privilégios do supautils.privileged_role, e
-- "possivel_hook_de_token" lista funções que parecem um Custom Access Token Hook (se houver um
-- ativo em Authentication → Hooks, ele precisa manter o claim role = 'bloom_student').
-- Não devolve e-mails, códigos, IDs de pessoas nem corpos de funções.
-- =========================================================================================
with
aplicada as (select to_regprocedure('public.bloom_student_isolation_status()') is not null as sim),
gatilhos_auth as (
  select t.tgname, p.proname,
         (p.prosrc ~* '\mexecute\M') as dinamico,
         (select string_agg(distinct lower(m[2]), ',')
            from regexp_matches(p.prosrc, 'insert\s+into\s+("?[a-z_][a-z0-9_]*"?\s*\.\s*)?"?([a-z_][a-z0-9_]*)"?', 'gi') m) as grava
    from pg_trigger t join pg_proc p on p.oid = t.tgfoid
   where t.tgrelid = 'auth.users'::regclass and not t.tgisinternal
)
select 1 as ordem, 'resumo' as secao, 'aplicada' as objeto,
       case when (select sim from aplicada) then 'sim' else 'não aplicada ainda' end as situacao
union all
select 1, 'resumo', 'interruptor',
       case when to_regclass('public.student_portal_settings') is not null
            then 'enabled=' || (query_to_xml('select enabled from public.student_portal_settings', false, false, '')::text ~ '<enabled>true')::text
            else '-' end
union all
select 1, 'resumo', 'isolamento',
       case when (select sim from aplicada)
            then regexp_replace(regexp_replace(query_to_xml('select status, count(*) as n from public.bloom_student_isolation_status() group by 1 order by 1', false, false, '')::text, '<[^>]+>', ' ', 'g'), '\s+', ' ', 'g')
            else '-' end
union all
select 1, 'resumo', 'isolamento_pendente',
       case when (select sim from aplicada)
            then coalesce(nullif(regexp_replace(regexp_replace(query_to_xml(
                   'select table_name || ''='' || status as t from public.bloom_student_isolation_status() where status <> ''ok''', false, false, '')::text,
                   '<[^>]+>', ' ', 'g'), '\s+', ' ', 'g'), ' '), '-')
            else '-' end
union all
select 1, 'resumo', 'contas_aluno',
       case when to_regclass('public.student_portal_accounts') is not null
            then regexp_replace(regexp_replace(query_to_xml('select status, count(*) as n from public.student_portal_accounts group by 1 order by 1', false, false, '')::text, '<[^>]+>', ' ', 'g'), '\s+', ' ', 'g')
            else '-' end
union all
-- Alunos ativos nunca podem ter perfil, plano ou papel de professor: precisa ser 0.
select 1, 'resumo', 'alunos_com_rastro_de_professor',
       case when to_regclass('public.student_portal_accounts') is not null
            then regexp_replace(query_to_xml('select count(*) as n from public.student_portal_accounts a where a.user_id is not null and (
                     exists (select 1 from public.profiles p where p.id = a.user_id)
                     or exists (select 1 from public.teacher_subscriptions s where s.teacher_id = a.user_id)
                     or exists (select 1 from public.user_roles r where r.user_id = a.user_id))', false, false, '')::text, '^.*<n>([0-9]+)</n>.*$', '\1')
            else '-' end
union all
select 2, 'auth_trigger', g.tgname, format('funcao=%s | sql_dinamico=%s | grava=%s', g.proname, g.dinamico, coalesce(g.grava, '-'))
  from gatilhos_auth g
union all
select 3, 'guarda_identidade', t.tgrelid::regclass::text, 'aaa_bloom_student_identity_guard'
  from pg_trigger t where t.tgname = 'aaa_bloom_student_identity_guard' and not t.tgisinternal
union all
select 4, 'storage', 'bloom_student_deny_storage',
       case when exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'bloom_student_deny_storage')
            then 'presente' else 'ausente' end
union all
select 5, 'funcao', f.proname,
       format('security_definer=%s | exec authenticated=%s anon=%s service_role=%s', f.prosecdef,
              has_function_privilege('authenticated', f.oid, 'EXECUTE'), has_function_privilege('anon', f.oid, 'EXECUTE'),
              has_function_privilege('service_role', f.oid, 'EXECUTE'))
  from pg_proc f join pg_namespace n on n.oid = f.pronamespace
 where n.nspname = 'public' and f.proname like 'student_portal%'
union all
select 6, 'papel_aluno', 'bloom_student',
       case when to_regrole('bloom_student') is null then 'ausente'
            else format('authenticator_assume=%s | login=%s | atributos=%s | herda=%s',
                        pg_has_role('authenticator', 'bloom_student', 'MEMBER'),
                        (select rolcanlogin from pg_roles where rolname = 'bloom_student'),
                        (select rolsuper or rolcreaterole or rolcreatedb or rolbypassrls or rolreplication from pg_roles where rolname = 'bloom_student'),
                        coalesce((select string_agg(pg_get_userbyid(m.roleid), ',') from pg_auth_members m where m.member = to_regrole('bloom_student')), '-'))
       end
union all
select 6, 'papel_aluno', 'exposicao_aluno',
       case when to_regprocedure('public.bloom_student_exposure()') is null then '-'
            else coalesce(nullif(btrim(regexp_replace(regexp_replace(query_to_xml(
                   'select kind || '' '' || object_name as x from public.bloom_student_exposure()', false, false, '')::text,
                   '<[^>]+>', ' ', 'g'), '\s+', ' ', 'g')), ''), '-') end
union all
select 6, 'papel_aluno', 'definer_publico',
       (select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.prosecdef and p.prokind in ('f', 'p')
           and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
           and (p.proacl is null or exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0 and a.privilege_type = 'EXECUTE')))
union all
select 6, 'papel_aluno', 'definer_sem_permissao',
       coalesce((select string_agg(p.proname || ' (dono ' || pg_get_userbyid(p.proowner) || ')', ', ')
                   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'public' and p.prosecdef and p.prokind in ('f', 'p')
                    and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
                    and not pg_has_role(current_user, p.proowner, 'USAGE')
                    and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')), '-')
union all
select 6, 'papel_aluno', 'funcoes_convertidas',
       case when to_regclass('public.bloom_student_public_execute_backup') is null then '-'
            else regexp_replace(query_to_xml('select count(*) as n from public.bloom_student_public_execute_backup', false, false, '')::text, '^.*<n>([0-9]+)</n>.*$', '\1') end
union all
-- Pré-requisitos da concessão bloom_student → authenticator no Supabase hospedado (ver migration).
select 0, 'pre_requisito', 'servidor_e_papel',
       format('versao=%s | usuario=%s | createrole=%s | supautils.privileged_role=%s | usuario_privilegiado=%s',
              current_setting('server_version'), current_user,
              (select rolsuper or rolcreaterole from pg_roles where rolname = current_user),
              coalesce(nullif(current_setting('supautils.privileged_role', true), ''), '-'),
              coalesce((select pg_has_role(current_user, r.oid, 'USAGE')::text from pg_roles r
                         where r.rolname = current_setting('supautils.privileged_role', true)), '-'))
union all
select 0, 'pre_requisito', 'authenticator_reservado',
       coalesce((select x from unnest(string_to_array(replace(current_setting('supautils.reserved_roles', true), ' ', ''), ',')) x
                  where x like 'authenticator%' limit 1), '-')
       || ' (com * o papel privilegiado pode conceder papéis ao authenticator)'
union all
-- Um Custom Access Token Hook pode reescrever o claim role: precisa preservar "bloom_student".
select 0, 'pre_requisito', 'possivel_hook_de_token',
       coalesce((select string_agg(p.oid::regprocedure::text, ', ')
                   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname not in ('pg_catalog', 'information_schema', 'auth', 'storage', 'extensions', 'graphql', 'graphql_public', 'realtime', 'vault', 'pgsodium')
                    and p.pronargs = 1 and p.proargtypes[0] = 'jsonb'::regtype and p.prorettype = 'jsonb'::regtype
                    and to_regrole('supabase_auth_admin') is not null
                    and has_function_privilege('supabase_auth_admin', p.oid, 'EXECUTE')
                    and not has_function_privilege('anon', p.oid, 'EXECUTE')), '-')
union all
select 7, 'schemas_api', 'pgrst.db_schemas',
       coalesce((select string_agg(substr(c, length('pgrst.db_schemas=') + 1), ' ')
                   from pg_db_role_setting s cross join lateral unnest(s.setconfig) c
                  where s.setrole = to_regrole('authenticator') and c like 'pgrst.db_schemas=%'), 'não configurado no banco (padrão do painel: public, graphql_public)')
order by 1, 3;
