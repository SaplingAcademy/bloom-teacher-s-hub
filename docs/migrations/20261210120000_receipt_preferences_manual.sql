-- =========================================================================================
-- Gerador de recibos — preferências do professor (modelo, logo, assinatura, numeração)
-- Aplicação MANUAL no SQL Editor do Supabase. Não altera dados existentes.
--
-- O QUE FAZ
--   Adiciona public.settings.receipt_preferences (jsonb, opcional). A tabela settings já tem
--   RLS por professor (teacher_id = auth.uid()), já está classificada no write gate e isolada do
--   Bloom Student; nenhuma tabela, função, bucket ou política nova é criada.
--
--   Conteúdo (validado no app por normalizeReceiptPreferences, src/lib/receipt-branding.ts):
--     { "template": "green|purple|orange",
--       "logo": { "dataUrl": "data:image/png;base64,…", "width": n, "height": n } | null,
--       "signature": { "mode": "none|image|typed", "image": {…} | null,
--                      "typedName": "…", "typedFont": "greatVibes|dancingScript|sacramento" },
--       "nextNumber": n }
--   As imagens são PNG/JPEG já reduzidos no navegador (no máx. ~450 KB cada em base64), por isso
--   não é usado Storage. Os limites abaixo protegem a linha de settings contra valores enormes.
--
-- ANTES DE APLICAR: nada. O app funciona sem a coluna (preferências valem só para o recibo atual).
-- ROLLBACK: 20261210120000_receipt_preferences_rollback.sql
-- VERIFICAÇÃO: 20261210120000_receipt_preferences_verify.sql
-- =========================================================================================
begin;

alter table public.settings
  add column if not exists receipt_preferences jsonb;

alter table public.settings
  drop constraint if exists settings_receipt_preferences_object;
alter table public.settings
  add constraint settings_receipt_preferences_object
  check (receipt_preferences is null or jsonb_typeof(receipt_preferences) = 'object');

alter table public.settings
  drop constraint if exists settings_receipt_preferences_size;
alter table public.settings
  add constraint settings_receipt_preferences_size
  check (receipt_preferences is null or octet_length(receipt_preferences::text) <= 1200000);

comment on column public.settings.receipt_preferences is
  'Receipt generator preferences (template, inline logo/signature images, typed signature, next receipt number). Written only by the teacher under settings RLS.';

commit;
