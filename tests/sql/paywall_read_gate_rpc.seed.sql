-- ============================================================================
-- DADOS LOCAIS de tests/sql/paywall_read_gate.run.sh (complemento 20261224120000), aplicados
-- ANTES de 20261223120000, como em produção: simula as RPCs SECURITY DEFINER que a auditoria
-- pré-instalação apontou fora das listas (membros/convites de projetos, auxiliares de política,
-- diagnóstico e ativação de contratos). Grants como nas migrations reais: só authenticated.
-- NUNCA executar no Supabase de produção.
-- ============================================================================
\set QUIET on

-- Membros e convites de projetos (leem dados de colaboração ignorando o RLS)
create function public.list_project_members(p_project uuid)
returns table (member_id uuid, full_name text)
language sql stable security definer set search_path = '' as $$
  select s.id, s.full_name from public.students s where s.teacher_id = auth.uid() $$;
create function public.list_my_project_invites()
returns table (id uuid)
language sql stable security definer set search_path = '' as $$
  select s.id from public.students s where s.teacher_id = auth.uid() $$;
create function public.invite_project_member(p_project uuid, p_email text)
returns table (status text, cooldown_until timestamptz)
language sql security definer set search_path = '' as $$ select 'invited'::text, null::timestamptz $$;
create function public.respond_project_invite(p_member_id uuid, p_accept boolean)
returns text
language sql security definer set search_path = '' as $$ select case when p_accept then 'accepted' else 'declined' end $$;
create function public.remove_project_member(p_member_id uuid)
returns void language plpgsql security definer set search_path = '' as $$ begin perform 1; end $$;
create function public.leave_project(p_project uuid)
returns void language plpgsql security definer set search_path = '' as $$ begin perform 1; end $$;

-- Auxiliares de política (true/false do próprio usuário); a primeira é usada por uma política
create function public.workspace_project_accessible(p_project uuid)
returns boolean language sql stable security definer set search_path = '' as $$ select p_project is not null $$;
create function public.is_my_contact(p_other uuid)
returns boolean language sql stable security definer set search_path = '' as $$ select p_other = auth.uid() $$;
create table public.zz_ws_projects (id uuid primary key default gen_random_uuid(), teacher_id uuid);
alter table public.zz_ws_projects enable row level security;
grant select on public.zz_ws_projects to authenticated;
insert into public.zz_ws_projects (teacher_id) values (md5('bloom-read-lv')::uuid);
create policy ws_read on public.zz_ws_projects for select to authenticated using (public.workspace_project_accessible(id));
select public.bloom_write_gate_protect('public.zz_ws_projects');

-- Diagnóstico inicial e ativação de contratos programados
create function public.get_my_teacher_diagnostic()
returns table (step integer)
language sql stable security definer set search_path = '' as $$ select 1 where auth.uid() is not null $$;
create function public.activate_due_scheduled_contracts()
returns integer language sql security definer set search_path = '' as $$ select 0 $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.list_project_members(uuid)', 'public.list_my_project_invites()', 'public.invite_project_member(uuid, text)',
    'public.respond_project_invite(uuid, boolean)', 'public.remove_project_member(uuid)', 'public.leave_project(uuid)',
    'public.workspace_project_accessible(uuid)', 'public.is_my_contact(uuid)', 'public.get_my_teacher_diagnostic()',
    'public.activate_due_scheduled_contracts()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;
