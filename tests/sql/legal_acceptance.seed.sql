-- PREPARAÇÃO LOCAL para tests/sql/legal_acceptance.test.sql (NUNCA no Supabase).
-- Completa a simulação do Supabase com as colunas reais de auth.users usadas pela migration,
-- profiles.onboarding_completed e a tabela de respostas do onboarding.
alter table auth.users add column if not exists created_at timestamptz not null default now();
alter table auth.users add column if not exists invited_at timestamptz;
alter table auth.users add column if not exists raw_user_meta_data jsonb not null default '{}';
alter table auth.users add column if not exists raw_app_meta_data jsonb not null default '{}';
alter table public.profiles add column if not exists onboarding_completed boolean not null default false;
create table if not exists public.onboarding (
  teacher_id uuid primary key references auth.users(id),
  answers jsonb not null default '{}'
);
alter table public.onboarding enable row level security;
grant select, insert, update on public.onboarding to authenticated;
create policy own_onboarding on public.onboarding for all to authenticated
  using (teacher_id = auth.uid()) with check (teacher_id = auth.uid());
insert into public.bloom_write_gate_exemptions (table_name, reason) values ('onboarding', 'teste local')
  on conflict (table_name) do nothing;
-- conta antiga (antes da exigência)
insert into auth.users (id, created_at) values ('00000000-0000-0000-0000-0000000000e0', now() - interval '30 days');
insert into public.profiles (id) values ('00000000-0000-0000-0000-0000000000e0');
