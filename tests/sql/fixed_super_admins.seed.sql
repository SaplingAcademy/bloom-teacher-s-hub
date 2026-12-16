-- PREPARAÇÃO LOCAL para tests/sql/fixed_super_admins.test.sql (NUNCA no Supabase).
-- Completa a simulação do Supabase Auth com as colunas reais usadas pela migration e auth.identities.
alter table auth.users add column if not exists email text;
alter table auth.users add column if not exists email_confirmed_at timestamptz;
alter table auth.users add column if not exists confirmation_sent_at timestamptz;
alter table auth.users add column if not exists created_at timestamptz not null default now();
alter table auth.users add column if not exists raw_user_meta_data jsonb not null default '{}';
alter table auth.users add column if not exists raw_app_meta_data jsonb not null default '{}';
create table if not exists auth.identities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  identity_data jsonb not null default '{}'
);
-- conta autorizada que JÁ existia antes da migration (verificada por e-mail) → regularização
insert into auth.users (id, email, confirmation_sent_at, email_confirmed_at)
values ('00000000-0000-0000-0000-0000000000a0', 'TeacherGiovanaBotelho@gmail.com', now() - interval '3 days', now() - interval '3 days');
insert into public.profiles (id) values ('00000000-0000-0000-0000-0000000000a0');
