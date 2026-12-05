-- =========================================================================================
-- ROLLBACK — BLOOM STUDENT: ECOSSISTEMA                                     20261209120000
-- Desfaz SOMENTE 20261209120000_bloom_student_ecosystem_manual.sql e volta o portal ao estado de
-- 20261208120000. Idempotente; uma transação. ATENÇÃO: apaga planos publicados, vínculos de aula,
-- jogos, tentativas e a biblioteca pessoal dos alunos (salvos, pastas, histórico). Lesson Plans,
-- agenda, presença, atividades e materiais do professor NÃO são alterados. Materiais nas novas
-- categorias (audio, study_guides) passam para useful_links antes de restaurar a restrição.
-- =========================================================================================
begin;

-- 1. Funções originais de 20261208120000 (mesmo corpo) --------------------------------------
create or replace function public.bloom_student_visible_activities(p_student uuid, p_teacher uuid)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select a.id from public.student_activities a
   where a.teacher_id = p_teacher and a.status = 'published'
     and exists (
       select 1 from public.student_activity_assignments x
        where x.activity_id = a.id
          and (x.student_id = p_student
               or exists (select 1 from public.class_members m
                           where m.class_id = x.class_id and m.student_id = p_student
                             and m.status = 'active' and m.left_at is null)))
$$;

create or replace function public.student_portal_progress()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c record; v_ids uuid[];
begin
  select * into c from public.bloom_student_context();
  select coalesce(array_agg(x), '{}') into v_ids from public.bloom_student_visible_activities(c.student_id, c.teacher_id) x;
  return jsonb_build_object(
    'assigned', cardinality(v_ids),
    'completed', (select count(*) from public.student_activity_submissions s
                   where s.student_id = c.student_id and s.activity_id = any(v_ids) and s.status in ('submitted', 'graded')),
    'pending', (select count(*) from unnest(v_ids) a(id)
                 where not exists (select 1 from public.student_activity_submissions s
                                    where s.activity_id = a.id and s.student_id = c.student_id and s.status in ('submitted', 'graded'))),
    'overdue', (select count(*) from public.student_activities a
                 where a.id = any(v_ids) and a.due_at < now()
                   and not exists (select 1 from public.student_activity_submissions s
                                    where s.activity_id = a.id and s.student_id = c.student_id and s.status in ('submitted', 'graded'))),
    'lessons_published', (select count(*) from public.student_portal_lessons()),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
               'activity_id', s.activity_id, 'title', a.title, 'status', s.status, 'submitted_at', s.submitted_at,
               'feedback_released', s.feedback_released,
               'feedback', case when s.feedback_released then s.feedback end,
               'score', case when s.feedback_released then s.score end,
               'max_score', case when s.feedback_released then s.max_score end)
             order by s.submitted_at desc)
        from public.student_activity_submissions s join public.student_activities a on a.id = s.activity_id
       where s.student_id = c.student_id and s.teacher_id = c.teacher_id and s.status in ('submitted', 'graded')), '[]'::jsonb));
end $$;

-- student_portal_lessons: corpo original de 20261208120000 (o ecossistema passou a usar o fuso do professor)
create or replace function public.student_portal_lessons()
returns table (event_id uuid, lesson_date date, start_time time, end_time time, status text,
               delivery_mode text, location_link text, class_name text, title text, summary text,
               objectives text, content_covered text, homework text, materials jsonb, published_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare c record;
begin
  select * into c from public.bloom_student_context();
  return query
  select e.id, e.date, e.start_time, e.end_time, e.status, e.delivery_mode,
         case when e.date >= current_date then e.location_link end,
         cl.name, p.title, p.summary, p.objectives, p.content_covered, p.homework, p.materials, p.published_at
    from public.student_lesson_publications p
    join public.calendar_events e on e.id = p.event_id and e.teacher_id = c.teacher_id
    left join public.classes cl on cl.id = e.class_id
   where p.published and p.teacher_id = c.teacher_id
     and ((e.class_id is null and e.student_id = c.student_id)
          or (e.class_id is not null and exists (
                select 1 from public.class_members m
                 where m.class_id = e.class_id and m.student_id = c.student_id
                   and e.date >= m.joined_at and (m.left_at is null or e.date <= m.left_at))))
   order by e.date desc, e.start_time desc;
end $$;

create or replace function public.bloom_student_rpcs()
returns setof regprocedure language sql stable set search_path = '' as $$
  select unnest(array[
    'public.student_portal_me()', 'public.student_portal_lessons()', 'public.student_portal_activities()',
    'public.student_portal_activity(uuid)', 'public.student_portal_save_answers(uuid, jsonb)',
    'public.student_portal_submit(uuid, jsonb)', 'public.student_portal_library()',
    'public.student_portal_progress()']::regprocedure[])
$$;

create or replace function public.bloom_student_write_allowed_tables()
returns setof text language sql immutable set search_path = '' as $$
  select unnest(array['student_activity_submissions'])
$$;

-- 2. Funções do ecossistema -----------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'public.student_portal_plans()', 'public.student_portal_plan(uuid)', 'public.student_portal_lesson(uuid)',
    'public.student_portal_library_items()', 'public.student_portal_library_open(uuid)',
    'public.student_portal_library_mark(uuid, boolean, boolean)', 'public.student_portal_folders()',
    'public.student_portal_folder_save(uuid, text)', 'public.student_portal_folder_delete(uuid)',
    'public.student_portal_folder_item(uuid, uuid, boolean)', 'public.student_portal_games()',
    'public.student_portal_game(uuid)', 'public.student_portal_game_start(uuid)',
    'public.student_portal_game_answer(uuid, text, jsonb)', 'public.student_portal_game_finish(uuid)',
    'public.student_portal_game_attempt(uuid)', 'public.student_portal_teacher_progress(uuid)',
    'public.bloom_student_lesson_summary(uuid, uuid, uuid, timestamp)', 'public.bloom_student_attempt_result(uuid)',
    'public.bloom_student_local_now(uuid)', 'public.bloom_student_game_stats(uuid, uuid)',
    'public.bloom_student_visible_events(uuid, uuid)', 'public.bloom_student_visible_library(uuid, uuid)',
    'public.bloom_student_visible_games(uuid, uuid)', 'public.bloom_student_visible_plans(uuid, uuid)',
    'public.bloom_student_plan_events(uuid)', 'public.bloom_student_attendance(uuid, uuid)',
    'public.bloom_student_game_build(text, text, jsonb, jsonb)', 'public.bloom_student_token()',
    'public.bloom_student_shuffle(jsonb)'] loop
    if to_regprocedure(f) is not null then execute 'drop function ' || f; end if;
  end loop;
end $$;

-- 3. Tabelas do ecossistema (gatilhos, políticas e classificação saem junto) ----------------
drop table if exists public.student_lesson_links;
drop table if exists public.student_library_folder_items;
drop table if exists public.student_library_folders;
drop table if exists public.student_library_saves;
drop table if exists public.student_library_views;
drop table if exists public.student_game_attempts;
drop table if exists public.student_game_assignments;
drop table if exists public.student_games;
drop table if exists public.student_game_sets;
drop table if exists public.student_learning_plans;
do $$
begin
  if to_regclass('public.bloom_write_gate_exemptions') is not null then
    delete from public.bloom_write_gate_exemptions where table_name in ('student_game_attempts', 'student_library_saves',
      'student_library_folders', 'student_library_folder_items', 'student_library_views');
  end if;
end $$;

drop function if exists public.bloom_student_plan_guard();
drop function if exists public.bloom_student_link_guard();
drop function if exists public.bloom_student_game_set_guard();
drop function if exists public.bloom_student_game_guard();
drop function if exists public.bloom_student_game_delete_guard();
drop function if exists public.bloom_student_game_assignment_guard();
drop function if exists public.bloom_student_valid_game_items(text, jsonb);
drop function if exists public.bloom_student_valid_game_settings(jsonb);
drop function if exists public.bloom_student_game_compatible(text, text);
drop function if exists public.bloom_student_lesson_state(text, date, time, time, boolean, timestamp);
drop function if exists public.bloom_student_lesson_state(text, date, boolean);
drop function if exists public.bloom_student_lesson_end(date, time, time);
drop function if exists public.bloom_student_game_publish_error(text, text, jsonb);
drop function if exists public.bloom_student_norm(text);

-- 4. Colunas acrescentadas -------------------------------------------------------------------
alter table if exists public.student_lesson_publications drop column if exists show_attendance;
do $$
begin
  if to_regclass('public.student_library_items') is not null then
    alter table public.student_library_items drop constraint if exists student_library_items_extra_ck;
    alter table public.student_library_items drop constraint if exists student_library_items_category_check;
    update public.student_library_items set category = 'useful_links' where category in ('audio', 'study_guides');
    alter table public.student_library_items add constraint student_library_items_category_check check (
      category in ('reading', 'listening', 'vocabulary', 'grammar', 'games', 'videos', 'useful_links'));
    alter table public.student_library_items drop column if exists cover_image_url, drop column if exists resource_type,
      drop column if exists estimated_minutes, drop column if exists collection;
  end if;
end $$;

-- 5. Conferência -----------------------------------------------------------------------------
do $$
declare v_bad text;
begin
  select string_agg(kind || ' ' || object_name, ', ') into v_bad from public.bloom_student_exposure();
  if v_bad is not null then raise exception 'Rollback do ecossistema: o papel do aluno ainda alcança: %', v_bad; end if;
end $$;

commit;
