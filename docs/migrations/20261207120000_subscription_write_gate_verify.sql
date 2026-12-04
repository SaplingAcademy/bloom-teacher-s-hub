-- =========================================================================================
-- VERIFICAÇÃO (SOMENTE LEITURA) — Bloqueio de gravações por assinatura (20261207120000)
-- Nome sugerido: "Bloom — Bloqueio de gravações por assinatura (verificação)"
-- Um único SELECT. Rode ANTES de aplicar (a coluna "situacao" mostra o que a migration fará) e
-- DEPOIS (tudo deve aparecer como aplicado). Não devolve e-mails, IDs ou corpos de funções.
-- A seção "restritiva" mostra as definições COMPLETAS das políticas RESTRICTIVE existentes:
-- confira no editor; não é preciso compartilhar esse trecho.
-- =========================================================================================
with
isentas as (
  select unnest(array[
    'profiles', 'settings', 'onboarding', 'teacher_preferences', 'notifications',
    'teacher_checklist_items', 'teacher_diagnostics',
    'teacher_subscriptions', 'billing_subscriptions', 'billing_events', 'billing_settings', 'user_roles',
    'bloom_security_audit', 'bloom_backfill_conflicts']) as tabela
),
tabelas as (
  select c.oid, c.relname as tabela, pg_get_userbyid(c.relowner) as dono,
         pg_has_role(current_user, c.relowner, 'USAGE') as pode_criar_gatilho,
         exists (select 1 from isentas i where i.tabela = c.relname) as isenta,
         exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'bloom_write_gate'
                   and not t.tgisinternal) as tem_gatilho
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p')
)
select 1 as ordem, 'resumo' as secao, 'interruptor' as objeto,
       case when exists (select 1 from information_schema.columns where table_schema = 'public'
                           and table_name = 'billing_settings' and column_name = 'enforce_write_block')
            then 'enforce_write_block=' || (query_to_xml('select enforce_write_block from public.billing_settings', false, false, '')::text ~ '<enforce_write_block>true')::text
            else 'coluna ainda não existe (antes da aplicação)' end as situacao
union all
select 1, 'resumo', 'tabelas',
       format('total=%s | cobertas=%s | isentas=%s | com_gatilho=%s | sem_permissao_de_dono=%s',
              count(*), count(*) filter (where not isenta), count(*) filter (where isenta),
              count(*) filter (where tem_gatilho), count(*) filter (where not pode_criar_gatilho))
  from tabelas
union all
select 1, 'resumo', 'isentas_inexistentes',
       coalesce((select string_agg(i.tabela, ', ') from isentas i
                  where not exists (select 1 from tabelas t where t.tabela = i.tabela)), '-')
union all
select 2, 'tabela', t.tabela,
       case when t.isenta then 'ISENTA (gravação sempre liberada)' else 'COBERTA pelo bloqueio' end
       || ' | gatilho=' || case when t.tem_gatilho then 'aplicado' else 'ausente' end
       || ' | dono=' || t.dono
       || case when not t.pode_criar_gatilho then ' | ALERTA: sem permissão de dono' end
       || case when t.isenta and t.tem_gatilho then ' | ALERTA: isenta com gatilho' end
       || case when not t.isenta and not t.tem_gatilho
                and exists (select 1 from pg_proc where proname = 'bloom_write_gate_guard')
               then ' | ALERTA: coberta sem gatilho' end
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
 where n.nspname = 'public'
   and f.proname in ('app_write_allowed', 'bloom_write_gate_guard', 'bloom_write_gate_bucket', 'bloom_write_gate_exempt_tables')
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
