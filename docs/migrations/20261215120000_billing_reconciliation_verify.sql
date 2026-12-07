-- Verificação SOMENTE LEITURA de 20261215120000_billing_reconciliation_manual.sql
-- Todas as linhas devem retornar ok = true. Não grava nada.
select 'funções da conciliação instaladas' as item,
       to_regprocedure('public.billing_reconcile_begin(boolean, text, text, uuid, integer)') is not null
       and to_regprocedure('public.billing_reconcile_finish(uuid, text, integer, integer, integer, integer, text)') is not null
       and to_regprocedure('public.billing_raise_alert(text, text, text, boolean, uuid, text, jsonb)') is not null
       and to_regprocedure('public.billing_reconcile_candidates(boolean, integer)') is not null
       and to_regprocedure('public.billing_reconcile_record_check(uuid, uuid, text, text, boolean, text[])') is not null
       and to_regprocedure('public.billing_reconcile_scan(boolean)') is not null
       and to_regprocedure('public.billing_admin_reprocess_event(text, uuid, text)') is not null
       and to_regprocedure('public.billing_admin_resolve_alert(uuid, uuid, text)') is not null
       and to_regprocedure('public.billing_admin_record_action(uuid, text, text, jsonb)') is not null as ok
union all
select 'funções só para service_role (nunca professor/anon)',
       not exists (
         select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public'
            and (p.proname like 'billing_reconcile_%' or p.proname like 'billing_admin_%' or p.proname = 'billing_raise_alert')
            and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute')))
union all
select 'tabelas novas: RLS ativa e sem acesso para professor/anon',
       (select bool_and(c.relrowsecurity) from pg_class c
         where c.oid in ('public.billing_reconcile_runs'::regclass, 'public.billing_reconcile_checks'::regclass,
                         'public.billing_alerts'::regclass, 'public.billing_admin_actions'::regclass))
       and not exists (
         select 1 from unnest(array['public.billing_reconcile_runs', 'public.billing_reconcile_checks',
                                    'public.billing_alerts', 'public.billing_admin_actions']) t
          where has_table_privilege('authenticated', t, 'select,insert,update,delete')
             or has_table_privilege('anon', t, 'select,insert,update,delete'))
union all
select 'uma única execução em andamento por ambiente',
       to_regclass('public.billing_reconcile_runs_one_running') is not null
union all
select 'uma pendência aberta por chave',
       to_regclass('public.billing_alerts_one_open') is not null
union all
select 'regras de webhook inalteradas (conciliação usa billing_apply_event)',
       position('duplicate_subscription' in pg_get_functiondef('public.billing_process_event(text)'::regprocedure)) > 0
       and position('ignored_cancelled' in pg_get_functiondef('public.billing_process_event(text)'::regprocedure)) > 0
union all
select 'tabelas novas classificadas no bloqueio de gravações',
       not exists (select 1 from public.bloom_write_gate_unclassified())
union all
select 'nenhuma execução presa (reserva vencida há mais de 1 h)',
       not exists (select 1 from public.billing_reconcile_runs where status = 'running' and lease_expires_at < now() - interval '1 hour');
