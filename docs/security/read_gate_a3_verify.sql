-- =============================================================================================
-- Bloom — Bloqueio de leitura: VERIFICAÇÃO (SOMENTE LEITURA) — 20261223 + 20261224 numa consulta
-- Nome sugerido: "Bloom — Bloqueio de leitura: verificação"
-- Linhas "obrigatório": ok = true. Linhas "revisão": ok = false só pede revisão manual (detalhe).
-- =============================================================================================
select 1 as ordem, 'obrigatório: interruptor enforce_read_block ligado' as item,
       coalesce((select s.enforce_read_block from public.billing_settings s limit 1), false) as ok, '' as detalhe
union all
select 2, 'obrigatório: bloom_read_allowed executável por authenticated e não por anon',
       has_function_privilege('authenticated', 'public.bloom_read_allowed()', 'execute')
       and not has_function_privilege('anon', 'public.bloom_read_allowed()', 'execute'), ''
union all
select 3, 'obrigatório: funções internas sem EXECUTE para clientes',
       not has_function_privilege('authenticated', 'public.bloom_read_gate_assert()', 'execute')
       and not has_function_privilege('authenticated', 'public.bloom_read_gate_status()', 'execute')
       and not has_function_privilege('authenticated', 'public.bloom_read_gate_sync_table(regclass)', 'execute'), ''
union all
select 4, 'obrigatório: schema bloom_gated fora do alcance de clientes',
       not has_schema_privilege('anon', 'bloom_gated', 'usage') and not has_schema_privilege('authenticated', 'bloom_gated', 'usage'), ''
union all
select 5, 'obrigatório: política de leitura do Storage (buckets privados) instalada',
       exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                and policyname = 'bloom_read_gate_storage_select' and permissive = 'RESTRICTIVE' and cmd = 'SELECT'), ''
union all
select 6, 'obrigatório: bloom_write_gate_protect também aplica o bloqueio de leitura (tabelas novas)',
       position('bloom_read_gate_sync_table' in pg_get_functiondef('public.bloom_write_gate_protect(regclass)'::regprocedure)) > 0, ''
union all
select 7, 'obrigatório: tabelas com leitura bloqueada',
       (select count(*) from public.bloom_read_gate_status() where status = 'bloqueada') > 0,
       (select count(*)::text from public.bloom_read_gate_status() where status = 'bloqueada') || ' tabela(s)'
union all
select 8, 'obrigatório: perfil, configurações, onboarding, cobrança, papéis e aceite seguem legíveis',
       not exists (select 1 from public.bloom_read_gate_status()
                    where table_name in ('profiles', 'settings', 'onboarding', 'teacher_subscriptions', 'billing_subscriptions',
                                         'billing_settings', 'user_roles', 'legal_acceptances', 'legal_settings')
                      and status <> 'aberta'), ''
union all
select 9, 'obrigatório: nenhuma tabela com classificação incoerente (exceto RLS desligado)',
       not exists (select 1 from public.bloom_read_gate_unclassified() u where u.status <> 'RLS_DESLIGADA'),
       coalesce((select string_agg(u.table_name || '=' || u.status, ', ') from public.bloom_read_gate_unclassified() u), '')
union all
select 10, 'obrigatório: RPCs de membros/convites de projetos protegidas (20261224)',
       not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname = 'public'
                      and p.proname in ('invite_project_member', 'leave_project', 'list_my_project_invites',
                                        'list_project_members', 'remove_project_member', 'respond_project_invite')
                      and coalesce(obj_description(p.oid, 'pg_proc'), '') not like 'bloom_read_gate_wrapper:%'), ''
union all
select 11, 'obrigatório: auxiliares de políticas, diagnóstico e ativação de contratos fora do portão (20261224)',
       not exists (select 1 from bloom_gated.wrapped_functions w
                    where w.function_name in ('is_my_contact', 'workspace_media_note_rule', 'workspace_note_accessible',
                                              'workspace_personal_note_owned', 'workspace_project_accessible',
                                              'workspace_project_owner', 'workspace_project_writable',
                                              'accept_teacher_diagnostic_consent', 'complete_teacher_diagnostic',
                                              'get_my_teacher_diagnostic', 'save_teacher_diagnostic_step',
                                              'activate_due_scheduled_contracts')), ''
union all
select 12, 'obrigatório: portal do aluno (RPCs do aluno) não foi envolvido',
       to_regprocedure('public.bloom_student_rpcs()') is null
       or not exists (select 1 from public.bloom_student_rpcs() f
                       where coalesce(obj_description(f::oid, 'pg_proc'), '') like 'bloom_read_gate_wrapper:%'), ''
union all
select 13, 'preservação: isolamento do Bloom Student (igual à linha 10 da pré-verificação)',
       not exists (select 1 from public.bloom_student_isolation_status() s where s.status <> 'ok'),
       coalesce((select string_agg(s.table_name || '=' || s.status, ', ') from public.bloom_student_isolation_status() s where s.status <> 'ok'), '')
union all
select 14, 'preservação: portão de gravação (igual à linha 9 da pré-verificação)',
       not exists (select 1 from public.bloom_write_gate_unclassified()),
       coalesce((select string_agg(u.table_name || '=' || u.status, ', ') from public.bloom_write_gate_unclassified() u), '')
union all
select 20, 'revisão: RPCs SECURITY DEFINER do professor sem portão e fora da lista revisada (ideal: vazio)',
       not exists (select 1 from public.bloom_read_gate_rpc_review()),
       coalesce((select string_agg(signature || '=' || status, ', ') from public.bloom_read_gate_rpc_review()), '')
union all
select 21, 'revisão: candidatas não envolvidas por terem dependências (ideal: vazio)',
       not exists (select 1 from bloom_gated.blocked_candidates()),
       coalesce((select string_agg(signature || '=' || reason, ', ') from bloom_gated.blocked_candidates()), '')
union all
select 22, 'revisão: buckets privados marcados como públicos (ideal: vazio)',
       not exists (select 1 from storage.buckets where public and public.bloom_write_gate_bucket(id)),
       coalesce((select string_agg(id, ', ') from storage.buckets where public and public.bloom_write_gate_bucket(id)), '')
union all
select 30, 'info: RPCs protegidas pelo portão', true,
       coalesce((select string_agg(function_name, ', ' order by function_name) from bloom_gated.wrapped_functions), '')
union all
select 31, 'info: professores por situação do portão', true,
       coalesce((select string_agg(g.gate || '=' || g.n, ', ' order by g.gate)
                   from (select x.gate, count(*) as n from public.profiles p
                           cross join lateral public.billing_access_gate(p.id, now()) x group by x.gate) g), '')
order by 1;
