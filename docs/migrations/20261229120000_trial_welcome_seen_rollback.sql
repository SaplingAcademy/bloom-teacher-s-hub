-- Rollback de 20261229120000_trial_welcome_seen_manual.sql (aplicação MANUAL).
-- Remove apenas a coluna de registro do modal; o app volta a usar a janela de 24 h + navegador.
begin;
alter table public.settings drop column if exists trial_welcome_seen_at;
commit;
