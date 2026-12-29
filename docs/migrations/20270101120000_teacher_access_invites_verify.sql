-- Verificação SOMENTE LEITURA de 20270101120000_teacher_access_invites_manual.sql
-- Nome sugerido para salvar a consulta: "Bloom — Convites de acesso gratuito (verificação)"
-- Todas as linhas devem retornar ok = true. Não grava nada.
select 'tabelas de convite e auditoria existem com RLS ativo' as item,
       coalesce((select bool_and(c.relrowsecurity) from pg_class c
                  where c.oid in (to_regclass('public.teacher_access_invites'), to_regclass('public.teacher_access_invite_actions'))
                 having count(*) = 2), false) as ok
union all
select 'nenhum privilégio de anon/authenticated nas tabelas de convite',
       not exists (select 1 from information_schema.role_table_grants g
                    where g.table_schema = 'public'
                      and g.table_name in ('teacher_access_invites', 'teacher_access_invite_actions')
                      and g.grantee in ('anon', 'authenticated', 'PUBLIC'))
union all
select 'um convite ativado por conta (índice único)',
       to_regclass('public.teacher_access_invites_one_per_account') is not null
union all
select 'RPCs de convite: authenticated executa, anon/PUBLIC não',
       (select bool_and(has_function_privilege('authenticated', f, 'execute')
                        and not has_function_privilege('anon', f, 'execute'))
          from unnest(array[
            'public.admin_create_teacher_invite(text, text, integer)',
            'public.admin_regenerate_teacher_invite_link(uuid)',
            'public.admin_extend_teacher_invite(uuid, integer)',
            'public.admin_revoke_teacher_invite(uuid, text)',
            'public.admin_list_teacher_invites()',
            'public.teacher_invite_activate(text)',
            'public.my_teacher_invite()']::regprocedure[]) f)
union all
select 'auxiliares internas fora do alcance de authenticated',
       not has_function_privilege('authenticated', 'public.teacher_invite_access_until(uuid, timestamptz)', 'execute')
       and not has_function_privilege('authenticated', 'public.teacher_invite_require_admin()', 'execute')
union all
select 'teacher_has_pro_access considera o convite e mantém a regra anterior',
       position('teacher_invite_access_until' in pg_get_functiondef('public.teacher_has_pro_access(uuid)'::regprocedure)) > 0
       and position('billing_teacher_access' in pg_get_functiondef('public.teacher_has_pro_access(uuid)'::regprocedure)) > 0
union all
select 'teste com cartão: conta que usou convite não é elegível',
       position('teacher_access_invites' in pg_get_functiondef('public.billing_trial_eligible(uuid, boolean)'::regprocedure)) > 0
union all
select 'tabelas classificadas no bloqueio de gravações (isentas, com motivo)',
       (select count(*) from public.bloom_write_gate_exemptions
         where table_name in ('teacher_access_invites', 'teacher_access_invite_actions')) = 2
union all
select 'bloqueio de leitura: nenhuma RPC sem revisão',
       to_regprocedure('public.bloom_read_gate_rpc_review()') is null
       or not exists (select 1 from public.bloom_read_gate_rpc_review())
union all
select 'isolamento do aluno ok',
       to_regprocedure('public.bloom_student_exposure()') is null
       or not exists (select 1 from public.bloom_student_exposure());
