-- =========================================================================================
-- ROLLBACK de 20270101120000_teacher_access_invites_manual.sql
-- Aplicação MANUAL no SQL Editor do Supabase.
-- Nome sugerido para salvar a consulta: "Bloom — Convites de acesso gratuito (rollback)"
-- Restaura teacher_has_pro_access (20261205120000) e billing_trial_eligible (20261206120000)
-- exatamente como eram e remove as funções de convite: o acesso gratuito por convite termina na
-- hora (as contas voltam à regra de assinatura). As tabelas teacher_access_invites e
-- teacher_access_invite_actions FICAM (histórico e auditoria), sem nenhum privilégio de cliente.
-- Assinaturas, pagamentos e dados dos professores não são tocados. Reexecutar é seguro.
-- =========================================================================================
begin;
set local client_min_messages = warning;

create or replace function public.teacher_has_pro_access(_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select _user_id is not null and exists (
    select 1 from public.teacher_subscriptions s
     where s.teacher_id = _user_id and s.plan = 'pro'
       and (s.access_source is distinct from 'paid'      -- Pro manual: inalterado
            or coalesce((select a.has_access from public.billing_teacher_access(_user_id) a
                          where a.source = 'paid' limit 1), false))
  )
$$;

create or replace function public.billing_trial_eligible(p_teacher_id uuid, p_dev_mode boolean)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select not exists (
    select 1 from public.billing_subscriptions b
     where b.teacher_id = p_teacher_id and b.dev_mode = p_dev_mode
       and (b.status <> 'pending' or b.trial_ends_at is not null)
  )
$$;
revoke all on function public.billing_trial_eligible(uuid, boolean) from public, anon, authenticated;
grant execute on function public.billing_trial_eligible(uuid, boolean) to service_role;

drop function if exists public.admin_create_teacher_invite(text, text, integer);
drop function if exists public.admin_regenerate_teacher_invite_link(uuid);
drop function if exists public.admin_extend_teacher_invite(uuid, integer);
drop function if exists public.admin_revoke_teacher_invite(uuid, text);
drop function if exists public.admin_list_teacher_invites();
drop function if exists public.teacher_invite_activate(text);
drop function if exists public.my_teacher_invite();
drop function if exists public.teacher_invite_access_until(uuid, timestamptz);
drop function if exists public.teacher_invite_require_admin();
drop function if exists public.teacher_invite_new_token();
drop function if exists public.teacher_invite_hash(text);
drop function if exists public.teacher_invite_status(timestamptz, timestamptz, timestamptz, timestamptz, timestamptz);

-- Lista revisada do bloqueio de leitura sem os nomes de convite.
do $$
declare
  names text[];
begin
  if to_regprocedure('bloom_gated.reviewed_open_names()') is null then
    return;
  end if;
  select coalesce(array_agg(distinct x order by x), '{}') into names
    from unnest(bloom_gated.reviewed_open_names()) x
   where x not in ('admin_create_teacher_invite', 'admin_extend_teacher_invite', 'admin_list_teacher_invites',
                   'admin_regenerate_teacher_invite_link', 'admin_revoke_teacher_invite', 'my_teacher_invite',
                   'teacher_invite_activate', 'teacher_invite_status');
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

-- (Opcional, só se quiser apagar o histórico de convites; NÃO faz parte do rollback padrão)
-- drop table if exists public.teacher_access_invite_actions;
-- drop table if exists public.teacher_access_invites;
-- delete from public.bloom_write_gate_exemptions where table_name in ('teacher_access_invites', 'teacher_access_invite_actions');

commit;
