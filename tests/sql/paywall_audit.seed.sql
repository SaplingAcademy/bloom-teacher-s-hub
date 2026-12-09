-- ============================================================================
-- DADOS LOCAIS da auditoria do paywall (tests/sql/paywall_audit.run.sh), aplicados ANTES do
-- bloqueio de gravações (20261207120000) para que as tabelas do onboarding sejam protegidas
-- como em produção. Mesmas tabelas mínimas de onboarding_write_gate.seed.sql, sem `settings`
-- (já criada por bloom_student_portal.setup.sql). NUNCA executar no Supabase de produção.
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

do $$
declare t text;
begin
  foreach t in array array['packages', 'business_goals', 'teacher_time_off', 'onboarding'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy own_rows on public.%I for all to authenticated using (teacher_id = auth.uid()) with check (teacher_id = auth.uid())', t);
  end loop;
end $$;

-- colunas reais de auth.users usadas pelo aceite jurídico (mesmas de legal_acceptance.seed.sql)
alter table auth.users add column if not exists invited_at timestamptz;
alter table auth.users add column if not exists raw_user_meta_data jsonb not null default '{}';
