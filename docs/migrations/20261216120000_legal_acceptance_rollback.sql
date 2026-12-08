-- =========================================================================================
-- ROLLBACK de 20261216120000_legal_acceptance_manual.sql
-- Remove a exigência do aceite e os objetos criados. ATENÇÃO: apaga os registros de aceite
-- (prova do consentimento). Exporte antes:  select * from public.legal_acceptances;
-- O formulário de cadastro volta a mostrar "Acesso por convite" (ele só abre com a migration).
-- Contas, perfis e onboarding ficam intactos. Reexecutar é seguro.
-- =========================================================================================
begin;

drop trigger if exists legal_acceptance_on_signup on auth.users;
do $$
begin
  if to_regclass('public.profiles') is not null then
    execute 'drop trigger if exists legal_onboarding_guard on public.profiles';
  end if;
  if to_regclass('public.onboarding') is not null then
    execute 'drop trigger if exists legal_onboarding_guard on public.onboarding';
  end if;
end $$;

drop function if exists public.legal_onboarding_guard();
drop function if exists public.legal_record_signup_acceptance();
drop function if exists public.accept_legal_documents(text, text, text);
drop function if exists public.my_legal_status();
drop function if exists public.legal_has_current_acceptance(uuid);
drop function if exists public.legal_acceptance_required(uuid);

drop table if exists public.legal_acceptances;
drop table if exists public.legal_settings;

delete from public.bloom_write_gate_exemptions where table_name in ('legal_settings', 'legal_acceptances');

commit;
