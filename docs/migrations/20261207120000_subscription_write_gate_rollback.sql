-- =========================================================================================
-- ROLLBACK — Bloqueio de gravações por assinatura (20261207120000)
-- Aplicação MANUAL no SQL Editor do Supabase, somente se for preciso desfazer a etapa inteira.
-- Nome sugerido: "Bloom — Bloqueio de gravações por assinatura (rollback)"
--
-- Antes de usar este arquivo, considere o rollback imediato, que não remove nada:
--   update public.billing_settings set enforce_write_block = false;
--
-- Este arquivo remove TUDO o que a etapa criou: os gatilhos bloom_write_gate de todas as
-- tabelas de public, as três políticas bloom_write_gate_storage_* de storage.objects, as
-- funções da etapa e a coluna billing_settings.enforce_write_block. Nenhum dado de professor
-- é tocado; nenhuma outra política, gatilho ou função é alterada. Idempotente; uma transação.
-- =========================================================================================

begin;

do $$
declare
  r record;
begin
  for r in
    select t.tgrelid::regclass as tbl
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and t.tgname = 'bloom_write_gate' and not t.tgisinternal
  loop
    execute format('drop trigger if exists bloom_write_gate on %s', r.tbl);
  end loop;
end $$;

drop policy if exists bloom_write_gate_storage_insert on storage.objects;
drop policy if exists bloom_write_gate_storage_update on storage.objects;
drop policy if exists bloom_write_gate_storage_delete on storage.objects;

drop function if exists public.bloom_write_gate_guard();
drop function if exists public.app_write_allowed();
drop function if exists public.bloom_write_gate_bucket(text);
drop function if exists public.bloom_write_gate_exempt_tables();

alter table public.billing_settings drop column if exists enforce_write_block;

commit;

-- Conferência (somente leitura) — deve retornar zero linhas:
-- select 'gatilho' as tipo, tgrelid::regclass::text from pg_trigger where tgname = 'bloom_write_gate'
-- union all select 'politica', policyname from pg_policies where policyname like 'bloom_write_gate_%'
-- union all select 'funcao', proname from pg_proc where proname in
--   ('app_write_allowed', 'bloom_write_gate_guard', 'bloom_write_gate_bucket', 'bloom_write_gate_exempt_tables')
-- union all select 'coluna', column_name from information_schema.columns
--   where table_schema = 'public' and table_name = 'billing_settings' and column_name = 'enforce_write_block';
