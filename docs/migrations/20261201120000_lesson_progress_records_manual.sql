-- ============================================================================
-- Relatório de Progresso — Etapa 1: registro de progresso por aula — MANUAL
-- ----------------------------------------------------------------------------
-- Executar no SQL Editor do Supabase, inteiro e de uma vez, ANTES do merge/deploy da interface.
-- Pré-requisitos já existentes: public.calendar_events, public.students, public.class_members e as
-- funções public.bloom_event_belongs_to_teacher(uuid, uuid) e public.bloom_student_in_event(uuid, uuid)
-- (supabase/migrations/20260817000000_unified_lesson_plans.sql) — as mesmas usadas por attendance_records.
--
-- O QUE FAZ
--   Cria public.lesson_progress_records: UMA avaliação por aluno e por aula (calendar_events.id),
--   inclusive em aulas de dupla/turma (cada aluno tem a sua). Seis critérios de 1 a 5 estrelas, todos
--   OPCIONAIS (NULL = não avaliado; nunca zero), com pelo menos um preenchido; conteúdo trabalhado e
--   observações opcionais. A data da avaliação é a data da aula, copiada de calendar_events.
--   Editar atualiza a mesma linha (sem duplicar); aula e aluno de um registro não mudam.
--
-- SEGURANÇA
--   RLS por professor (teacher_id = auth.uid()). Criar exige que a aula seja do professor e que o
--   aluno participe dela (aluno da aula individual ou membro ativo da turma). anon: nenhum acesso.
--
-- NÃO ALTERA tabelas, dados, políticas ou funções existentes.
-- ============================================================================
begin;

do $$
begin
  if to_regclass('public.calendar_events') is null or to_regclass('public.students') is null
     or to_regclass('public.class_members') is null then
    raise exception 'PRECHECK: calendar_events, students e class_members precisam existir.';
  end if;
  if to_regprocedure('public.bloom_event_belongs_to_teacher(uuid, uuid)') is null
     or to_regprocedure('public.bloom_student_in_event(uuid, uuid)') is null then
    raise exception 'PRECHECK: funções bloom_event_belongs_to_teacher / bloom_student_in_event ausentes.';
  end if;
  if to_regclass('public.lesson_progress_records') is not null then
    raise exception 'PRECHECK: public.lesson_progress_records já existe — revise antes de reaplicar.';
  end if;
end $$;

create table public.lesson_progress_records (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  -- Aula avaliada (ocorrência do calendário) e aluno avaliado.
  event_id uuid not null references public.calendar_events(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  -- Data da aula (definida pelo banco a partir de calendar_events.date).
  lesson_date date not null,
  -- Critérios: 1 a 5 estrelas; NULL = não avaliado.
  pronunciation smallint,
  listening smallint,
  content_mastery smallint,
  english_communication smallint,
  task_completion smallint,
  effort smallint,
  content_covered text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lesson_progress_records_scale_check check (
    (pronunciation is null or pronunciation between 1 and 5)
    and (listening is null or listening between 1 and 5)
    and (content_mastery is null or content_mastery between 1 and 5)
    and (english_communication is null or english_communication between 1 and 5)
    and (task_completion is null or task_completion between 1 and 5)
    and (effort is null or effort between 1 and 5)
  ),
  -- Pelo menos um critério avaliado (um registro válido).
  constraint lesson_progress_records_rated_check check (
    num_nonnulls(pronunciation, listening, content_mastery, english_communication, task_completion, effort) >= 1
  ),
  constraint lesson_progress_records_content_len check (content_covered is null or char_length(content_covered) <= 4000),
  constraint lesson_progress_records_notes_len check (notes is null or char_length(notes) <= 4000),
  -- Uma avaliação por aluno e por aula.
  constraint lesson_progress_records_event_student_key unique (event_id, student_id)
);

comment on table public.lesson_progress_records is
  'Relatório de Progresso: uma avaliação (1–5 estrelas, critérios opcionais) por aluno e por aula. RLS por professor.';

create index lesson_progress_records_student_idx on public.lesson_progress_records (teacher_id, student_id, lesson_date desc);

-- Data da aula vinda do calendário; aula cancelada não recebe avaliação; vínculos imutáveis; updated_at.
create or replace function public.lesson_progress_records_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_date date;
  v_status text;
begin
  if tg_op = 'UPDATE' then
    if new.teacher_id is distinct from old.teacher_id or new.event_id is distinct from old.event_id
       or new.student_id is distinct from old.student_id then
      raise exception 'PROGRESS_RECORD_IMMUTABLE: aula e aluno de um registro não podem ser alterados.' using errcode = '42501';
    end if;
    new.lesson_date := old.lesson_date;
    new.created_at := old.created_at;
    new.updated_at := now();
    return new;
  end if;
  select e.date, e.status into v_date, v_status from public.calendar_events e where e.id = new.event_id;
  if v_date is null then
    raise exception 'PROGRESS_EVENT_INVALID: a aula não existe ou não tem data.' using errcode = '22023';
  end if;
  if v_status = 'Cancelled' then
    raise exception 'PROGRESS_EVENT_CANCELLED: aula cancelada não recebe avaliação.' using errcode = '22023';
  end if;
  new.lesson_date := v_date;
  new.created_at := now();
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.lesson_progress_records_guard() from public, anon, authenticated;

create trigger lesson_progress_records_guard before insert or update on public.lesson_progress_records
  for each row execute function public.lesson_progress_records_guard();

alter table public.lesson_progress_records enable row level security;

revoke all on public.lesson_progress_records from public, anon, authenticated;
grant select, insert, update, delete on public.lesson_progress_records to authenticated;
grant all on public.lesson_progress_records to service_role;

create policy lesson_progress_records_select on public.lesson_progress_records
  for select to authenticated using (teacher_id = (select auth.uid()));
create policy lesson_progress_records_insert on public.lesson_progress_records
  for insert to authenticated
  with check (
    teacher_id = (select auth.uid())
    and public.bloom_event_belongs_to_teacher(event_id, (select auth.uid()))
    and public.bloom_student_in_event(event_id, student_id)
  );
-- Editar: só os próprios registros (aula/aluno imutáveis pelo trigger), mesmo se o aluno já saiu da turma.
create policy lesson_progress_records_update on public.lesson_progress_records
  for update to authenticated
  using (teacher_id = (select auth.uid()))
  with check (teacher_id = (select auth.uid()));
create policy lesson_progress_records_delete on public.lesson_progress_records
  for delete to authenticated using (teacher_id = (select auth.uid()));

commit;

-- ----------------------------------------------------------------------------
-- Rollback (somente se necessário; descomente). Remove apenas o que foi criado aqui.
-- ----------------------------------------------------------------------------
-- begin;
-- drop table if exists public.lesson_progress_records;
-- drop function if exists public.lesson_progress_records_guard();
-- commit;
