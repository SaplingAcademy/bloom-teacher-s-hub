-- ============================================================================
-- DADOS LOCAIS para tests/sql/progress_reports.test.sql. NUNCA executar no Supabase de produção.
-- Aplicado depois do setup e da cadeia de planos/cobrança, ANTES da Etapa 1 (20261201120000), que
-- vem antes do bloqueio e do portal, como em produção; depois a Etapa 2 (20261211120000). Use tests/sql/progress_reports.run.sh.
--   Professora A (...0a): aluna a1 com 6 aulas realizadas em novembro/2026 e 1 cancelada.
--   Professora B (...0b): aluno b1 com 1 aula.
-- ============================================================================
\set QUIET on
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

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@prof.test'),
  ('00000000-0000-0000-0000-00000000000b', 'b@prof.test');
insert into public.students (id, teacher_id, full_name) values
  ('a1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'Aluna A1'),
  ('b1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b', 'Aluno B1');
insert into public.calendar_events (id, teacher_id, student_id, date, status)
select ('e1000000-0000-0000-0000-00000000000' || n)::uuid, '00000000-0000-0000-0000-00000000000a',
       'a1000000-0000-0000-0000-000000000001', date '2026-11-02' + (n - 1) * 7,
       case when n = 7 then 'Cancelled' else 'Completed' end
  from generate_series(1, 7) n;
insert into public.calendar_events (id, teacher_id, student_id, date, status) values
  ('e2000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b', 'b1000000-0000-0000-0000-000000000001', '2026-11-04', 'Completed');
