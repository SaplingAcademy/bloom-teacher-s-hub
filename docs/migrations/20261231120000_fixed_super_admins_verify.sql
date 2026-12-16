-- =========================================================================================
-- Bloom — Administradores fixos por e-mail: VERIFICAÇÃO (somente leitura)
-- Nome sugerido: "Bloom — Administradores fixos - verificação"
-- Pode rodar antes (situação atual das contas) e depois da migration. Não altera nada.
-- Colunas: verificação | ok (true/false) | detalhe
-- =========================================================================================
with lista(email) as (
  values ('nataliasantos.ingles@gmail.com'), ('teachergiovanabotelho@gmail.com')
),
contas as (
  select l.email,
         u.id,
         u.email_confirmed_at,
         u.confirmation_sent_at,
         exists (select 1 from auth.identities i
                  where i.user_id = u.id and i.provider = 'google'
                    and lower(coalesce(i.identity_data ->> 'email_verified', 'false')) = 'true') as google_verificado,
         exists (select 1 from public.user_roles r where r.user_id = u.id and r.role = 'super_admin') as super_admin
  from lista l
  left join auth.users u on lower(btrim(coalesce(u.email, ''))) = l.email
)
select 'conta ' || email as verificacao,
       (id is not null and super_admin) as ok,
       case
         when id is null then 'conta ainda não existe (recebe o papel ao se cadastrar e verificar o e-mail)'
         when super_admin then 'super_admin ativo'
         when email_confirmed_at is null then 'e-mail ainda não verificado'
         when not google_verificado and confirmation_sent_at is null then
           'confirmada sem e-mail de confirmação enviado nem Google verificado: conceder manualmente se legítimo'
         else 'verificada, sem super_admin: aplicar a migration (regularização)'
       end as detalhe
from contas
union all
select 'gatilho auth.users instalado',
       exists (select 1 from pg_trigger where tgname = 'bloom_fixed_super_admin_on_user' and not tgisinternal),
       'bloom_fixed_super_admin_on_user'
union all
select 'gatilho auth.identities instalado',
       exists (select 1 from pg_trigger where tgname = 'bloom_fixed_super_admin_on_identity' and not tgisinternal),
       'bloom_fixed_super_admin_on_identity'
union all
select 'funções novas fora do alcance de anon/authenticated',
       not exists (
         select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public'
            and p.proname in ('bloom_fixed_super_admin_emails', 'bloom_fixed_super_admin_sync',
                              'bloom_fixed_super_admin_on_user', 'bloom_fixed_super_admin_on_identity')
            and (has_function_privilege('anon', p.oid, 'execute')
                 or has_function_privilege('authenticated', p.oid, 'execute'))),
       'somente os gatilhos executam'
union all
select 'professores sem escrita em user_roles',
       not (has_table_privilege('authenticated', 'public.user_roles', 'insert')
            or has_table_privilege('authenticated', 'public.user_roles', 'update')
            or has_table_privilege('authenticated', 'public.user_roles', 'delete')
            or has_table_privilege('anon', 'public.user_roles', 'insert')),
       'ninguém se autoatribui papel pelo app'
union all
select 'papéis removidos junto com a conta (FK on delete cascade)',
       exists (
         select 1 from pg_constraint c
          where c.conrelid = 'public.user_roles'::regclass and c.contype = 'f'
            and c.confrelid = 'auth.users'::regclass and c.confdeltype = 'c'),
       'user_roles.user_id → auth.users(id)';

-- Detalhe de todos os super_admin atuais (para conferir que nenhum ficou de fora ou sobrando):
-- select u.email, r.user_id from public.user_roles r join auth.users u on u.id = r.user_id
--  where r.role = 'super_admin' order by u.email;
