-- ============================================================================
-- PREPARAÇÃO LOCAL para tests/sql/lesson_progress_records.test.sql
-- NUNCA executar no Supabase de produção.
-- Requer: papéis anon/authenticated/service_role, schema auth (auth.users, auth.uid() lendo
-- current_setting('request.jwt.claim.sub')) e public.profiles / public.students(id, teacher_id, full_name, status).
-- Cria o mínimo de calendar_events / classes / class_members e copia as funções bloom_* de
-- supabase/migrations/20260817000000_unified_lesson_plans.sql. Depois aplique a migration
-- 20261201120000_lesson_progress_records_manual.sql e rode o arquivo de testes.
-- ============================================================================
create table if not exists public.classes (id uuid primary key default gen_random_uuid(), teacher_id uuid not null, name text);
create table if not exists public.calendar_events (
  id uuid primary key default gen_random_uuid(), teacher_id uuid not null, student_id uuid references public.students(id),
  class_id uuid references public.classes(id), date date, status text default 'Scheduled');
create table if not exists public.class_members (
  id uuid primary key default gen_random_uuid(), teacher_id uuid not null, class_id uuid not null references public.classes(id),
  student_id uuid not null references public.students(id), status text not null default 'active', left_at timestamptz);
grant select, insert, update, delete on public.classes, public.calendar_events, public.class_members to authenticated;

create or replace function public.bloom_event_belongs_to_teacher(_event_id uuid, _teacher_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.calendar_events e where e.id = _event_id and e.teacher_id = _teacher_id);
$$;
create or replace function public.bloom_student_in_event(_event_id uuid, _student_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.calendar_events e
    left join public.class_members m on m.class_id = e.class_id and m.status = 'active' and m.left_at is null
    where e.id = _event_id and (e.student_id = _student_id or m.student_id = _student_id));
$$;
revoke all on function public.bloom_event_belongs_to_teacher(uuid, uuid) from public, anon;
revoke all on function public.bloom_student_in_event(uuid, uuid) from public, anon;
grant execute on function public.bloom_event_belongs_to_teacher(uuid, uuid) to authenticated;
grant execute on function public.bloom_student_in_event(uuid, uuid) to authenticated;

-- Professora A (...0a) e B (...0b); alunos: a1, a2, a3 (A) e b1 (B); turma de A com a2 e a3.
insert into public.students (id, teacher_id, full_name, status) values
  ('a1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'Aluna A1', 'Active'),
  ('a1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', 'Aluno A2', 'Active'),
  ('a1000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000a', 'Aluna A3', 'Active'),
  ('b1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b', 'Aluno B1', 'Active');
insert into public.classes (id, teacher_id, name) values ('c1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'Dupla A');
insert into public.class_members (teacher_id, class_id, student_id) values
  ('00000000-0000-0000-0000-00000000000a', 'c1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-00000000000a', 'c1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000003');
insert into public.calendar_events (id, teacher_id, student_id, class_id, date, status) values
  ('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'a1000000-0000-0000-0000-000000000001', null, '2026-11-02', 'Completed'),
  ('e1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', 'a1000000-0000-0000-0000-000000000001', null, '2026-11-09', 'Completed'),
  ('e1000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000a', 'a1000000-0000-0000-0000-000000000001', null, '2026-11-16', 'Cancelled'),
  ('e1000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-00000000000a', null, 'c1000000-0000-0000-0000-000000000001', '2026-11-03', 'Completed'),
  ('e1000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-00000000000b', 'b1000000-0000-0000-0000-000000000001', null, '2026-11-04', 'Completed');
