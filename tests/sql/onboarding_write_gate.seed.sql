-- ============================================================================
-- DADOS LOCAIS para tests/sql/onboarding_write_gate.test.sql (ANTES de 20261207120000,
-- para que as tabelas do onboarding sejam protegidas pelo bloqueio como em produção).
-- NUNCA executar no Supabase de produção. Aplicado por onboarding_write_gate.run.sh.
-- Tabelas mínimas com as colunas que o onboarding grava (RLS por professor, como no app).
-- ============================================================================
\set QUIET on
alter table public.profiles add column if not exists onboarding_completed boolean default false;

create table public.packages (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null,
  name text not null,
  price numeric not null default 0,
  lessons integer default 4,
  lesson_duration_minutes integer,
  frequency text default 'monthly',
  default_installment_count integer,
  billing_model text,
  billing_duration_type text,
  contract_duration_months integer,
  method text default 'online',
  created_at timestamptz default now()
);
create table public.business_goals (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null,
  title text not null,
  target_value numeric not null,
  metric_name text not null,
  updated_at timestamptz default now(),
  unique (teacher_id, metric_name)
);
create table public.teacher_time_off (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null,
  start_date date not null,
  end_date date not null,
  type text not null default 'Férias',
  title text,
  notes text,
  constraint teacher_time_off_valid_range check (end_date >= start_date)
);
create table public.onboarding (teacher_id uuid primary key, answers jsonb);
create table public.settings (teacher_id uuid primary key, currency text, working_availability jsonb);

do $$
declare t text;
begin
  foreach t in array array['packages', 'business_goals', 'teacher_time_off', 'onboarding', 'settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy own_rows on public.%I for all to authenticated using (teacher_id = auth.uid()) with check (teacher_id = auth.uid())', t);
  end loop;
end $$;
