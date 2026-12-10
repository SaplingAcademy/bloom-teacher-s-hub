-- Verificação SOMENTE LEITURA de 20261222120000_billing_pix_switch_manual.sql
-- Todas as linhas devem retornar ok = true. Não grava nada.
select 'funções da troca cartão → Pix instaladas' as item,
       to_regprocedure('public.billing_claim_method_switch(uuid, boolean, integer)') is not null
       and to_regprocedure('public.billing_register_switch_checkout(uuid, uuid, uuid, text, text, integer, boolean, text)') is not null
       and to_regprocedure('public.billing_switch_can_confirm(uuid, timestamptz)') is not null
       and to_regprocedure('public.billing_switch_cancel_target(text, boolean)') is not null
       and to_regprocedure('public.billing_switch_record_cancel(uuid, boolean, text)') is not null
       and public.billing_pix_switch_min_hours() = 24 as ok
union all
select 'funções de cobrança da troca só para service_role (nunca professor/anon)',
       not exists (
         select 1 from unnest(array[
           'public.billing_claim_method_switch(uuid, boolean, integer)',
           'public.billing_register_switch_checkout(uuid, uuid, uuid, text, text, integer, boolean, text)',
           'public.billing_switch_can_confirm(uuid, timestamptz)',
           'public.billing_switch_cancel_target(text, boolean)',
           'public.billing_switch_record_cancel(uuid, boolean, text)',
           'public.billing_process_event(text)']) f
          where has_function_privilege('authenticated', f::regprocedure, 'execute')
             or has_function_privilege('anon', f::regprocedure, 'execute'))
union all
select 'webhook confirma a troca e mantém as duplicatas',
       position('switch_confirmed' in pg_get_functiondef('public.billing_process_event(text)'::regprocedure)) > 0
       and position('superseded_charged' in pg_get_functiondef('public.billing_process_event(text)'::regprocedure)) > 0
       and position('duplicate_subscription' in pg_get_functiondef('public.billing_process_event(text)'::regprocedure)) > 0
       and position('billing_teacher:' in pg_get_functiondef('public.billing_process_event(text)'::regprocedure)) > 0
union all
select 'billing_method_switches: RLS ativa, sem acesso para professor/anon',
       (select c.relrowsecurity from pg_class c where c.oid = 'public.billing_method_switches'::regclass)
       and not has_table_privilege('authenticated', 'public.billing_method_switches', 'select,insert,update,delete')
       and not has_table_privilege('anon', 'public.billing_method_switches', 'select,insert,update,delete')
union all
select 'professor continua só lendo as próprias assinaturas',
       has_table_privilege('authenticated', 'public.billing_subscriptions', 'select')
       and not has_table_privilege('authenticated', 'public.billing_subscriptions', 'insert,update,delete')
union all
select 'tabela nova classificada no bloqueio de gravações',
       not exists (select 1 from public.bloom_write_gate_unclassified())
union all
select 'nenhum professor com duas assinaturas vivas além de uma troca confirmada',
       not exists (select 1 from public.billing_subscriptions
                    where status in ('trialing', 'active', 'grace') and superseded_by is null
                    group by teacher_id, dev_mode having count(*) > 1)
union all
select 'nenhum cartão substituído com cancelamento pendente há mais de 1 hora',
       not exists (select 1 from public.billing_method_switches
                    where status = 'confirmed' and cancel_status in ('pending', 'failed')
                      and confirmed_at < now() - interval '1 hour')
union all
select 'preferência de pagamento: RLS do próprio professor, sem anon, sem exclusão',
       (select c.relrowsecurity from pg_class c where c.oid = 'public.teacher_payment_preferences'::regclass)
       and has_table_privilege('authenticated', 'public.teacher_payment_preferences', 'select,insert,update')
       and not has_table_privilege('authenticated', 'public.teacher_payment_preferences', 'delete')
       and not has_table_privilege('anon', 'public.teacher_payment_preferences', 'select,insert,update,delete')
       and (select count(*) from pg_policies where schemaname = 'public' and tablename = 'teacher_payment_preferences') >= 3;
