-- Reversão de 20261221120000_paywall_hardening_manual.sql: volta às regras de 20261218120000
-- (bloqueio no banco só para quem nunca pagou; sem linha de plano = não exige assinatura).
-- Idempotente. Não apaga dados.
begin;

create or replace function public.billing_account_requires_subscription(p_teacher_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce((
    select not s.subscription_exempt
       and (s.requires_subscription
            or exists (select 1 from public.billing_settings c
                        where c.require_subscription_since is not null
                          and s.created_at >= c.require_subscription_since))
      from public.teacher_subscriptions s
     where s.teacher_id = p_teacher_id), false)
$$;

revoke all on function public.billing_account_requires_subscription(uuid) from public, anon, authenticated;
grant execute on function public.billing_account_requires_subscription(uuid) to service_role;

create or replace function public.billing_unpaid_account_blocked(p_teacher_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select p_teacher_id is not null
     and public.billing_account_requires_subscription(p_teacher_id)
     and not exists (select 1 from public.billing_subscriptions b
                      where b.teacher_id = p_teacher_id and b.dev_mode = false and b.activated_at is not null)
     and exists (select 1 from public.billing_access_gate(p_teacher_id) g where g.gate = 'subscription_required')
$$;

revoke all on function public.billing_unpaid_account_blocked(uuid) from public, anon, authenticated;
grant execute on function public.billing_unpaid_account_blocked(uuid) to service_role;

commit;
