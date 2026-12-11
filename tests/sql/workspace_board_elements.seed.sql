-- PREPARAÇÃO LOCAL para tests/sql/workspace_board_elements.test.sql (NUNCA no Supabase).
-- Simula o acesso a projetos do Workspace: dono do projeto + participante aceito; projeto arquivado
-- fica só leitura (como workspace_project_accessible/_writable reais).
alter table public.workspace_projects add column if not exists archived boolean not null default false;
create table if not exists public.zz_board_members (project_id uuid, user_id uuid);
create or replace function public.workspace_project_accessible(p_project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspace_projects p where p.id = p_project
                  and (p.teacher_id = auth.uid()
                       or exists (select 1 from public.zz_board_members m where m.project_id = p.id and m.user_id = auth.uid()))) $$;
create or replace function public.workspace_project_writable(p_project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.workspace_project_accessible(p_project)
     and exists (select 1 from public.workspace_projects p where p.id = p_project and not p.archived) $$;
revoke all on function public.workspace_project_accessible(uuid) from public, anon;
revoke all on function public.workspace_project_writable(uuid) from public, anon;
grant execute on function public.workspace_project_accessible(uuid), public.workspace_project_writable(uuid) to authenticated;
insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000000b1'), ('00000000-0000-0000-0000-0000000000b2'), ('00000000-0000-0000-0000-0000000000b3')
on conflict do nothing;
insert into public.workspace_projects (id, teacher_id, name) values
  ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-0000000000b1', 'Projeto ativo'),
  ('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-0000000000b1', 'Projeto arquivado');
update public.workspace_projects set archived = true where id = '00000000-0000-0000-0000-00000000f002';
insert into public.zz_board_members values
  ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-0000000000b2'),
  ('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-0000000000b2');
insert into public.bloom_write_gate_exemptions (table_name, reason) values ('zz_board_members', 'teste local')
  on conflict (table_name) do nothing;
