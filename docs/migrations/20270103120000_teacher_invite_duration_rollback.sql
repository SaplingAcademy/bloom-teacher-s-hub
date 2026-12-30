-- =========================================================================================
-- ROLLBACK de 20270103120000_teacher_invite_duration_manual.sql
-- Aplicação MANUAL no SQL Editor do Supabase.
-- Nome sugerido para salvar a consulta: "Bloom — Convites: alterar duração (rollback)"
-- Remove admin_set_teacher_invite_duration e a tira da lista revisada. Convites e durações já
-- alterados ficam como estão (nenhum dado é apagado); a auditoria mantém as linhas
-- 'set_duration' já gravadas (restrição recriada como NOT VALID: só novas linhas são checadas).
-- Reexecutar é seguro.
-- =========================================================================================
begin;
set local client_min_messages = warning;

drop function if exists public.admin_set_teacher_invite_duration(uuid, integer);

do $$
declare
  c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.teacher_access_invite_actions'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) like '%action%' loop
    execute format('alter table public.teacher_access_invite_actions drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.teacher_access_invite_actions
  add constraint teacher_access_invite_actions_action_check
  check (action in ('create', 'regenerate_link', 'extend', 'revoke', 'activate', 'activation_refused')) not valid;

do $$
declare
  names text[];
begin
  if to_regprocedure('bloom_gated.reviewed_open_names()') is null then
    return;
  end if;
  select coalesce(array_agg(x order by x), '{}') into names
    from unnest(bloom_gated.reviewed_open_names()) x
   where x <> 'admin_set_teacher_invite_duration';
  execute format($f$
    create or replace function bloom_gated.reviewed_open_names()
    returns text[]
    language sql
    immutable
    set search_path = ''
    as $b$ select %L::text[] $b$ $f$, names);
  revoke all on function bloom_gated.reviewed_open_names() from public, anon, authenticated;
  grant execute on function bloom_gated.reviewed_open_names() to service_role;
end $$;

commit;
