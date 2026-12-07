-- Verificação (somente leitura) de 20261210120000_receipt_preferences_manual.sql
select
  'column' as check_name,
  case when exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'settings'
      and column_name = 'receipt_preferences' and data_type = 'jsonb'
  ) then 'ok' else 'missing' end as status
union all
select 'constraint_object',
  case when exists (select 1 from pg_constraint where conname = 'settings_receipt_preferences_object') then 'ok' else 'missing' end
union all
select 'constraint_size',
  case when exists (select 1 from pg_constraint where conname = 'settings_receipt_preferences_size') then 'ok' else 'missing' end
union all
select 'settings_rls_enabled',
  case when (select relrowsecurity from pg_class where oid = 'public.settings'::regclass) then 'ok' else 'check' end;
