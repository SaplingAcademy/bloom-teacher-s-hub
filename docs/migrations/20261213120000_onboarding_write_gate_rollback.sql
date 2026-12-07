-- =========================================================================================
-- ROLLBACK de 20261213120000_onboarding_write_gate_manual.sql
-- Aplicação MANUAL no SQL Editor do Supabase. Restaura exatamente bloom_write_gate_guard de
-- 20261207120000 (sem a permissão de onboarding) e remove bloom_onboarding_initial_setup e
-- bloom_write_gate_onboarding_pass e a tabela interna bloom_onboarding_setup_passes. Dados gravados pelo onboarding permanecem (nada é apagado).
-- Efeito: com os dois interruptores ligados, contas novas sem assinatura voltam a não conseguir
-- gravar pacotes, meta e folgas no onboarding (o app recua para as gravações diretas, que o
-- bloqueio recusa). Reexecutar é seguro.
-- =========================================================================================
begin;

-- bloom_write_gate_guard (20261207120000)
create or replace function public.bloom_write_gate_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_changed boolean;
begin
  if tg_op = 'DELETE' then
    select exists (select 1 from bloom_old) into v_changed;
  else
    select exists (select 1 from bloom_new) into v_changed;
  end if;
  if v_changed and not public.app_write_allowed() then
    raise exception using
      errcode = '42501',
      message = 'ACCESS_SUBSCRIPTION_REQUIRED',
      detail  = format('%s em %I bloqueado: assinatura necessária', tg_op, tg_table_name),
      hint    = 'subscription_required';
  end if;
  return null;
end;
$$;

revoke all on function public.bloom_write_gate_guard() from public, anon, authenticated;

drop function if exists public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb);
drop function if exists public.bloom_write_gate_onboarding_pass(text);
drop table if exists public.bloom_onboarding_setup_passes;
delete from public.bloom_write_gate_exemptions where table_name = 'bloom_onboarding_setup_passes';

commit;
