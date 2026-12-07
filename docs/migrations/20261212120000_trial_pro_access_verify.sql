-- Verificação SOMENTE LEITURA de 20261212120000_trial_pro_access_manual.sql
-- Todas as linhas devem retornar ok = true. Não grava nada.
select 'regra do teste grátis vigente (billing_trial_access)' as item,
       to_regprocedure('public.billing_trial_access(text, timestamptz, timestamptz, timestamptz, timestamptz)') is not null as ok
union all
select 'teste vigente dá acesso',
       public.billing_trial_access('trialing', null, now() + interval '1 day', null, now())
       and not public.billing_trial_access('trialing', null, now() - interval '1 second', null, now())
       and public.billing_trial_access('cancelled', now(), now() + interval '1 day', null, now())
       and not public.billing_trial_access('cancelled', null, now() + interval '1 day', null, now())
       and not public.billing_trial_access('active', null, now() + interval '1 day', null, now())
       and not public.billing_trial_access('cancelled', now(), now() + interval '1 day', now(), now())
union all
select 'billing_teacher_access considera o teste',
       position('billing_trial_access' in pg_get_functiondef('public.billing_teacher_access(uuid, timestamptz)'::regprocedure)) > 0
union all
select 'billing_access_gate considera o teste antes do Pro pago',
       position('billing_trial_access' in pg_get_functiondef('public.billing_access_gate(uuid, timestamptz)'::regprocedure)) > 0
union all
select 'gatilho de concessão também em trialing (só produção)',
       exists (select 1 from pg_trigger t where t.tgname = 'billing_subscriptions_grant_paid_access'
                 and not t.tgisinternal
                 and pg_get_triggerdef(t.oid) like '%trialing%' and pg_get_triggerdef(t.oid) like '%dev_mode = false%')
union all
select 'limite de alunos usa o Pro efetivo',
       position('teacher_has_pro_access' in pg_get_functiondef('public.enforce_free_plan_active_student_limit()'::regprocedure)) > 0
union all
select 'gatilho do limite de alunos instalado',
       exists (select 1 from pg_trigger where tgname = 'enforce_free_plan_limit' and not tgisinternal)
union all
select 'funções internas sem EXECUTE para o professor',
       not has_function_privilege('authenticated', 'public.billing_teacher_access(uuid, timestamptz)', 'execute')
       and not has_function_privilege('authenticated', 'public.billing_access_gate(uuid, timestamptz)', 'execute')
       and not has_function_privilege('authenticated', 'public.enforce_free_plan_active_student_limit()', 'execute')
       and not has_function_privilege('anon', 'public.billing_trial_access(text, timestamptz, timestamptz, timestamptz, timestamptz)', 'execute')
union all
select 'professor não grava a própria assinatura nem o plano',
       not has_table_privilege('authenticated', 'public.teacher_subscriptions', 'update')
       and not has_table_privilege('authenticated', 'public.billing_subscriptions', 'update')
       and not has_table_privilege('authenticated', 'public.billing_subscriptions', 'insert')
union all
select 'testes de produção vigentes já têm o Pro',
       not exists (select 1 from public.billing_subscriptions b
                     join public.teacher_subscriptions s on s.teacher_id = b.teacher_id
                    where b.dev_mode = false and b.status = 'trialing' and b.trial_ends_at > now()
                      and s.plan <> 'pro');
