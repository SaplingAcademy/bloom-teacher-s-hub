-- ============================================================================
-- Relatório de Progresso — Etapa 2: relatórios consolidados salvos — MANUAL       20261211120000
-- ----------------------------------------------------------------------------
-- Executar no SQL Editor do Supabase, inteiro e de uma vez, ANTES do deploy da interface.
-- Pré-requisitos: 20261201120000_lesson_progress_records_manual.sql (Etapa 1),
--                 20261207120000_subscription_write_gate_manual.sql (bloom_write_gate_protect) e
--                 20261208120000_bloom_student_portal_manual.sql (bloom_student_isolate).
-- Idempotente: pode ser executado de novo sem efeito colateral.
--
-- O QUE FAZ
--   Cria public.progress_reports: um relatório consolidado por aluno e período, gerado a partir das
--   avaliações por aula (public.lesson_progress_records), com o texto final revisado pelo professor.
--   - O banco exige pelo menos 5 aulas avaliadas no período (mesma regra do primeiro relatório,
--     FIRST_REPORT_THRESHOLD = 5) e grava ele mesmo a contagem e o resumo (média e quantidade por
--     critério, aulas e registros usados): o cliente não consegue inventar notas.
--   - Depois de salvo, aluno, período, contagem e resumo não mudam; só título e texto são editáveis.
--   - As avaliações originais (lesson_progress_records) NUNCA são alteradas.
--
-- SEGURANÇA
--   RLS por professor (teacher_id = auth.uid()); criar exige que o aluno seja do professor.
--   anon: nenhum acesso. Classificada no bloqueio por assinatura (protegida) e isolada do Bloom
--   Student (política RESTRICTIVE + bloqueio de gravação). Função do gatilho sem EXECUTE para PUBLIC.
--
-- NÃO ALTERA tabelas, dados, políticas ou funções existentes.
-- ROLLBACK: 20261211120000_progress_reports_rollback.sql   VERIFICAÇÃO: _verify.sql
-- ============================================================================
begin;

do $$
begin
  if to_regclass('public.lesson_progress_records') is null or to_regclass('public.students') is null then
    raise exception 'PRECHECK: aplique antes 20261201120000_lesson_progress_records_manual.sql (lesson_progress_records).';
  end if;
  if to_regprocedure('public.bloom_write_gate_protect(regclass)') is null then
    raise exception 'PRECHECK: aplique antes 20261207120000_subscription_write_gate_manual.sql (bloom_write_gate_protect).';
  end if;
  if to_regprocedure('public.bloom_student_isolate(regclass)') is null then
    raise exception 'PRECHECK: aplique antes 20261208120000_bloom_student_portal_manual.sql (bloom_student_isolate).';
  end if;
end $$;

create table if not exists public.progress_reports (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  -- Período avaliado (datas das aulas, inclusive).
  period_start date not null,
  period_end date not null,
  -- Texto final revisado pelo professor.
  title text not null,
  body text not null,
  -- Definidos pelo banco a partir de lesson_progress_records (nunca pelo cliente).
  evaluated_lessons integer not null,
  summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint progress_reports_period_check check (period_start <= period_end),
  constraint progress_reports_title_len check (char_length(btrim(title)) between 1 and 200),
  constraint progress_reports_body_len check (char_length(btrim(body)) between 1 and 20000),
  constraint progress_reports_threshold_check check (evaluated_lessons >= 5),
  constraint progress_reports_summary_object check (jsonb_typeof(summary) = 'object' and octet_length(summary::text) <= 200000)
);

comment on table public.progress_reports is
  'Relatório de Progresso consolidado (Etapa 2): texto revisado pelo professor sobre >= 5 aulas avaliadas no período. Resumo e contagem calculados pelo banco. RLS por professor.';

create index if not exists progress_reports_student_idx
  on public.progress_reports (teacher_id, student_id, created_at desc);

-- Resumo e contagem vindos das avaliações do próprio professor; regra das 5 aulas; vínculos imutáveis.
create or replace function public.progress_reports_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
  v_summary jsonb;
begin
  if tg_op = 'UPDATE' then
    if new.teacher_id is distinct from old.teacher_id or new.student_id is distinct from old.student_id
       or new.period_start is distinct from old.period_start or new.period_end is distinct from old.period_end
       or new.evaluated_lessons is distinct from old.evaluated_lessons or new.summary is distinct from old.summary then
      raise exception 'PROGRESS_REPORT_IMMUTABLE: aluno, período e resumo de um relatório salvo não podem ser alterados.'
        using errcode = '42501';
    end if;
    new.created_at := old.created_at;
    new.updated_at := now();
    return new;
  end if;

  if new.period_start is null or new.period_end is null or new.period_start > new.period_end then
    raise exception 'PROGRESS_REPORT_PERIOD: informe um período válido (início até fim).' using errcode = '22023';
  end if;
  if not exists (select 1 from public.students s where s.id = new.student_id and s.teacher_id = new.teacher_id) then
    raise exception 'PROGRESS_REPORT_STUDENT: o aluno não pertence a este professor.' using errcode = '42501';
  end if;

  select count(distinct r.event_id)::integer,
         jsonb_build_object(
           'criteria', jsonb_build_object(
             'pronunciation', jsonb_build_object('count', count(r.pronunciation), 'average', round(avg(r.pronunciation), 2)),
             'listening', jsonb_build_object('count', count(r.listening), 'average', round(avg(r.listening), 2)),
             'content_mastery', jsonb_build_object('count', count(r.content_mastery), 'average', round(avg(r.content_mastery), 2)),
             'english_communication', jsonb_build_object('count', count(r.english_communication), 'average', round(avg(r.english_communication), 2)),
             'task_completion', jsonb_build_object('count', count(r.task_completion), 'average', round(avg(r.task_completion), 2)),
             'effort', jsonb_build_object('count', count(r.effort), 'average', round(avg(r.effort), 2))),
           'first_lesson', min(r.lesson_date),
           'last_lesson', max(r.lesson_date),
           'record_ids', coalesce(jsonb_agg(r.id order by r.lesson_date, r.id), '[]'::jsonb))
    into v_count, v_summary
    from public.lesson_progress_records r
   where r.teacher_id = new.teacher_id
     and r.student_id = new.student_id
     and r.lesson_date between new.period_start and new.period_end;

  if v_count < 5 then
    raise exception 'PROGRESS_REPORT_THRESHOLD: são necessárias pelo menos 5 aulas avaliadas no período (há %).', v_count
      using errcode = '22023';
  end if;

  new.evaluated_lessons := v_count;
  new.summary := v_summary;
  new.created_at := now();
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.progress_reports_guard() from public, anon, authenticated;

drop trigger if exists progress_reports_guard on public.progress_reports;
create trigger progress_reports_guard before insert or update on public.progress_reports
  for each row execute function public.progress_reports_guard();

alter table public.progress_reports enable row level security;

revoke all on public.progress_reports from public, anon, authenticated;
grant select, insert, update, delete on public.progress_reports to authenticated;
grant all on public.progress_reports to service_role;

drop policy if exists progress_reports_select on public.progress_reports;
create policy progress_reports_select on public.progress_reports
  for select to authenticated using (teacher_id = (select auth.uid()));
drop policy if exists progress_reports_insert on public.progress_reports;
create policy progress_reports_insert on public.progress_reports
  for insert to authenticated
  with check (
    teacher_id = (select auth.uid())
    and exists (select 1 from public.students s where s.id = student_id and s.teacher_id = (select auth.uid()))
  );
drop policy if exists progress_reports_update on public.progress_reports;
create policy progress_reports_update on public.progress_reports
  for update to authenticated
  using (teacher_id = (select auth.uid()))
  with check (teacher_id = (select auth.uid()));
drop policy if exists progress_reports_delete on public.progress_reports;
create policy progress_reports_delete on public.progress_reports
  for delete to authenticated using (teacher_id = (select auth.uid()));

-- Bloqueio por assinatura (tabela do professor: protegida) e isolamento do Bloom Student.
select public.bloom_write_gate_protect('public.progress_reports');
select public.bloom_student_isolate('public.progress_reports');

commit;
