-- Verificação SOMENTE LEITURA de 20261214120000_billing_single_subscription_manual.sql
-- Todas as linhas devem retornar ok = true. Não grava nada.
select 'funções de checkout único e duplicatas instaladas' as item,
       to_regprocedure('public.billing_claim_checkout(uuid, boolean, text, boolean, integer)') is not null
       and to_regprocedure('public.billing_register_claimed_checkout(uuid, uuid, text, text, text, integer, boolean, boolean, text)') is not null
       and to_regprocedure('public.billing_release_checkout_claim(uuid, boolean, uuid)') is not null
       and to_regprocedure('public.billing_duplicate_cancel_target(text, boolean)') is not null
       and to_regprocedure('public.billing_duplicate_record_cancel(uuid, boolean, text)') is not null as ok
union all
select 'funções de cobrança só para service_role (nunca professor/anon)',
       not exists (
         select 1 from unnest(array[
           'public.billing_claim_checkout(uuid, boolean, text, boolean, integer)',
           'public.billing_register_claimed_checkout(uuid, uuid, text, text, text, integer, boolean, boolean, text)',
           'public.billing_release_checkout_claim(uuid, boolean, uuid)',
           'public.billing_duplicate_cancel_target(text, boolean)',
           'public.billing_duplicate_record_cancel(uuid, boolean, text)',
           'public.billing_process_event(text)']) f
          where has_function_privilege('authenticated', f::regprocedure, 'execute')
             or has_function_privilege('anon', f::regprocedure, 'execute'))
union all
select 'status duplicate permitido e sem acesso',
       pg_get_constraintdef((select oid from pg_constraint where conname = 'billing_subscriptions_status_check')) like '%duplicate%'
       and not public.billing_has_access('duplicate', 'CARD', null, now() + interval '30 days', now())
       and not public.billing_trial_access('duplicate', null, now() + interval '3 days', null, now())
union all
select 'concessão do Pro nunca dispara para duplicate',
       exists (select 1 from pg_trigger t where t.tgname = 'billing_subscriptions_grant_paid_access' and not t.tgisinternal
                 and pg_get_triggerdef(t.oid) not like '%duplicate%')
union all
select 'webhook identifica duplicatas sob trava por professor',
       position('billing_teacher:' in pg_get_functiondef('public.billing_process_event(text)'::regprocedure)) > 0
       and position('duplicate_subscription' in pg_get_functiondef('public.billing_process_event(text)'::regprocedure)) > 0
union all
select 'reservas e auditoria: RLS ativa, sem acesso para professor/anon',
       (select bool_and(c.relrowsecurity) from pg_class c
         where c.oid in ('public.billing_checkout_leases'::regclass, 'public.billing_duplicate_subscriptions'::regclass))
       and not has_table_privilege('authenticated', 'public.billing_duplicate_subscriptions', 'select,insert,update,delete')
       and not has_table_privilege('anon', 'public.billing_duplicate_subscriptions', 'select,insert,update,delete')
       and not has_table_privilege('authenticated', 'public.billing_checkout_leases', 'select,insert,update,delete')
       and not has_table_privilege('anon', 'public.billing_checkout_leases', 'select,insert,update,delete')
union all
select 'professor continua só lendo as próprias assinaturas',
       has_table_privilege('authenticated', 'public.billing_subscriptions', 'select')
       and not has_table_privilege('authenticated', 'public.billing_subscriptions', 'insert,update,delete')
union all
select 'tabelas novas classificadas no bloqueio de gravações',
       not exists (select 1 from public.bloom_write_gate_unclassified())
union all
select 'nenhuma reserva de checkout presa',
       not exists (select 1 from public.billing_checkout_leases where expires_at < now() - interval '1 hour')
union all
select 'nenhum professor com duas assinaturas vivas no mesmo ambiente (anteriores à migration)',
       not exists (select 1 from public.billing_subscriptions
                    where status in ('trialing', 'active', 'grace')
                    group by teacher_id, dev_mode having count(*) > 1);
