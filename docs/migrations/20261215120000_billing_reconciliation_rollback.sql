-- =========================================================================================
-- ROLLBACK de 20261215120000_billing_reconciliation_manual.sql
-- Remove somente os objetos da conciliação. Assinaturas, eventos (inclusive os aplicados pela
-- conciliação), duplicatas, acessos e flags ficam intactos. Pendências e auditoria são
-- apagadas: exporte antes se precisar guardá-las
--   (select * from public.billing_alerts; select * from public.billing_admin_actions;).
-- Desligue antes o agendamento (cron) e BILLING_RECONCILE_ENABLED. Reexecutar é seguro.
-- =========================================================================================
begin;

drop function if exists public.billing_admin_record_action(uuid, text, text, jsonb);
drop function if exists public.billing_admin_resolve_alert(uuid, uuid, text);
drop function if exists public.billing_admin_reprocess_event(text, uuid, text);
drop function if exists public.billing_reconcile_scan(boolean);
drop function if exists public.billing_reconcile_record_check(uuid, uuid, text, text, boolean, text[]);
drop function if exists public.billing_reconcile_candidates(boolean, integer);
drop function if exists public.billing_reconcile_finish(uuid, text, integer, integer, integer, integer, text);
drop function if exists public.billing_raise_alert(text, text, text, boolean, uuid, text, jsonb);
drop function if exists public.billing_reconcile_begin(boolean, text, text, uuid, integer);

drop table if exists public.billing_admin_actions;
drop table if exists public.billing_alerts;
drop table if exists public.billing_reconcile_checks;
drop table if exists public.billing_reconcile_runs;

delete from public.bloom_write_gate_exemptions
 where table_name in ('billing_reconcile_runs', 'billing_reconcile_checks', 'billing_alerts', 'billing_admin_actions');

commit;
