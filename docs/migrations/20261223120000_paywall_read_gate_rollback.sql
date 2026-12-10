-- =============================================================================================
-- REVERSÃO de 20261223120000_paywall_read_gate_manual.sql
-- Reversão imediata (sem remover nada): update public.billing_settings set enforce_read_block = false;
-- Este arquivo remove tudo: invólucros das RPCs (as originais voltam para public com os mesmos
-- grants), políticas bloom_read_gate, política do Storage, funções, tabela de regras, schema
-- bloom_gated e o interruptor. bloom_write_gate_protect volta ao corpo de 20261207120000.
-- Nenhum dado de professor é tocado. Idempotente.
-- =============================================================================================
begin;
set local client_min_messages = warning;

do $$
declare
  r record;
begin
  if to_regclass('bloom_gated.wrapped_functions') is not null then
    for r in execute 'select function_name, identity_args, grant_anon, grant_authenticated, grant_service_role from bloom_gated.wrapped_functions' loop
      execute format('drop function if exists public.%I(%s)', r.function_name, r.identity_args);
      execute format('alter function bloom_gated.%I(%s) set schema public', r.function_name, r.identity_args);
      execute format('revoke all on function public.%I(%s) from public, anon, authenticated, service_role', r.function_name, r.identity_args);
      if r.grant_anon then execute format('grant execute on function public.%I(%s) to anon', r.function_name, r.identity_args); end if;
      if r.grant_authenticated then execute format('grant execute on function public.%I(%s) to authenticated', r.function_name, r.identity_args); end if;
      if r.grant_service_role then execute format('grant execute on function public.%I(%s) to service_role', r.function_name, r.identity_args); end if;
      execute 'delete from bloom_gated.wrapped_functions where function_name = $1 and identity_args = $2' using r.function_name, r.identity_args;
    end loop;
  end if;
end $$;

do $$
declare
  r record;
begin
  for r in select c.oid::regclass as tbl from pg_policy p join pg_class c on c.oid = p.polrelid
             join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and p.polname = 'bloom_read_gate' loop
    execute format('drop policy if exists bloom_read_gate on %s', r.tbl);
  end loop;
end $$;

drop policy if exists bloom_read_gate_storage_select on storage.objects;

-- corpo original de 20261207120000
create or replace function public.bloom_write_gate_protect(p_table regclass)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_schema text;
  v_name text;
  v_kind "char";
begin
  select n.nspname, c.relname, c.relkind into v_schema, v_name, v_kind
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.oid = p_table;
  if v_schema <> 'public' or v_kind not in ('r', 'p') then
    raise exception 'bloom_write_gate_protect: % não é tabela de public', p_table;
  end if;
  if exists (select 1 from public.bloom_write_gate_exemptions e where e.table_name = v_name) then
    raise exception 'bloom_write_gate_protect: % está isenta; remova a isenção antes de proteger', p_table;
  end if;
  if exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = p_table and d.deptype = 'e') then
    raise exception 'bloom_write_gate_protect: % pertence a uma extensão', p_table;
  end if;
  execute format('drop trigger if exists bloom_write_gate on %s', p_table); -- versão anterior deste PR
  execute format('drop trigger if exists bloom_write_gate_ins on %s', p_table);
  execute format('drop trigger if exists bloom_write_gate_upd on %s', p_table);
  execute format('drop trigger if exists bloom_write_gate_del on %s', p_table);
  execute format('create trigger bloom_write_gate_ins after insert on %s referencing new table as bloom_new '
                 'for each statement execute function public.bloom_write_gate_guard()', p_table);
  execute format('create trigger bloom_write_gate_upd after update on %s referencing old table as bloom_old new table as bloom_new '
                 'for each statement execute function public.bloom_write_gate_guard()', p_table);
  execute format('create trigger bloom_write_gate_del after delete on %s referencing old table as bloom_old '
                 'for each statement execute function public.bloom_write_gate_guard()', p_table);
end;
$$;
revoke all on function public.bloom_write_gate_protect(regclass) from public, anon, authenticated;

drop function if exists public.bloom_read_gate_rpc_review();
drop function if exists public.bloom_read_gate_unclassified();
drop function if exists public.bloom_read_gate_status();
drop function if exists public.bloom_read_gate_sync_table(regclass);
drop function if exists public.bloom_read_gate_expected(text);
drop function if exists public.bloom_read_gate_assert();
drop function if exists public.bloom_read_allowed();
-- sem CASCADE: se sobrar qualquer função original em bloom_gated, a reversão falha (e nada é perdido)
drop function if exists bloom_gated.blocked_candidates();
drop function if exists bloom_gated.wrap(regprocedure);
drop function if exists bloom_gated.reviewed_open_names();
drop function if exists bloom_gated.target_names();
drop table if exists bloom_gated.wrapped_functions;
drop schema if exists bloom_gated;
drop table if exists public.bloom_read_gate_rules;
delete from public.bloom_write_gate_exemptions where table_name = 'bloom_read_gate_rules';
alter table public.billing_settings drop column if exists enforce_read_block;

commit;
