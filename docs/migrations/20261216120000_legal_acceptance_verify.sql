-- Verificação SOMENTE LEITURA de 20261216120000_legal_acceptance_manual.sql
-- Todas as linhas devem retornar ok = true. Não grava nada.
select 'versões vigentes configuradas' as item,
       (select count(*) = 1 from public.legal_settings) as ok
union all
select 'funções instaladas',
       to_regprocedure('public.accept_legal_documents(text, text, text)') is not null
       and to_regprocedure('public.my_legal_status()') is not null
       and to_regprocedure('public.legal_acceptance_required(uuid)') is not null
       and to_regprocedure('public.legal_has_current_acceptance(uuid)') is not null
union all
select 'aceite no cadastro por e-mail (trigger em auth.users)',
       exists (select 1 from pg_trigger where tgname = 'legal_acceptance_on_signup' and not tgisinternal)
union all
select 'trava de onboarding sem aceite',
       exists (select 1 from pg_trigger t where t.tgname = 'legal_onboarding_guard'
                 and t.tgrelid = 'public.profiles'::regclass and not t.tgisinternal)
union all
select 'aceites: RLS ativa, professor só lê, nenhuma escrita pelo cliente',
       (select relrowsecurity from pg_class where oid = 'public.legal_acceptances'::regclass)
       and has_table_privilege('authenticated', 'public.legal_acceptances', 'select')
       and not has_table_privilege('authenticated', 'public.legal_acceptances', 'insert,update,delete')
       and not has_table_privilege('anon', 'public.legal_acceptances', 'select,insert,update,delete')
       and not has_table_privilege('authenticated', 'public.legal_settings', 'insert,update,delete')
union all
select 'funções internas não executáveis por clientes',
       not has_function_privilege('authenticated', 'public.legal_acceptance_required(uuid)', 'execute')
       and not has_function_privilege('anon', 'public.accept_legal_documents(text, text, text)', 'execute')
       and not has_function_privilege('anon', 'public.my_legal_status()', 'execute')
union all
select 'tabelas novas classificadas no bloqueio de gravações',
       not exists (select 1 from public.bloom_write_gate_unclassified())
union all
select 'contas anteriores à exigência não são afetadas',
       not exists (select 1 from auth.users u, public.legal_settings s
                    where u.created_at < s.required_since and public.legal_acceptance_required(u.id));
