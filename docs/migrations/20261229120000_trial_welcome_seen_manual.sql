-- =========================================================================================
-- Bloom — Boas-vindas do teste grátis: registro único por conta
-- Aplicação MANUAL no SQL Editor do Supabase. Não altera dados existentes.
--
-- O QUE FAZ
--   Adiciona public.settings.trial_welcome_seen_at (timestamptz, opcional). O app grava a coluna
--   uma única vez, de forma atômica (UPDATE … WHERE trial_welcome_seen_at IS NULL), ANTES de abrir
--   o modal "Seu espaço para florescer começa agora!"; com a coluna preenchida o modal não aparece
--   mais para a conta, em nenhum dispositivo ou navegador. A tabela settings já tem RLS por
--   professor (teacher_id = auth.uid()), já está classificada no write gate e isolada do Bloom
--   Student; nenhuma tabela, função ou política nova é criada.
--
-- CONTAS EXISTENTES
--   Ficam com NULL. Mesmo assim não recebem o modal: o app só o mostra nas primeiras 24 h de um
--   teste grátis confirmado pelo webhook (billing_subscriptions em 'trialing'). Nada de trial,
--   assinatura ou cobrança é lido para escrita ou alterado aqui.
--
-- ANTES DE APLICAR: nada. Sem a coluna, o app usa apenas a janela de 24 h + a marca no navegador.
-- ROLLBACK: 20261229120000_trial_welcome_seen_rollback.sql
-- =========================================================================================
begin;

alter table public.settings
  add column if not exists trial_welcome_seen_at timestamptz;

comment on column public.settings.trial_welcome_seen_at is
  'Quando o modal de boas-vindas do teste grátis foi exibido (uma vez por conta). Apenas apresentação.';

commit;

-- Verificação (somente leitura): deve retornar 1 linha, tipo timestamp with time zone, anulável.
-- select column_name, data_type, is_nullable
--   from information_schema.columns
--  where table_schema = 'public' and table_name = 'settings' and column_name = 'trial_welcome_seen_at';
