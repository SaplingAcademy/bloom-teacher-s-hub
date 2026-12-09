-- Verificação de 20261221120000_paywall_hardening_manual.sql (somente leitura; todas ok = true).
select 'bloqueio no banco não depende mais de "nunca pagou" (activated_at)' as check_name,
       position('activated_at' in pg_get_functiondef('public.billing_unpaid_account_blocked(uuid)'::regprocedure)) = 0 as ok
union all
select 'sem linha de plano, a regra usa a criação da conta (sem fail open)',
       position('auth.users' in pg_get_functiondef('public.billing_account_requires_subscription(uuid)'::regprocedure)) > 0
union all
select 'app_write_allowed continua chamando o bloqueio',
       position('billing_unpaid_account_blocked' in pg_get_functiondef('public.app_write_allowed()'::regprocedure)) > 0
union all
select 'funções internas sem EXECUTE para anon/authenticated',
       not has_function_privilege('authenticated', 'public.billing_unpaid_account_blocked(uuid)', 'execute')
   and not has_function_privilege('anon', 'public.billing_unpaid_account_blocked(uuid)', 'execute')
   and not has_function_privilege('authenticated', 'public.billing_account_requires_subscription(uuid)', 'execute')
   and not has_function_privilege('anon', 'public.billing_account_requires_subscription(uuid)', 'execute');

-- PRÉVIA (somente leitura, rodar à parte ANTES de aplicar): contas que passam a ter as
-- gravações bloqueadas no banco por esta migration (já bloqueadas na tela hoje).
-- select s.teacher_id, u.email, s.created_at, (select g.gate from public.billing_access_gate(s.teacher_id) g) as portao
--   from public.teacher_subscriptions s left join auth.users u on u.id = s.teacher_id
--  where public.billing_account_requires_subscription(s.teacher_id)
--    and exists (select 1 from public.billing_access_gate(s.teacher_id) g where g.gate = 'subscription_required')
--    and exists (select 1 from public.billing_subscriptions b
--                 where b.teacher_id = s.teacher_id and b.dev_mode = false and b.activated_at is not null);
