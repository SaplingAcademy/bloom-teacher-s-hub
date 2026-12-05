-- Simula, no banco descartável, as estruturas do Teacher's Hub que o ecossistema reutiliza
-- (colunas de lesson_plans, attendance_records, lesson_plan_documents). NUNCA executar em produção.
alter table public.lesson_plans add column if not exists student_id uuid references public.students(id) on delete cascade,
  add column if not exists class_id uuid references public.classes(id) on delete cascade,
  add column if not exists lesson_number integer, add column if not exists completed boolean not null default false,
  add column if not exists archived_document_id uuid;
create table if not exists public.lesson_plan_documents (id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete cascade,
  student_id uuid references public.students(id) on delete cascade, class_id uuid references public.classes(id) on delete cascade,
  plan_number integer not null default 1, title text, snapshot jsonb not null default '[]'::jsonb);
create table if not exists public.attendance_records (id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete cascade,
  event_id uuid not null references public.calendar_events(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  status text not null default 'present' check (status in ('present', 'absent', 'late', 'excused')),
  notes text default '', unique (event_id, student_id));
do $$
declare t text;
begin
  foreach t in array array['lesson_plan_documents', 'attendance_records'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists own_rows on public.%I', t);
    execute format('create policy own_rows on public.%I for all to authenticated using (teacher_id = auth.uid()) with check (teacher_id = auth.uid())', t);
    perform public.bloom_student_isolate(('public.' || t)::regclass);
    insert into public.bloom_write_gate_exemptions (table_name, reason) values (t, 'tabela simulada de teste') on conflict do nothing;
  end loop;
end $$;
-- fuso do professor (em produção: public.profiles.timezone, lido pelo Teacher's Hub)
alter table public.profiles add column if not exists timezone text;
