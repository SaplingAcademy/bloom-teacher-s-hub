-- Rollback de 20261210120000_receipt_preferences_manual.sql
-- Remove apenas a coluna de preferências de recibo (logo, assinatura, modelo e numeração salvos
-- são perdidos). Nenhuma outra coluna de settings é tocada. O app volta a funcionar sem persistir.
begin;
alter table public.settings drop constraint if exists settings_receipt_preferences_size;
alter table public.settings drop constraint if exists settings_receipt_preferences_object;
alter table public.settings drop column if exists receipt_preferences;
commit;
