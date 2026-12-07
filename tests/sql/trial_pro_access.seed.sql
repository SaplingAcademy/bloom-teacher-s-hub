-- ============================================================================
-- DADOS LOCAIS para tests/sql/trial_pro_access.test.sql (ANTES de 20261212120000)
-- NUNCA executar no Supabase de produção. Aplicado por trial_pro_access.run.sh.
--   b0  conta nova já em teste grátis antes da migration (deve receber o Pro no backfill)
-- ============================================================================
\set QUIET on
insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000b0');
update public.billing_settings set require_subscription_for_new_accounts = true;
insert into public.profiles (id) values ('00000000-0000-0000-0000-0000000000b0');
update public.billing_settings set require_subscription_for_new_accounts = false;
select public.billing_register_checkout('00000000-0000-0000-0000-0000000000b0', 'bill_b0', null, 'CARD', 8900, false, true);
select public.billing_apply_event(jsonb_build_object('event_id', 'ev_b0', 'event_type', 'subscription.trial_started',
  'dev_mode', false, 'occurred_at', now(), 'checkout_id', 'bill_b0', 'subscription_id', 'subs_b0',
  'method', 'CARD', 'trial_ends_at', now() + interval '3 days', 'payload', '{}'::jsonb));
