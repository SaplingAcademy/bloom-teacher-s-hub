-- ============================================================================
-- PREPARAÇÃO LOCAL para tests/sql/abacatepay_billing.test.sql
-- NUNCA executar no Supabase de produção.
-- Requer: papéis anon/authenticated/service_role, schema auth (auth.users, auth.uid() lendo
-- current_setting('request.jwt.claim.sub')) e public.profiles / public.students.
-- Ordem: este arquivo → 20261105040000_roles_plans_manual.sql →
-- 20261117120000_plan_upgrade_celebration_manual.sql → dados abaixo (seção 2) →
-- 20261203120000_abacatepay_billing_manual.sql → abacatepay_billing.test.sql.
-- ============================================================================
-- Seção 2 (depois das migrations de planos): professora A free, B Pro manual, C free.
-- Os perfis disparam a criação da linha free; B é promovida como o Admin faz hoje.
insert into public.profiles (id) values
  ('00000000-0000-0000-0000-00000000000a'),
  ('00000000-0000-0000-0000-00000000000b'),
  ('00000000-0000-0000-0000-00000000000c')
on conflict do nothing;
update public.teacher_subscriptions set plan = 'pro' where teacher_id = '00000000-0000-0000-0000-00000000000b';
