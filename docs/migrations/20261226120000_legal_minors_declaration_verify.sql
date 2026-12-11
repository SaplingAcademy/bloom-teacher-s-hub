-- Verificação SOMENTE LEITURA de 20261226120000_legal_minors_declaration_manual.sql
-- Todas as linhas devem retornar ok = true. Não grava nada.
select 'versões vigentes: Termos 2026-12-11 e declaração sobre menores configurada' as item,
       (select terms_version = '2026-12-11' and minors_declaration_version is not null from public.legal_settings where id) as ok
union all
select 'funções instaladas (assinatura nova, antiga removida)',
       to_regprocedure('public.accept_legal_documents(text, text, text, text)') is not null
       and to_regprocedure('public.accept_legal_documents(text, text, text)') is null
       and to_regprocedure('public.legal_has_minors_declaration(uuid)') is not null
union all
select 'aceites: colunas da declaração presentes, sem escrita pelo cliente',
       exists (select 1 from information_schema.columns where table_schema = 'public'
                 and table_name = 'legal_acceptances' and column_name = 'minors_declaration_accepted_at')
       and not has_table_privilege('authenticated', 'public.legal_acceptances', 'insert,update,delete')
union all
select 'funções internas não executáveis por clientes',
       not has_function_privilege('authenticated', 'public.legal_has_minors_declaration(uuid)', 'execute')
       and not has_function_privilege('anon', 'public.accept_legal_documents(text, text, text, text)', 'execute')
       and has_function_privilege('authenticated', 'public.accept_legal_documents(text, text, text, text)', 'execute');
