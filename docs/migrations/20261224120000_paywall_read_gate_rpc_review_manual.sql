-- =============================================================================================
-- Bloom — Bloqueio de leitura: revisão das RPCs SECURITY DEFINER apontadas pela auditoria
-- pré-instalação de produção (complemento de 20261223120000_paywall_read_gate_manual.sql)
-- =============================================================================================
-- Aplicar DEPOIS de 20261223120000 (manual, SQL Editor). Idempotente. Não toca dados.
--
-- A auditoria encontrou RPCs SECURITY DEFINER executáveis por professores fora das duas listas.
-- Decisão por função (docs/paywall-read-gate.md, seção "Revisão das RPCs"):
--   PROTEGIDAS (passam pelo portão de leitura): membros e convites de projetos do Workspace —
--     invite_project_member, leave_project, list_my_project_invites, list_project_members,
--     remove_project_member, respond_project_invite. Leem dados de colaboração (membros, convites,
--     projetos) ignorando o RLS, então uma conta sem assinatura não pode usá-las.
--   ABERTAS (revisadas):
--     • auxiliares de políticas que só respondem true/false para o próprio usuário:
--       is_my_contact, workspace_media_note_rule, workspace_note_accessible,
--       workspace_personal_note_owned, workspace_project_accessible, workspace_project_owner,
--       workspace_project_writable (usadas pelas políticas de RLS; o bloqueio das tabelas já vale);
--     • diagnóstico inicial do próprio professor (tabela isenta, fora do fluxo atual):
--       accept_teacher_diagnostic_consent, complete_teacher_diagnostic, get_my_teacher_diagnostic,
--       save_teacher_diagnostic_step;
--     • activate_due_scheduled_contracts: só grava (e o portão de gravação já recusa contas sem
--       assinatura) e devolve apenas uma contagem; também é chamada pelo agendador.
-- Mesmas regras de 20261223120000: o invólucro só é criado para quem existe, é SECURITY DEFINER,
-- o cliente executa e não tem dependências. Reaplicar 20261223120000 depois deste arquivo volta as
-- listas antigas (as funções continuam protegidas, mas as abertas reaparecem na revisão): nesse
-- caso, reaplique este arquivo em seguida.
-- Reversão: 20261224120000_paywall_read_gate_rpc_review_rollback.sql.
-- =============================================================================================
begin;
set local client_min_messages = warning;

do $$
begin
  if to_regprocedure('bloom_gated.wrap(regprocedure)') is null
     or to_regprocedure('bloom_gated.target_names()') is null
     or to_regprocedure('public.bloom_read_gate_assert()') is null then
    raise exception 'PRECHECK: aplique antes 20261223120000_paywall_read_gate_manual.sql';
  end if;
end $$;

create or replace function bloom_gated.target_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'activate_student_contract', 'cancel_contact_request', 'convert_lead_to_student', 'create_project_task',
    'edit_community_post', 'get_community_leaderboard', 'get_public_teacher_profiles', 'list_my_contacts',
    'placement_finish_guided_application', 'placement_import_bank_items', 'placement_record_guided_response',
    'placement_start_guided_application', 'remove_contact', 'reschedule_calendar_occurrence',
    'respond_contact_request', 'restore_community_post_version', 'search_teachers', 'send_contact_request',
    'set_project_item_assignees', 'soft_delete_community_post', 'student_portal_grade_submission',
    'student_portal_issue_code', 'student_portal_set_access', 'student_portal_teacher_progress', 'water_idea',
    -- 20261224120000: membros e convites de projetos do Workspace
    'invite_project_member', 'leave_project', 'list_my_project_invites', 'list_project_members',
    'remove_project_member', 'respond_project_invite'
  ]::text[]
$$;

create or replace function bloom_gated.reviewed_open_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'accept_legal_documents', 'acknowledge_plan_upgrade', 'app_write_allowed', 'assert_library_resource_access',
    'bloom_event_belongs_to_teacher', 'bloom_onboarding_initial_setup', 'bloom_read_allowed',
    'bloom_student_in_event', 'can_access_academy', 'has_role', 'interactive_game_check', 'interactive_game_public',
    'interactive_game_start', 'list_admin_teachers', 'list_teacher_diagnostics', 'my_access_gate',
    'my_billing_access', 'my_legal_status', 'placement_access_allowed', 'placement_template_readable',
    'placement_template_writable', 'set_library_resource_access', 'set_library_resource_availability',
    'set_teacher_plan', 'student_portal_available',
    -- 20261224120000: auxiliares de políticas (true/false do próprio usuário)
    'is_my_contact', 'workspace_media_note_rule', 'workspace_note_accessible', 'workspace_personal_note_owned',
    'workspace_project_accessible', 'workspace_project_owner', 'workspace_project_writable',
    -- 20261226120000: auxiliar das políticas de workspace_note_images (true/false do próprio usuário)
    'workspace_note_writable',
    -- 20261224120000: diagnóstico inicial do próprio professor (tabela isenta)
    'accept_teacher_diagnostic_consent', 'complete_teacher_diagnostic', 'get_my_teacher_diagnostic',
    'save_teacher_diagnostic_step',
    -- 20261224120000: só grava (portão de gravação) e devolve uma contagem; usada pelo agendador
    'activate_due_scheduled_contracts'
  ]::text[]
$$;

revoke all on function bloom_gated.target_names() from public, anon, authenticated;
revoke all on function bloom_gated.reviewed_open_names() from public, anon, authenticated;
grant execute on function bloom_gated.target_names() to service_role;
grant execute on function bloom_gated.reviewed_open_names() to service_role;

-- Mesmo critério do instalador de 20261223120000.
do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as fn
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = any (bloom_gated.target_names())
       and p.prosecdef and p.prokind = 'f'
       and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
       and coalesce(obj_description(p.oid, 'pg_proc'), '') not like 'bloom_read_gate_wrapper:%'
       and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))
       and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
       and not exists (select 1 from pg_depend d where d.refclassid = 'pg_proc'::regclass and d.refobjid = p.oid and d.deptype = 'n')
       and (to_regprocedure('public.bloom_student_rpcs()') is null
            or p.oid not in (select f::oid from public.bloom_student_rpcs() f))
  loop
    perform bloom_gated.wrap(r.fn);
  end loop;
end $$;

-- Nenhuma SECURITY DEFINER nova executável pelo papel do aluno.
do $$
begin
  if to_regprocedure('public.bloom_student_lock_functions()') is not null then
    perform public.bloom_student_lock_functions();
  end if;
end $$;

commit;
