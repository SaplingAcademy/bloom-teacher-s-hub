-- Verificação de 20261223120000_paywall_read_gate_manual.sql (SOMENTE LEITURA).
-- Primeira consulta: todas as linhas com ok = true. As consultas seguintes devem voltar VAZIAS.
select 'interruptor enforce_read_block ligado' as check_name,
       coalesce((select s.enforce_read_block from public.billing_settings s limit 1), false) as ok
union all
select 'bloom_read_allowed executável por authenticated e não por anon',
       has_function_privilege('authenticated', 'public.bloom_read_allowed()', 'execute')
   and not has_function_privilege('anon', 'public.bloom_read_allowed()', 'execute')
union all
select 'funções internas sem EXECUTE para clientes',
       not has_function_privilege('authenticated', 'public.bloom_read_gate_assert()', 'execute')
   and not has_function_privilege('authenticated', 'public.bloom_read_gate_status()', 'execute')
   and not has_function_privilege('authenticated', 'public.bloom_read_gate_sync_table(regclass)', 'execute')
union all
select 'schema bloom_gated fora do alcance de clientes',
       not has_schema_privilege('anon', 'bloom_gated', 'usage') and not has_schema_privilege('authenticated', 'bloom_gated', 'usage')
union all
select 'política de leitura do Storage instalada',
       exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                and policyname = 'bloom_read_gate_storage_select' and permissive = 'RESTRICTIVE' and cmd = 'SELECT')
union all
select 'bloom_write_gate_protect também aplica o bloqueio de leitura',
       position('bloom_read_gate_sync_table' in pg_get_functiondef('public.bloom_write_gate_protect(regclass)'::regprocedure)) > 0
union all
select 'tabelas com bloqueio de leitura (> 0)',
       (select count(*) from public.bloom_read_gate_status() where status = 'bloqueada') > 0
union all
select 'perfil, configurações, cobrança e aceite seguem legíveis',
       not exists (select 1 from public.bloom_read_gate_status()
                    where table_name in ('profiles', 'settings', 'onboarding', 'teacher_subscriptions', 'billing_subscriptions',
                                         'billing_settings', 'user_roles', 'legal_acceptances', 'legal_settings')
                      and status <> 'aberta');

-- Tabelas com classificação incoerente (deve ser vazia)
select * from public.bloom_read_gate_unclassified();

-- RPCs SECURITY DEFINER executáveis pelo professor sem portão e fora da lista revisada (deve ser
-- vazia; cada linha = revisar e incluir em bloom_gated.target_names() ou reviewed_open_names())
select * from public.bloom_read_gate_rpc_review();

-- Candidatas que não puderam ser envolvidas por terem dependências (deve ser vazia)
select * from bloom_gated.blocked_candidates();

-- Informativo: RPCs envolvidas pelo portão
select function_name, identity_args, grant_anon, grant_authenticated from bloom_gated.wrapped_functions order by 1;

-- Informativo: views de public legíveis por authenticated sem security_invoker (ignoram RLS do
-- leitor; revisar se expõem dados de professores)
select c.relname as view_name
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind in ('v', 'm')
   and has_table_privilege('authenticated', c.oid, 'select')
   and not coalesce(c.reloptions @> array['security_invoker=true'], false)
 order by 1;

-- Informativo: buckets privados do portão marcados como públicos (URL pública ignora RLS)
select id from storage.buckets where public and public.bloom_write_gate_bucket(id);
