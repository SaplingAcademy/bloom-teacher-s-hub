-- =============================================================================================
-- REVERSÃO de 20261224120000_paywall_read_gate_rpc_review_manual.sql
-- Desfaz só este complemento: as RPCs de membros/convites de projetos voltam para public com os
-- mesmos grants (sem portão) e as listas voltam às de 20261223120000. O restante do bloqueio de
-- leitura continua instalado. Nenhum dado é tocado. Idempotente.
-- (Para remover todo o bloqueio de leitura, use 20261223120000_paywall_read_gate_rollback.sql,
-- que também desfaz estes invólucros.)
-- =============================================================================================
begin;
set local client_min_messages = warning;

do $$
declare
  r record;
begin
  if to_regclass('bloom_gated.wrapped_functions') is null then
    return;
  end if;
  for r in execute $q$
    select function_name, identity_args, grant_anon, grant_authenticated, grant_service_role
      from bloom_gated.wrapped_functions
     where function_name in ('invite_project_member', 'leave_project', 'list_my_project_invites',
                             'list_project_members', 'remove_project_member', 'respond_project_invite')$q$ loop
    execute format('drop function if exists public.%I(%s)', r.function_name, r.identity_args);
    execute format('alter function bloom_gated.%I(%s) set schema public', r.function_name, r.identity_args);
    execute format('revoke all on function public.%I(%s) from public, anon, authenticated, service_role', r.function_name, r.identity_args);
    if r.grant_anon then execute format('grant execute on function public.%I(%s) to anon', r.function_name, r.identity_args); end if;
    if r.grant_authenticated then execute format('grant execute on function public.%I(%s) to authenticated', r.function_name, r.identity_args); end if;
    if r.grant_service_role then execute format('grant execute on function public.%I(%s) to service_role', r.function_name, r.identity_args); end if;
    execute 'delete from bloom_gated.wrapped_functions where function_name = $1 and identity_args = $2' using r.function_name, r.identity_args;
  end loop;
end $$;

do $$
begin
  if to_regnamespace('bloom_gated') is null then
    return;
  end if;
  execute $f$
    create or replace function bloom_gated.target_names()
    returns text[] language sql immutable set search_path = '' as $b$
      select array[
        'activate_student_contract', 'cancel_contact_request', 'convert_lead_to_student', 'create_project_task',
        'edit_community_post', 'get_community_leaderboard', 'get_public_teacher_profiles', 'list_my_contacts',
        'placement_finish_guided_application', 'placement_import_bank_items', 'placement_record_guided_response',
        'placement_start_guided_application', 'remove_contact', 'reschedule_calendar_occurrence',
        'respond_contact_request', 'restore_community_post_version', 'search_teachers', 'send_contact_request',
        'set_project_item_assignees', 'soft_delete_community_post', 'student_portal_grade_submission',
        'student_portal_issue_code', 'student_portal_set_access', 'student_portal_teacher_progress', 'water_idea'
      ]::text[] $b$ $f$;
  execute $f$
    create or replace function bloom_gated.reviewed_open_names()
    returns text[] language sql immutable set search_path = '' as $b$
      select array[
        'accept_legal_documents', 'acknowledge_plan_upgrade', 'app_write_allowed', 'assert_library_resource_access',
        'bloom_event_belongs_to_teacher', 'bloom_onboarding_initial_setup', 'bloom_read_allowed',
        'bloom_student_in_event', 'can_access_academy', 'has_role', 'interactive_game_check', 'interactive_game_public',
        'interactive_game_start', 'list_admin_teachers', 'list_teacher_diagnostics', 'my_access_gate',
        'my_billing_access', 'my_legal_status', 'placement_access_allowed', 'placement_template_readable',
        'placement_template_writable', 'set_library_resource_access', 'set_library_resource_availability',
        'set_teacher_plan', 'student_portal_available'
      ]::text[] $b$ $f$;
  revoke all on function bloom_gated.target_names() from public, anon, authenticated;
  revoke all on function bloom_gated.reviewed_open_names() from public, anon, authenticated;
  grant execute on function bloom_gated.target_names() to service_role;
  grant execute on function bloom_gated.reviewed_open_names() to service_role;
end $$;

commit;
