-- Base mínima do schema de produção que não está nas migrations do repositório (mesma de tests/sql/bloom_student_portal.setup.sql),
-- sem papéis, auth e storage simulados: aqui eles vêm do GoTrue e da Storage API reais. NUNCA executar em produção.
insert into storage.buckets (id, name, public) values ('resources','resources',false), ('contracts','contracts',false), ('workspace-media','workspace-media',false), ('avatars','avatars',true) on conflict do nothing;
create table public.profiles (id uuid primary key references auth.users(id) on delete cascade,
  full_name text, locale text, avatar_url text, created_at timestamptz default now());
alter table public.profiles enable row level security;
grant select, insert, update, delete on public.profiles to authenticated;
create policy own_profile on public.profiles for all to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- gravada pelo gatilho de cadastro (como handle_new_user em produção), com FK para profiles
create table public.settings (id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles(id) on delete cascade, theme text default 'light');
alter table public.settings enable row level security;
grant select, insert, update on public.settings to authenticated;
create policy own_settings on public.settings for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name) values (new.id, split_part(new.email, '@', 1));
  insert into public.settings (user_id) values (new.id);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

create table public.students (id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  full_name text not null, language_studied text, level text, status text default 'Active', notes text,
  created_at timestamptz default now());
create table public.classes (id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  name text not null, status text not null default 'active');
create table public.class_members (id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  joined_at date not null default current_date, left_at date,
  status text not null default 'active');
create table public.calendar_events (id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid(), student_id uuid references public.students(id) on delete cascade,
  class_id uuid references public.classes(id) on delete set null, date date, start_time time, end_time time,
  status text default 'Scheduled', delivery_mode text default 'Online', location_link text, notes text,
  event_type text default 'individual');
create table public.lesson_plans (id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete cascade,
  event_id uuid not null unique references public.calendar_events(id) on delete cascade,
  content text default '', notes text default '');
-- tabela sem guarda, usada para simular rastro inesperado de um usuário recém-criado
create table public.zz_misc (id uuid primary key default gen_random_uuid(), teacher_id uuid);

do $$
declare t text;
begin
  foreach t in array array['students', 'classes', 'class_members', 'calendar_events', 'lesson_plans', 'zz_misc'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy own_rows on public.%I for all to authenticated using (teacher_id = auth.uid()) with check (teacher_id = auth.uid())', t);
  end loop;
end $$;

-- tabela do Workspace: não recebe a política RESTRICTIVE (pré-checagem própria), só o bloqueio de gravação
create table public.workspace_notes (id bigserial primary key, user_id uuid not null default auth.uid(), body text);
alter table public.workspace_notes enable row level security;
grant select, insert on public.workspace_notes to authenticated;
grant usage on sequence public.workspace_notes_id_seq to authenticated;
create policy own_notes on public.workspace_notes for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
