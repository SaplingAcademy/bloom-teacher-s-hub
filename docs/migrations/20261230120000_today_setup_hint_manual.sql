-- =========================================================================================
-- Bloom — Today: dispensar o aviso "Termine de personalizar sua Bloom"
-- Aplicação MANUAL no SQL Editor do Supabase. Não altera dados existentes.
--
-- O QUE FAZ
--   Adiciona public.settings.today_setup_hint_dismissed_at (timestamptz, opcional). O app grava a
--   coluna quando o professor clica no X do aviso compacto da Today; com ela preenchida o aviso
--   não volta, mesmo após atualizar, entrar de novo ou trocar de dispositivo. Dispensar o aviso
--   NÃO conclui nem altera o onboarding (profiles/onboarding não são tocados). A tabela settings já
--   tem RLS por professor (teacher_id = auth.uid()), já está classificada no write gate e isolada
--   do Bloom Student; nenhuma tabela, função ou política nova é criada.
--
-- ANTES DE APLICAR: nada. Sem a coluna, a dispensa fica salva apenas no navegador da conta.
-- ROLLBACK: 20261230120000_today_setup_hint_rollback.sql
-- =========================================================================================
begin;

alter table public.settings
  add column if not exists today_setup_hint_dismissed_at timestamptz;

comment on column public.settings.today_setup_hint_dismissed_at is
  'Quando o professor dispensou o aviso "Termine de personalizar sua Bloom" na Today. Apenas apresentação.';

commit;

-- Verificação (somente leitura): deve retornar 1 linha, timestamp with time zone, anulável.
-- select column_name, data_type, is_nullable
--   from information_schema.columns
--  where table_schema = 'public' and table_name = 'settings' and column_name = 'today_setup_hint_dismissed_at';
