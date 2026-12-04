-- =========================================================================================
-- VERIFICAÇÃO (SOMENTE LEITURA) — Bloqueio de gravações por assinatura (20261207120000)
-- Nome sugerido: "Bloom — Bloqueio de gravações por assinatura (verificação)"
-- Um único SELECT. Rode ANTES de aplicar (mostra a previsão) e DEPOIS (mostra a situação real
-- e qualquer tabela sem classificação). Rode também depois de TODA migration que criar tabela
-- em public: a linha "sem_classificacao" precisa ser "-".
-- Não devolve e-mails, IDs ou corpos de funções. A seção "restritiva" mostra as definições
-- COMPLETAS das políticas RESTRICTIVE existentes: confira no editor, sem compartilhar.
-- =========================================================================================
with
-- Previsão antes da aplicação (depois dela vale a tabela bloom_write_gate_exemptions).
isentas_previstas as (
  select unnest(array[
    'profiles', 'settings', 'onboarding', 'teacher_preferences', 'notifications',
    'teacher_checklist_items', 'teacher_diagnostics',
    'teacher_subscriptions', 'billing_subscriptions', 'billing_events', 'billing_settings', 'user_roles',
    'bloom_security_audit', 'bloom_backfill_conflicts', 'bloom_write_gate_exemptions']) as tabela
),
tabelas as (
  select c.oid, c.relname as tabela, pg_get_userbyid(c.relowner) as dono,
         pg_has_role(current_user, c.relowner, 'USAGE') as pode_criar_gatilho,
         exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e') as extensao,
         exists (select 1 from isentas_previstas i where i.tabela = c.relname) as isenta_prevista,
         (select count(*) from pg_trigger t where t.tgrelid = c.oid and not t.tgisinternal
            and t.tgname in ('bloom_write_gate_ins', 'bloom_write_gate_upd', 'bloom_write_gate_del')) as gatilhos
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p')
),
aplicada as (
  select to_regprocedure('public.bloom_write_gate_status()') is not null as sim
)
select 1 as ordem, 'resumo' as secao, 'interruptor' as objeto,
       case when exists (select 1 from information_schema.columns where table_schema = 'public'
                           and table_name = 'billing_settings' and column_name = 'enforce_write_block')
            then 'enforce_write_block=' || (query_to_xml('select enforce_write_block from public.billing_settings', false, false, '')::text ~ '<enforce_write_block>true')::text
            else 'não aplicado ainda' end as situacao
union all
select 1, 'resumo', 'tabelas',
       format('total=%s | extensoes_ignoradas=%s | protegidas_previstas=%s | isentas_previstas=%s | com_3_gatilhos=%s | sem_permissao_de_dono=%s',
              count(*), count(*) filter (where extensao),
              count(*) filter (where not extensao and not isenta_prevista), count(*) filter (where not extensao and isenta_prevista),
              count(*) filter (where gatilhos = 3),
              count(*) filter (where not extensao and not isenta_prevista and not pode_criar_gatilho))
  from tabelas
union all
select 1, 'resumo', 'classificacao_real',
       case when (select sim from aplicada)
            then regexp_replace(query_to_xml('select status, count(*) as n from public.bloom_write_gate_status() group by 1 order by 1', false, false, '')::text, '\s+', ' ', 'g')
            else 'não aplicado ainda' end
union all
select 1, 'resumo', 'sem_classificacao',
       case when (select sim from aplicada)
            then coalesce(nullif(regexp_replace(regexp_replace(query_to_xml(
                   'select table_name || ''='' || status as t from public.bloom_write_gate_unclassified()', false, false, '')::text,
                   '<[^>]+>', ' ', 'g'), '\s+', ' ', 'g'), ' '), '-')
            else 'não aplicado ainda' end
union all
select 2, 'tabela', t.tabela,
       case when t.extensao then 'EXTENSAO (ignorada)'
            when t.isenta_prevista then 'ISENTA'
            else 'PROTEGIDA' end
       || ' | gatilhos=' || t.gatilhos || '/3 | dono=' || t.dono
       || case when not t.extensao and not t.isenta_prevista and not t.pode_criar_gatilho then ' | ALERTA: sem permissão de dono' end
  from tabelas t
union all
select 3, 'restritiva', p.schemaname || '.' || p.tablename || ' :: ' || p.policyname,
       format('%s | papeis=%s | USING=%s | WITH CHECK=%s', p.cmd, array_to_string(p.roles, ','),
              coalesce(p.qual, '-'), coalesce(p.with_check, '-'))
  from pg_policies p
 where p.permissive = 'RESTRICTIVE' and p.schemaname in ('public', 'storage')
union all
select 4, 'funcao', f.proname,
       format('security_definer=%s | exec authenticated=%s anon=%s', f.prosecdef,
              has_function_privilege('authenticated', f.oid, 'EXECUTE'), has_function_privilege('anon', f.oid, 'EXECUTE'))
  from pg_proc f join pg_namespace n on n.oid = f.pronamespace
 where n.nspname = 'public' and f.proname like any (array['app_write_allowed', 'bloom_write_gate%'])
union all
select 5, 'contas', 'portao (billing_access_gate agora)',
       coalesce((select string_agg(gate || '=' || n, ', ' order by gate) from (
                   select g.gate, count(*) as n
                     from public.teacher_subscriptions s
                     cross join lateral public.billing_access_gate(s.teacher_id) g
                    group by g.gate) x), '-')
       || ' | bloqueadas se o interruptor for ligado agora=' ||
       (select count(*) from public.teacher_subscriptions s
         cross join lateral public.billing_access_gate(s.teacher_id) g
         where g.gate not in ('ok', 'trial'))::text
order by 1, 3;
