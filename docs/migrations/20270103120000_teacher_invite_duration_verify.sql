-- Verificação SOMENTE LEITURA de 20270103120000_teacher_invite_duration_manual.sql
-- Nome sugerido para salvar a consulta: "Bloom — Convites: alterar duração (verificação)"
-- Todas as linhas devem retornar ok = true. Não grava nada.
select 'função admin_set_teacher_invite_duration instalada' as item,
       to_regprocedure('public.admin_set_teacher_invite_duration(uuid, integer)') is not null as ok
union all
select 'somente authenticated executa (anon não; o banco ainda exige super_admin)',
       has_function_privilege('authenticated', 'public.admin_set_teacher_invite_duration(uuid, integer)', 'execute')
       and not has_function_privilege('anon', 'public.admin_set_teacher_invite_duration(uuid, integer)', 'execute')
union all
select 'a função exige super_admin',
       position('teacher_invite_require_admin' in pg_get_functiondef('public.admin_set_teacher_invite_duration(uuid, integer)'::regprocedure)) > 0
union all
select 'período de convite ativado contado da ativação (activated_at + dias)',
       position('v_row.activated_at + make_interval(days => p_days)' in pg_get_functiondef('public.admin_set_teacher_invite_duration(uuid, integer)'::regprocedure)) > 0
union all
select 'ativação continua usando a duração do convite (now() + duration_days)',
       position('now() + make_interval(days => v_row.duration_days)' in pg_get_functiondef('public.teacher_invite_activate(text)'::regprocedure)) > 0
union all
select 'auditoria aceita set_duration',
       exists (select 1 from pg_constraint where conrelid = 'public.teacher_access_invite_actions'::regclass
                and contype = 'c' and pg_get_constraintdef(oid) like '%set_duration%')
union all
select 'nenhum convite ativado com fim diferente de ativação + duração (fora prorrogações)',
       not exists (select 1 from public.teacher_access_invites i
                    where i.activated_at is not null
                      and i.access_ends_at <> i.activated_at + make_interval(days => i.duration_days)
                      and not exists (select 1 from public.teacher_access_invite_actions a
                                       where a.invite_id = i.id and a.action in ('extend', 'revoke')))
union all
select 'nenhuma RPC sem revisão no bloqueio de leitura',
       to_regprocedure('public.bloom_read_gate_rpc_review()') is null
       or not exists (select 1 from public.bloom_read_gate_rpc_review());
