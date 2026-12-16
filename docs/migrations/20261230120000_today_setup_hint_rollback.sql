-- Rollback de 20261230120000_today_setup_hint_manual.sql (aplicação MANUAL).
-- Remove apenas a coluna; o app volta a lembrar a dispensa só no navegador.
begin;
alter table public.settings drop column if exists today_setup_hint_dismissed_at;
commit;
