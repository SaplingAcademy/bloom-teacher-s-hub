-- ============================================================================
-- AUDITORIA DO PAYWALL — SOMENTE LEITURA (seguro para o SQL Editor de produção)
-- Só SELECTs no catálogo: não grava, não altera grants nem dados.
-- Cobre o que o repositório não consegue auditar localmente (tabelas/políticas criadas
-- pelo Lovable ou pelo painel). Cada consulta deve voltar VAZIA, salvo indicação.
-- ============================================================================

-- 1. Tabelas de public sem RLS (esperado: vazio)
select c.relname as tabela_sem_rls
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity
 order by 1;

-- 2. Tabelas de public sem classificação no bloqueio de gravações (esperado: vazio)
select * from public.bloom_write_gate_unclassified();

-- 3. Políticas permissivas "true" para anon/authenticated/public (revisar uma a uma)
select schemaname, tablename, policyname, cmd, roles, qual, with_check
  from pg_policies
 where schemaname in ('public', 'storage') and permissive = 'PERMISSIVE'
   and (coalesce(qual, '') in ('true', '(true)') or coalesce(with_check, '') in ('true', '(true)'))
   and (roles && array['anon', 'authenticated', 'public']::name[])
 order by 1, 2, 3;

-- 4. Funções SECURITY DEFINER de public executáveis pelo cliente
--    (comparar com o inventário revisado em tests/sql/paywall_audit.test.sql, seção 9)
select p.oid::regprocedure as funcao,
       has_function_privilege('anon', p.oid, 'execute') as anon,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prosecdef
   and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))
 order by 1::text;

-- 5. Grants de escrita do cliente em tabelas de cobrança/papéis/aceite (esperado: vazio)
select table_name, grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public' and grantee in ('anon', 'authenticated', 'PUBLIC')
   and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
   and (table_name like 'billing\_%' or table_name in ('teacher_subscriptions', 'user_roles',
        'legal_acceptances', 'legal_settings', 'bloom_write_gate_exemptions'))
 order by 1, 2, 3;

-- 6. anon gravando em qualquer tabela de public (esperado: vazio, salvo exceções documentadas)
select table_name, privilege_type
  from information_schema.role_table_grants
 where table_schema = 'public' and grantee in ('anon', 'PUBLIC')
   and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
 order by 1, 2;

-- 7. Buckets públicos do Storage (revisar: arquivos privados nunca em bucket público)
select id, public from storage.buckets where public order by 1;

-- 8. Políticas do Storage (revisar: leitura/escrita por dono ou pasta <teacher id>/…;
--    escrita protegida por bloom_write_gate_bucket nos buckets do professor)
select policyname, permissive, cmd, roles, qual, with_check
  from pg_policies where schemaname = 'storage' and tablename = 'objects'
 order by 1;

-- 9. Configuração atual do paywall (só leitura)
select require_subscription_for_new_accounts, require_subscription_since, enforce_write_block
  from public.billing_settings;

-- 10. Contas que exigem assinatura e hoje estão bloqueadas, por situação (contagens, sem dados pessoais)
select g.gate,
       exists (select 1 from public.billing_subscriptions b
                where b.teacher_id = s.teacher_id and b.dev_mode = false and b.activated_at is not null) as ja_pagou,
       count(*) as contas
  from public.teacher_subscriptions s
  cross join lateral public.billing_access_gate(s.teacher_id) g
 where public.billing_account_requires_subscription(s.teacher_id)
 group by 1, 2 order by 1, 2;
