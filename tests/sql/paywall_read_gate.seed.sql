-- ============================================================================
-- DADOS LOCAIS de tests/sql/paywall_read_gate.run.sh, aplicados DEPOIS da cadeia do paywall e
-- ANTES de 20261223120000. Simula RPCs SECURITY DEFINER de produção que ignoram RLS (contatos,
-- comunidade) e o bucket avatars. NUNCA executar no Supabase de produção.
-- ============================================================================
\set QUIET on
insert into storage.buckets (id) values ('avatars') on conflict do nothing;

-- conjunto (TABLE), grants só para authenticated (anon revogado de propósito)
create function public.list_my_contacts()
returns table (id uuid, full_name text)
language sql stable security definer set search_path = '' as $$
  select s.id, s.full_name from public.students s where s.teacher_id = auth.uid() order by s.full_name $$;
revoke execute on function public.list_my_contacts() from public, anon;

-- composto (SETOF tabela)
create function public.get_public_teacher_profiles()
returns setof public.profiles
language sql stable security definer set search_path = '' as $$
  select p.* from public.profiles p order by p.id limit 3 $$;

-- escalar volátil com argumento
create function public.water_idea(p_amount integer)
returns integer
language plpgsql security definer set search_path = '' as $$
begin
  return p_amount + (select count(*)::int from public.students s where s.teacher_id = auth.uid());
end $$;

-- void
create function public.remove_contact(p_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.students s where s.id = p_id;
end $$;

-- VARIADIC
create function public.search_teachers(p_query text, variadic p_tags text[])
returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(array_length(p_tags, 1), 0) + length(p_query) $$;

-- usada por uma política: não pode ser movida (fica para revisão manual)
create function public.send_contact_request(p_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$ select p_id is not null $$;
create table public.zz_policy_dep (id uuid primary key default gen_random_uuid(), teacher_id uuid);
alter table public.zz_policy_dep enable row level security;
create policy dep on public.zz_policy_dep for select to authenticated using (public.send_contact_request(id));
select public.bloom_write_gate_protect('public.zz_policy_dep');
