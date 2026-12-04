-- =========================================================================================
-- ROLLBACK — Bloom Student (portal do aluno)                                20261208120000
-- Nome sugerido no SQL Editor: "Bloom Student — portal do aluno (rollback)"
--
-- Remove TUDO o que a migration criou: políticas e gatilhos de isolamento, guardas de
-- identidade, RPCs e as tabelas do portal. ATENÇÃO: apaga o conteúdo do portal (publicações,
-- atividades, envios, biblioteca e contas de aluno). Nenhuma tabela pré-existente perde dados.
-- Os usuários de Auth dos alunos já ativados NÃO são apagados por SQL: remova-os em
-- Authentication → Users (marcados com app_metadata.bloom_account = "student") se quiser.
-- Idempotente: pode ser executado mais de uma vez.
-- =========================================================================================
begin;

drop policy if exists bloom_student_deny_storage on storage.objects;

do $$
declare r record;
begin
  for r in select p.polrelid::regclass as tbl from pg_policy p
            join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and p.polname = 'bloom_student_deny' loop
    execute format('drop policy if exists bloom_student_deny on %s', r.tbl);
  end loop;
  for r in select t.tgrelid::regclass as tbl, t.tgname from pg_trigger t
            join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and not t.tgisinternal
             and t.tgname in ('bloom_student_write_block', 'aaa_bloom_student_identity_guard') loop
    execute format('drop trigger if exists %I on %s', r.tgname, r.tbl);
  end loop;
  if to_regclass('public.bloom_write_gate_exemptions') is not null then
    delete from public.bloom_write_gate_exemptions where table_name = 'student_portal_settings';
  end if;
end $$;

drop table if exists public.student_library_assignments, public.student_library_items,
  public.student_activity_submissions, public.student_activity_assignments, public.student_activity_questions,
  public.student_activities, public.student_lesson_publications, public.student_portal_accounts,
  public.student_portal_settings cascade;

drop function if exists public.student_portal_available();
drop function if exists public.student_portal_me();
drop function if exists public.student_portal_lessons();
drop function if exists public.student_portal_activities();
drop function if exists public.student_portal_activity(uuid);
drop function if exists public.student_portal_save_answers(uuid, jsonb);
drop function if exists public.student_portal_submit(uuid, jsonb);
drop function if exists public.student_portal_library();
drop function if exists public.student_portal_progress();
drop function if exists public.student_portal_issue_code(uuid, text);
drop function if exists public.student_portal_set_access(uuid, boolean);
drop function if exists public.student_portal_grade_submission(uuid, jsonb, text, boolean);
drop function if exists public.student_portal_claim_code(text);
drop function if exists public.student_portal_finish_activation(text, uuid);
drop function if exists public.student_portal_release_claim(text);
drop function if exists public.student_portal_consume_reset(text);
drop function if exists public.student_portal_enabled_for(uuid);
drop function if exists public.bloom_student_context();
drop function if exists public.bloom_student_visible_activities(uuid, uuid);
drop function if exists public.bloom_student_grade(uuid, jsonb, jsonb);
drop function if exists public.bloom_student_clean_answers(uuid, jsonb);
drop function if exists public.bloom_student_isolation_status();
drop function if exists public.bloom_student_isolate(regclass);
drop function if exists public.bloom_student_policy_skipped(text);
drop function if exists public.bloom_student_write_allowed_tables();
drop function if exists public.bloom_student_write_block();
drop function if exists public.bloom_student_footprint(uuid);
drop function if exists public.bloom_student_identity_tables();
drop function if exists public.bloom_student_identity_guard();
drop function if exists public.bloom_student_is_student_user(uuid[]);
drop function if exists public.bloom_student_library_guard();
drop function if exists public.bloom_student_assignment_guard();
drop function if exists public.bloom_student_question_guard();
drop function if exists public.bloom_student_activity_delete_guard();
drop function if exists public.bloom_student_activity_guard();
drop function if exists public.bloom_student_publication_guard();
drop function if exists public.bloom_student_touch();
drop function if exists public.bloom_student_valid_question(text, jsonb, jsonb, text);
drop function if exists public.bloom_student_valid_materials(jsonb);
drop function if exists public.bloom_student_safe_url(text);
drop function if exists public.bloom_is_student();

commit;
