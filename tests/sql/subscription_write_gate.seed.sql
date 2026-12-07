-- ============================================================================
-- DADOS LOCAIS para tests/sql/subscription_write_gate.test.sql (antes da migration)
-- NUNCA executar no Supabase de produção. Aplicado por subscription_write_gate.run.sh.
--   a  conta existente (free, requires_subscription = false)   → gate ok
--   p  Pro manual                                              → gate ok
--   s  super_admin criada com a exigência ligada               → gate ok
--   t  conta nova em teste grátis vigente                      → gate trial
--   x  conta nova que nunca assinou                            → subscription_required
--   y  conta nova com teste vencido                            → subscription_required
--   k  conta nova com assinatura paga ativa                    → gate ok
-- ============================================================================
\set QUIET on
insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000000a1'), ('00000000-0000-0000-0000-0000000000b1'),
  ('00000000-0000-0000-0000-0000000000c1'), ('00000000-0000-0000-0000-0000000000d1'),
  ('00000000-0000-0000-0000-0000000000e1'), ('00000000-0000-0000-0000-0000000000f1'),
  ('00000000-0000-0000-0000-000000000011');

-- contas existentes, criadas com a exigência desligada
insert into public.profiles (id) values ('00000000-0000-0000-0000-0000000000a1'), ('00000000-0000-0000-0000-0000000000b1');
update public.teacher_subscriptions set plan = 'pro' where teacher_id = '00000000-0000-0000-0000-0000000000b1';

-- contas novas, com a exigência ligada
update public.billing_settings set require_subscription_for_new_accounts = true;
insert into public.profiles (id) values
  ('00000000-0000-0000-0000-0000000000c1'), ('00000000-0000-0000-0000-0000000000d1'),
  ('00000000-0000-0000-0000-0000000000e1'), ('00000000-0000-0000-0000-0000000000f1'),
  ('00000000-0000-0000-0000-000000000011');
insert into public.user_roles (user_id, role) values ('00000000-0000-0000-0000-0000000000c1', 'super_admin');

create function pg_temp.ev(p_id text, p_type text, p_checkout text, p_subs text, p_extra jsonb) returns jsonb
language sql as $$
  select jsonb_build_object('event_id', p_id, 'event_type', p_type, 'dev_mode', false, 'occurred_at', now(),
    'checkout_id', p_checkout, 'subscription_id', p_subs, 'payload', '{}'::jsonb) || p_extra $$;

-- t e y: teste grátis no cartão; y tem o fim do teste no passado
select public.billing_register_checkout('00000000-0000-0000-0000-0000000000d1', 'bill_t', null, 'CARD', 8900, false, true);
select public.billing_apply_event(pg_temp.ev('ev_t', 'subscription.trial_started', 'bill_t', 'subs_t',
  jsonb_build_object('method', 'CARD', 'trial_ends_at', now() + interval '4 days')));
select public.billing_register_checkout('00000000-0000-0000-0000-0000000000f1', 'bill_y', null, 'CARD', 8900, false, true);
select public.billing_apply_event(pg_temp.ev('ev_y', 'subscription.trial_started', 'bill_y', 'subs_y',
  jsonb_build_object('method', 'CARD', 'trial_ends_at', now() + interval '4 days')));
update public.billing_subscriptions set trial_ends_at = now() - interval '1 day' where provider_checkout_id = 'bill_y';

-- k: assinatura paga (Pix) ativa
select public.billing_register_checkout('00000000-0000-0000-0000-000000000011', 'bill_k', null, 'PIX', 7880, false);
select public.billing_apply_event(pg_temp.ev('ev_k', 'subscription.completed', 'bill_k', 'subs_k',
  jsonb_build_object('method', 'PIX', 'period_end', now() + interval '20 days')));

-- a exigência volta a ficar desligada (como em produção hoje)
update public.billing_settings set require_subscription_for_new_accounts = false;

-- dados operacionais existentes
insert into public.students (teacher_id, name) values
  ('00000000-0000-0000-0000-0000000000a1', 'Aluno A'), ('00000000-0000-0000-0000-0000000000e1', 'Aluno X'),
  ('00000000-0000-0000-0000-0000000000f1', 'Aluno Y');
insert into storage.objects (bucket_id, name, owner) values
  ('resources', 'x/antigo.pdf', '00000000-0000-0000-0000-0000000000e1');

-- tabela com escrita anônima (formulário público), decidida apenas pela RLS
create table public.public_signups (id bigserial primary key, email text);
alter table public.public_signups enable row level security;
grant insert on public.public_signups to anon;
grant usage on sequence public.public_signups_id_seq to anon;
create policy anon_insert on public.public_signups for insert to anon with check (true);

-- RPC SECURITY DEFINER que grava ignorando a RLS (como convert_lead_to_student etc.)
create function public.test_definer_add_student(p_teacher uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.students (teacher_id, name) values (p_teacher, p_name);
end $$;
grant execute on function public.test_definer_add_student(uuid, text) to authenticated;

-- RPC SECURITY DEFINER executável por anon (caminho anônimo que poderia ser usado para contornar)
create function public.test_anon_definer_add_student(p_teacher uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.students (teacher_id, name) values (p_teacher, p_name);
end $$;
grant execute on function public.test_anon_definer_add_student(uuid, text) to anon;

-- RPC que grava numa tabela isenta e numa protegida no mesmo comando (reversão integral)
create function public.test_definer_profile_and_student(p_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set full_name = p_name where id = auth.uid();
  insert into public.students (teacher_id, name) values (auth.uid(), p_name);
end $$;
grant execute on function public.test_definer_profile_and_student(text) to authenticated;

-- cascatas: aluno → anotações (protegida) e perfil (isento) → itens do perfil (protegida)
create table public.zz_student_notes (id bigserial primary key,
  student_id bigint not null references public.students(id) on delete cascade, note text);
-- pai que será marcado como isento no teste, com filho protegido
create table public.zz_exempt_parent (id bigserial primary key, teacher_id uuid not null);
create table public.zz_exempt_child (id bigserial primary key,
  parent_id bigint not null references public.zz_exempt_parent(id) on delete cascade);
alter table public.zz_exempt_parent enable row level security;
grant select, delete on public.zz_exempt_parent to authenticated;
create policy own_parent on public.zz_exempt_parent for all to authenticated using (teacher_id = auth.uid());
insert into public.zz_student_notes (student_id, note)
  select id, 'nota' from public.students where name in ('Aluno A', 'Aluno X');
insert into public.zz_exempt_parent (id, teacher_id) values (1, '00000000-0000-0000-0000-0000000000e1');
insert into public.zz_exempt_child (parent_id) values (1);

-- tabela pertencente a uma extensão: deve ser ignorada pela instalação e pela classificação
create table public.zz_extension_table (id int);
alter extension plpgsql add table public.zz_extension_table;

-- fotografia dos dados de professores antes da migration (para provar que ela não altera nada)
create table public.zz_test_snapshot as
  select 'teacher_subscriptions' as tabela, md5(string_agg(t::text, '|' order by t.teacher_id)) as hash from public.teacher_subscriptions t
  union all select 'billing_subscriptions', md5(string_agg(b::text, '|' order by b.id)) from public.billing_subscriptions b
  union all select 'students', md5(string_agg(s::text, '|' order by s.id)) from public.students s
  union all select 'storage.objects', md5(string_agg(o::text, '|' order by o.id)) from storage.objects o;
-- fotografia linha a linha das contas, com a elegibilidade ao backfill de 20261212120000
-- (teste grátis de produção vigente em conta ainda free): só essas linhas podem mudar
create table public.zz_test_snapshot_teachers as
  select t.teacher_id, to_jsonb(t) as row_before,
         exists (select 1 from public.billing_subscriptions b
                  where b.teacher_id = t.teacher_id and b.dev_mode = false and b.status = 'trialing'
                    and b.trial_ends_at > now()) and t.plan = 'free' as backfill_eligible
    from public.teacher_subscriptions t;
