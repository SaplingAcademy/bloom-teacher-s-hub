-- ============================================================================
-- PREPARAÇÃO LOCAL para tests/sql/subscription_write_gate.test.sql
-- NUNCA executar no Supabase de produção. Use tests/sql/subscription_write_gate.run.sh,
-- que cria um Postgres descartável e aplica tudo na ordem certa.
-- Simula o mínimo do Supabase: papéis, auth.uid() lendo o JWT da requisição, Storage
-- (storage.objects com RLS) e tabelas operacionais representativas.
-- ============================================================================
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
-- como no Supabase: service_role tem acesso total às tabelas de public
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;

create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role;

create schema storage;
create table storage.buckets (id text primary key, public boolean default false);
create table storage.objects (id bigserial primary key, bucket_id text references storage.buckets(id),
  name text not null, owner uuid);
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated, service_role;
grant select, insert, update, delete on storage.objects to authenticated, service_role;
grant usage on sequence storage.objects_id_seq to authenticated, service_role;
insert into storage.buckets (id) values ('resources'), ('contracts'), ('workspace-media'), ('avatars');
-- políticas permissivas do tipo "pasta do próprio professor", como em produção
create policy own_files on storage.objects for all to authenticated
  using (owner = auth.uid()) with check (owner = auth.uid());
-- RESTRICTIVE pré-existente (como as do mural por projeto): deve continuar valendo
create policy existing_restrictive_insert on storage.objects as restrictive for insert to authenticated
  with check (name not like 'proibido/%');

create table public.profiles (id uuid primary key references auth.users(id), full_name text, locale text);
alter table public.profiles enable row level security;
grant select, insert, update on public.profiles to authenticated;
create policy own_profile on public.profiles for all to authenticated using (id = auth.uid()) with check (id = auth.uid());

create table public.students (id bigserial primary key, teacher_id uuid not null default auth.uid(),
  name text, status text not null default 'Active');
alter table public.students enable row level security;
grant select, insert, update, delete on public.students to authenticated;
grant usage on sequence public.students_id_seq to authenticated;
create policy own_students on public.students for all to authenticated
  using (teacher_id = auth.uid()) with check (teacher_id = auth.uid());
