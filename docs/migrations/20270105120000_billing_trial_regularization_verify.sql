-- Verificação SOMENTE LEITURA de 20270105120000_billing_trial_regularization_manual.sql.
-- Todas as linhas devem vir com ok = true.
begin transaction read only;

select 'claim conhece a regularização' as check,
       pg_get_functiondef('public.billing_claim_checkout(uuid, boolean, text, boolean, integer)'::regprocedure)
         like '%regularization_required%' as ok
union all
select 'claim recusa segundo teste',
       pg_get_functiondef('public.billing_claim_checkout(uuid, boolean, text, boolean, integer)'::regprocedure)
         like '%trial_used%'
union all
select 'claim: uma página pagável por vez',
       pg_get_functiondef('public.billing_claim_checkout(uuid, boolean, text, boolean, integer)'::regprocedure)
         like '%pending_other_checkout%'
union all
select 'anon/authenticated sem EXECUTE',
       not has_function_privilege('anon', 'public.billing_claim_checkout(uuid, boolean, text, boolean, integer)', 'execute')
       and not has_function_privilege('authenticated', 'public.billing_claim_checkout(uuid, boolean, text, boolean, integer)', 'execute')
union all
select 'service_role com EXECUTE',
       has_function_privilege('service_role', 'public.billing_claim_checkout(uuid, boolean, text, boolean, integer)', 'execute');

-- Informativo: testes vencidos sem pagamento confirmado (quem verá "Regularizar pagamento").
select b.teacher_id, b.trial_ends_at, b.last_payment_failed_at, b.last_event_at
  from public.billing_subscriptions b
 where b.dev_mode = false and b.status = 'trialing' and b.activated_at is null
   and b.trial_ends_at <= now()
 order by b.trial_ends_at;

rollback;
