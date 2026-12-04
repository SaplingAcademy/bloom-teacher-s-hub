-- =========================================================================================
-- VERIFICAÇÃO (SOMENTE LEITURA) — Bloom Student (portal do aluno)           20261208120000
-- Nome sugerido no SQL Editor: "Bloom Student — portal do aluno (verificação)"
-- Um único SELECT. Antes de aplicar: mostra os gatilhos de auth.users e as tabelas que eles
-- gravam (a migration guarda todas). Depois: interruptor, isolamento por tabela, guardas de
-- identidade, contas de aluno com rastro de professor (precisa ser 0) e permissões das RPCs.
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
order by 1, 3;
