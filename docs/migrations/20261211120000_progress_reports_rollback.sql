-- ============================================================================
-- ROLLBACK — Relatório de Progresso, Etapa 2 (relatórios salvos)               20261211120000
-- Desfaz SOMENTE 20261211120000_progress_reports_manual.sql. Idempotente; uma transação.
-- ATENÇÃO: apaga os relatórios consolidados salvos. As avaliações por aula
-- (public.lesson_progress_records) e todas as demais tabelas NÃO são alteradas.
-- ============================================================================
begin;

drop table if exists public.progress_reports;
drop function if exists public.progress_reports_guard();

commit;
