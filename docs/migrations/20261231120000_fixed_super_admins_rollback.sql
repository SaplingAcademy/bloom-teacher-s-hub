-- Rollback de 20261231120000_fixed_super_admins_manual.sql (aplicação MANUAL).
-- Remove os gatilhos e as funções da atribuição automática. NÃO remove nenhum papel já concedido
-- (user_roles fica como está); para retirar um super_admin, faça-o explicitamente.
begin;
drop trigger if exists bloom_fixed_super_admin_on_user on auth.users;
drop trigger if exists bloom_fixed_super_admin_on_identity on auth.identities;
drop function if exists public.bloom_fixed_super_admin_on_user();
drop function if exists public.bloom_fixed_super_admin_on_identity();
drop function if exists public.bloom_fixed_super_admin_sync(uuid);
drop function if exists public.bloom_fixed_super_admin_emails();
commit;
