-- Verificação de 20261224120000_paywall_read_gate_rpc_review_manual.sql (SOMENTE LEITURA).
-- Uma única consulta: todas as linhas com ok = true. Em "pendentes", a lista deve ser vazia.
select 'RPCs de membros/convites de projetos protegidas pelo portão' as check_name,
       not exists (
         select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public'
            and p.proname in ('invite_project_member', 'leave_project', 'list_my_project_invites',
                              'list_project_members', 'remove_project_member', 'respond_project_invite')
            and coalesce(obj_description(p.oid, 'pg_proc'), '') not like 'bloom_read_gate_wrapper:%') as ok,
       '' as pendentes
union all
select 'auxiliares, diagnóstico e ativação de contratos continuam fora do portão',
       not exists (
         select 1 from bloom_gated.wrapped_functions w
          where w.function_name in ('is_my_contact', 'workspace_media_note_rule', 'workspace_note_accessible',
                                    'workspace_personal_note_owned', 'workspace_project_accessible',
                                    'workspace_project_owner', 'workspace_project_writable',
                                    'accept_teacher_diagnostic_consent', 'complete_teacher_diagnostic',
                                    'get_my_teacher_diagnostic', 'save_teacher_diagnostic_step',
                                    'activate_due_scheduled_contracts')),
       ''
union all
select 'nenhuma RPC SECURITY DEFINER do professor sem revisão',
       not exists (select 1 from public.bloom_read_gate_rpc_review()),
       coalesce((select string_agg(signature || '=' || status, ', ') from public.bloom_read_gate_rpc_review()), '')
union all
select 'nenhuma candidata bloqueada por dependências',
       not exists (select 1 from bloom_gated.blocked_candidates()),
       coalesce((select string_agg(signature || '=' || reason, ', ') from bloom_gated.blocked_candidates()), '');
