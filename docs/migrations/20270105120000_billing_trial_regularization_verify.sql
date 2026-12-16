-- Verificação SOMENTE LEITURA de 20270105120000_billing_trial_regularization_manual.sql.
-- Todas as linhas da primeira consulta devem vir com ok = true.
begin transaction read only;

select 'claim conhece a regularização' as check,
       pg_get_functiondef('public.billing_claim_checkout(uuid, boolean, text, boolean, integer)'::regprocedure)
         like '%regularization_required%' as ok
union all
select 'claim recusa segundo teste',
       pg_get_functiondef('public.billing_claim_checkout(uuid, boolean, text, boolean, integer)'::regprocedure)
         like '%trial_used%'
union all
select 'claim: nunca dois checkouts pagáveis',
       pg_get_functiondef('public.billing_claim_checkout(uuid, boolean, text, boolean, integer)'::regprocedure)
         like '%retire_required%'
union all
select 'coluna checkout_retired_at existe',
       exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'billing_subscriptions'
                  and column_name = 'checkout_retired_at')
union all
select 'claim: anon/authenticated sem EXECUTE',
       not has_function_privilege('anon', 'public.billing_claim_checkout(uuid, boolean, text, boolean, integer)', 'execute')
       and not has_function_privilege('authenticated', 'public.billing_claim_checkout(uuid, boolean, text, boolean, integer)', 'execute')
union all
select 'claim: service_role com EXECUTE',
       has_function_privilege('service_role', 'public.billing_claim_checkout(uuid, boolean, text, boolean, integer)', 'execute')
union all
select 'retire: anon/authenticated sem EXECUTE',
       not has_function_privilege('anon', 'public.billing_retire_pending_checkout(uuid, boolean, text)', 'execute')
       and not has_function_privilege('authenticated', 'public.billing_retire_pending_checkout(uuid, boolean, text)', 'execute')
union all
select 'retire: service_role com EXECUTE',
       has_function_privilege('service_role', 'public.billing_retire_pending_checkout(uuid, boolean, text)', 'execute');

-- Informativo: testes vencidos sem pagamento confirmado (quem verá "Pagamento pendente" ou
-- "Pagamento não aprovado" e o botão "Regularizar pagamento").
select b.teacher_id, b.trial_ends_at, b.last_payment_failed_at, b.last_event_at,
       case when b.last_payment_failed_at >= b.trial_ends_at then 'Pagamento não aprovado'
            else 'Pagamento pendente' end as rotulo
  from public.billing_subscriptions b
 where b.dev_mode = false and b.status = 'trialing' and b.activated_at is null
   and b.trial_ends_at <= now()
 order by b.trial_ends_at;

-- Informativo: professores com mais de um checkout pendente ainda não retirado (o próximo pedido de
-- checkout de cada um exigirá a desativação comprovada dos mais antigos na AbacatePay).
select b.teacher_id, count(*) as pendentes, min(b.created_at) as mais_antigo
  from public.billing_subscriptions b
 where b.dev_mode = false and b.status = 'pending' and b.checkout_retired_at is null
 group by b.teacher_id
having count(*) > 1
 order by mais_antigo;

rollback;
