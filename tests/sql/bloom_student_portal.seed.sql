-- ============================================================================
-- DADOS LOCAIS para tests/sql/bloom_student_portal.test.sql (antes da migration)
-- NUNCA executar no Supabase de produção.
--   a1 professora Pro e super_admin (pode usar o portal com o interruptor desligado)
--   b1 professora Pro comum
--   alunos: s1 e s2 (a1), s3 (b1); turma c1 (a1) com s1 ativo e s2 que saiu
-- ============================================================================
\set QUIET on
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'ana@prof.test'),
  ('00000000-0000-0000-0000-0000000000b1', 'bia@prof.test');
update public.teacher_subscriptions set plan = 'pro';
insert into public.user_roles (user_id, role) values ('00000000-0000-0000-0000-0000000000a1', 'super_admin');

insert into public.students (id, teacher_id, full_name, level) values
  ('00000000-0000-0000-0000-00000000005a', '00000000-0000-0000-0000-0000000000a1', 'Sofia Um', 'A2'),
  ('00000000-0000-0000-0000-00000000005b', '00000000-0000-0000-0000-0000000000a1', 'Saulo Dois', 'B1'),
  ('00000000-0000-0000-0000-00000000005c', '00000000-0000-0000-0000-0000000000b1', 'Sara Tres', 'A1');
insert into public.classes (id, teacher_id, name) values
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000a1', 'Turma Sol');
insert into public.class_members (class_id, student_id, teacher_id, joined_at, left_at, status) values
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-00000000005a', '00000000-0000-0000-0000-0000000000a1', current_date - 60, null, 'active'),
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-00000000005b', '00000000-0000-0000-0000-0000000000a1', current_date - 60, current_date - 30, 'removed');
insert into public.calendar_events (id, teacher_id, student_id, class_id, date, start_time, end_time, location_link, notes, event_type) values
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000005a', null, current_date - 7, '10:00', '11:00', 'https://meet.test/old', 'NOTA PRIVADA E1', 'individual'),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000005b', null, current_date - 6, '10:00', '11:00', null, null, 'individual'),
  ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-0000000000a1', null, '00000000-0000-0000-0000-0000000000c1', current_date + 2, '18:00', '19:00', 'https://meet.test/turma', null, 'class'),
  ('00000000-0000-0000-0000-0000000000e4', '00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-00000000005c', null, current_date, '09:00', '10:00', null, null, 'individual'),
  ('00000000-0000-0000-0000-0000000000e5', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000005a', null, current_date + 1, '10:00', '11:00', null, null, 'individual');
insert into public.lesson_plans (teacher_id, event_id, content, notes) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000e1', 'Past simple', 'NOTA PRIVADA DO PLANO');
insert into storage.objects (bucket_id, name, owner) values ('resources', 'a1/aula.pdf', '00000000-0000-0000-0000-0000000000a1');

-- RPC SECURITY DEFINER antiga que grava ignorando a RLS (como convert_lead_to_student)
create function public.test_definer_add_student(p_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.students (teacher_id, full_name) values (auth.uid(), p_name);
end $$;
grant execute on function public.test_definer_add_student(text) to authenticated;

-- Superfícies do Teacher's Hub que o aluno nunca pode alcançar (réplicas mínimas de produção):
-- comunidade, Workspace, financeiro; RPCs SECURITY DEFINER com o EXECUTE padrão do Postgres
-- (PUBLIC) e com concessão explícita a authenticated; RPC só de anon; view de diretório.
create table public.community_posts (id bigserial primary key, teacher_id uuid not null default auth.uid(), body text);
create table public.workspace_projects (id uuid primary key default gen_random_uuid(), teacher_id uuid not null default auth.uid(), name text);
create table public.invoices (id uuid primary key default gen_random_uuid(), teacher_id uuid not null default auth.uid(),
  student_id uuid, amount_cents int not null);
do $$
declare t text;
begin
  foreach t in array array['community_posts', 'workspace_projects', 'invoices'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy own_rows on public.%I for all to authenticated using (teacher_id = auth.uid()) with check (teacher_id = auth.uid())', t);
  end loop;
end $$;
grant usage on sequence public.community_posts_id_seq to authenticated;
create policy community_read on public.community_posts for select to authenticated using (true);
insert into public.community_posts (teacher_id, body) values ('00000000-0000-0000-0000-0000000000a1', 'Post da Ana'), ('00000000-0000-0000-0000-0000000000b1', 'Post da Bia');
insert into public.workspace_projects (teacher_id, name) values ('00000000-0000-0000-0000-0000000000a1', 'Projeto da Ana');
insert into public.invoices (teacher_id, student_id, amount_cents) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000005a', 15000),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000005b', 18000);

create function public.search_teachers_demo(p text) returns setof text
language sql stable security definer set search_path = '' as $$
  select full_name from public.profiles where full_name ilike '%' || p || '%' $$;  -- EXECUTE padrão (PUBLIC)
create function public.finance_summary_demo() returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(amount_cents), 0) from public.invoices where teacher_id = auth.uid() $$;  -- EXECUTE padrão (PUBLIC)
create function public.community_feed_demo() returns setof text
language sql stable security definer set search_path = '' as $$ select body from public.community_posts order by id $$;
revoke all on function public.community_feed_demo() from public, anon;
grant execute on function public.community_feed_demo() to authenticated;
create function public.workspace_projects_demo() returns setof text
language sql stable security definer set search_path = '' as $$ select name from public.workspace_projects $$;
revoke all on function public.workspace_projects_demo() from public, anon;
grant execute on function public.workspace_projects_demo() to authenticated;
create function public.public_waitlist_demo() returns text
language sql stable security definer set search_path = '' as $$ select 'ok'::text $$;
revoke all on function public.public_waitlist_demo() from public, authenticated;
grant execute on function public.public_waitlist_demo() to anon;
create view public.teacher_directory_demo as select id, full_name from public.profiles;
grant select on public.teacher_directory_demo to authenticated;

create table public.zz_snapshot as
  select 'profiles' as t, md5(string_agg(x::text, '|' order by x.id)) as h from public.profiles x
  union all select 'teacher_subscriptions', md5(string_agg(x::text, '|' order by x.teacher_id)) from public.teacher_subscriptions x
  union all select 'students', md5(string_agg(x::text, '|' order by x.id)) from public.students x
  union all select 'calendar_events', md5(string_agg(x::text, '|' order by x.id)) from public.calendar_events x
  union all select 'lesson_plans', md5(string_agg(x::text, '|' order by x.id)) from public.lesson_plans x;
alter table public.zz_snapshot enable row level security;
