-- =========================================================================================
-- Onboarding compatível com o bloqueio de gravações por assinatura
-- Aplicação MANUAL no SQL Editor do Supabase. Não usar ferramentas de migração gerenciadas.
-- Nome sugerido para salvar a consulta: "Bloom — Onboarding com bloqueio de gravações (aplicação)"
--
-- PRÉ-REQUISITOS
--   20261207120000_subscription_write_gate_manual.sql (app_write_allowed, bloom_write_gate_guard)
--   e as tabelas existentes packages, business_goals, teacher_time_off e profiles.
--
-- PROBLEMA
--   Com require_subscription_for_new_accounts = true e enforce_write_block = true, a conta nova
--   (billing_access_gate = subscription_required) não consegue concluir o onboarding: profiles,
--   onboarding e settings são isentas, mas packages, business_goals e teacher_time_off são
--   protegidas; a meta mensal falha e o cadastro para antes de chegar à assinatura.
--
-- O QUE FAZ (a menor exceção possível)
--   1. bloom_onboarding_initial_setup(p_packages jsonb, p_monthly_goal numeric, p_time_off jsonb):
--      RPC SECURITY DEFINER, só para authenticated, que grava exatamente os dados iniciais do
--      onboarding do PRÓPRIO professor (pacotes, meta mensal de faturamento, folgas):
--        - só enquanto profiles.onboarding_completed não for true (o app chama antes de concluir);
--        - teacher_id é sempre auth.uid() (o valor enviado é ignorado);
--        - limites: até 20 pacotes e 60 períodos de folga por chamada; meta > 0;
--        - quando a conta JÁ pode gravar (gate ok/trial ou interruptor desligado), comporta-se como
--          as gravações diretas de antes (pacotes inseridos, meta atualizada, folgas sem repetir
--          datas únicas);
--        - quando a conta NÃO pode gravar (subscription_required com o interruptor ligado), vale
--          somente como configuração inicial: cada tabela só recebe linhas se o professor ainda não
--          tiver nenhuma nela (numa chamada repetida essa seção é ignorada, sem gravar nada).
--   2. bloom_write_gate_guard passa a aceitar uma permissão de onboarding limitada a:
--        - INSERT (nunca UPDATE/DELETE),
--        - nas tabelas packages, business_goals e teacher_time_off,
--        - com uma permissão da transação atual em bloom_onboarding_setup_passes (txid_current()
--          + auth.uid()), tabela interna que só o RPC grava e que nenhum cliente lê ou grava,
--        - e com todas as linhas inseridas pertencendo a auth.uid().
--      Gatilhos em cascata em outras tabelas protegidas continuam bloqueados.
--
-- O QUE NÃO MUDA
--   app_write_allowed, isenções existentes (só a tabela interna nova é isenta), interruptores,
--   RLS, grants, Storage, cobrança, planos, gate,
--   limite de alunos, contas antigas, super_admin e Pro manual. Nenhum dado existente é alterado.
--   Uma conta sem assinatura continua sem poder criar alunos, aulas, cobranças, contratos etc.
--
-- ROLLBACK: docs/migrations/20261213120000_onboarding_write_gate_rollback.sql
-- Reexecutar o arquivo é seguro (idempotente). Tudo roda em uma transação.
-- =========================================================================================

begin;

-- 0. Pré-verificações -------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.app_write_allowed()') is null
     or to_regprocedure('public.bloom_write_gate_guard()') is null then
    raise exception 'PRECHECK: aplique antes 20261207120000_subscription_write_gate_manual.sql';
  end if;
  if to_regclass('public.packages') is null or to_regclass('public.business_goals') is null
     or to_regclass('public.teacher_time_off') is null then
    raise exception 'PRECHECK: tabelas packages, business_goals e teacher_time_off são necessárias';
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'profiles' and column_name = 'onboarding_completed') then
    raise exception 'PRECHECK: profiles.onboarding_completed é necessária';
  end if;
end $$;

-- 1. Permissão de onboarding: um registro por transação, gravado só pelo RPC ----------------
-- Tabela interna sem nenhum privilégio para anon/authenticated (nem leitura): um cliente não
-- consegue criar a permissão, nem com SQL direto. Cada linha vale só para a transação que a
-- gravou (txid_current()) e é apagada pelo próprio RPC antes de terminar.
create table if not exists public.bloom_onboarding_setup_passes (
  txid bigint primary key,
  teacher_id uuid not null,
  created_at timestamptz not null default now()
);
alter table public.bloom_onboarding_setup_passes enable row level security;
revoke all on public.bloom_onboarding_setup_passes from public, anon, authenticated;

insert into public.bloom_write_gate_exemptions (table_name, reason) values
  ('bloom_onboarding_setup_passes', 'interno: permissão de uma única transação do onboarding, gravada só por bloom_onboarding_initial_setup')
on conflict (table_name) do nothing;

do $$
begin
  if to_regprocedure('public.bloom_student_isolate(regclass)') is not null then
    perform public.bloom_student_isolate('public.bloom_onboarding_setup_passes');
  end if;
end $$;

create or replace function public.bloom_write_gate_onboarding_pass(p_table text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_table = any (array['packages', 'business_goals', 'teacher_time_off']::text[])
     and auth.uid() is not null
     and exists (select 1 from public.bloom_onboarding_setup_passes p
                  where p.txid = txid_current() and p.teacher_id = auth.uid())
$$;

revoke all on function public.bloom_write_gate_onboarding_pass(text) from public, anon, authenticated;

-- 2. Gatilho do bloqueio: mesma regra + a permissão acima, só para INSERT de linhas próprias -----
create or replace function public.bloom_write_gate_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_changed boolean;
begin
  if tg_op = 'DELETE' then
    select exists (select 1 from bloom_old) into v_changed;
  else
    select exists (select 1 from bloom_new) into v_changed;
  end if;
  if v_changed and not public.app_write_allowed() then
    -- Onboarding inicial (bloom_onboarding_initial_setup): só INSERT, só tabelas da lista,
    -- só linhas do próprio professor.
    -- (IFs aninhados: bloom_new só existe nos gatilhos de INSERT/UPDATE.)
    if tg_op = 'INSERT' then
      if public.bloom_write_gate_onboarding_pass(tg_table_name) then
        if not exists (select 1 from bloom_new n
                        where (to_jsonb(n) ->> 'teacher_id') is distinct from auth.uid()::text) then
          return null;
        end if;
      end if;
    end if;
    raise exception using
      errcode = '42501',
      message = 'ACCESS_SUBSCRIPTION_REQUIRED',
      detail  = format('%s em %I bloqueado: assinatura necessária', tg_op, tg_table_name),
      hint    = 'subscription_required';
  end if;
  return null;
end;
$$;

revoke all on function public.bloom_write_gate_guard() from public, anon, authenticated;

-- 3. RPC da configuração inicial do onboarding -------------------------------------------
create or replace function public.bloom_onboarding_initial_setup(
  p_packages jsonb default '[]'::jsonb,
  p_monthly_goal numeric default null,
  p_time_off jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_completed boolean;
  v_initial_only boolean;
  v_packages integer := 0;
  v_time_off integer := 0;
  v_goal boolean := false;
  v_goal_value numeric;
  v_pkg jsonb;
  v_cols text;
  v_vals text;
begin
  if v_uid is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  select p.onboarding_completed into v_completed from public.profiles p where p.id = v_uid;
  if not found then
    raise exception 'PROFILE_NOT_FOUND' using errcode = 'P0001';
  end if;
  if coalesce(v_completed, false) then
    raise exception 'ONBOARDING_ALREADY_COMPLETED' using errcode = 'P0001';
  end if;

  p_packages := coalesce(p_packages, '[]'::jsonb);
  p_time_off := coalesce(p_time_off, '[]'::jsonb);
  if jsonb_typeof(p_packages) <> 'array' or jsonb_typeof(p_time_off) <> 'array' then
    raise exception 'INVALID_ONBOARDING_PAYLOAD' using errcode = '22023';
  end if;
  if jsonb_array_length(p_packages) > 20 or jsonb_array_length(p_time_off) > 60 then
    raise exception 'ONBOARDING_PAYLOAD_TOO_LARGE' using errcode = '22023';
  end if;
  if p_monthly_goal is not null and p_monthly_goal <= 0 then
    raise exception 'INVALID_MONTHLY_GOAL' using errcode = '22023';
  end if;

  -- Conta sem permissão de gravação: vale apenas a configuração inicial. Seções cuja tabela já
  -- tem linhas do professor são ignoradas sem gravar nada (repetir a chamada não grava de novo,
  -- e uma nova tentativa após falha no perfil não trava o cadastro).
  v_initial_only := not public.app_write_allowed();
  if v_initial_only then
    if exists (select 1 from public.packages x where x.teacher_id = v_uid) then
      p_packages := '[]'::jsonb;
    end if;
    if exists (select 1 from public.business_goals x where x.teacher_id = v_uid) then
      p_monthly_goal := null;
    end if;
    if exists (select 1 from public.teacher_time_off x where x.teacher_id = v_uid) then
      p_time_off := '[]'::jsonb;
    end if;
  end if;

  insert into public.bloom_onboarding_setup_passes (txid, teacher_id) values (txid_current(), v_uid)
  on conflict (txid) do update set teacher_id = excluded.teacher_id;

  -- Pacotes: só as colunas que o onboarding gravava diretamente (lista fixa) e só as chaves
  -- enviadas, como o insert anterior via API (colunas ausentes mantêm o padrão da tabela).
  -- teacher_id é sempre auth.uid() e method é 'Pix'.
  for v_pkg in select e from jsonb_array_elements(p_packages) e loop
    if jsonb_typeof(v_pkg) <> 'object' or coalesce(btrim(v_pkg ->> 'name'), '') = '' then
      raise exception 'INVALID_ONBOARDING_PACKAGE' using errcode = '22023';
    end if;
    select coalesce(string_agg(', ' || quote_ident(c), '' order by o), ''),
           coalesce(string_agg(', r.' || quote_ident(c), '' order by o), '')
      into v_cols, v_vals
      from unnest(array['name', 'price', 'lessons', 'lesson_duration_minutes', 'frequency',
                        'default_installment_count', 'billing_model', 'billing_duration_type',
                        'contract_duration_months']::text[]) with ordinality as w(c, o)
     where v_pkg ? c;
    execute format('insert into public.packages (teacher_id, method%s) select $1, %L%s from jsonb_populate_record(null::public.packages, $2) r',
                   v_cols, 'Pix', v_vals)
      using v_uid, v_pkg;
    v_packages := v_packages + 1;
  end loop;

  -- Meta mensal de faturamento (mesma linha que saveMonthlyGoal grava)
  if p_monthly_goal is not null then
    v_goal_value := greatest(1, round(p_monthly_goal, 2));
    update public.business_goals
       set target_value = v_goal_value, title = 'Meta de Faturamento Mensal', updated_at = now()
     where teacher_id = v_uid and metric_name = 'monthly_revenue';
    if not found then
      insert into public.business_goals (teacher_id, title, target_value, metric_name, updated_at)
      values (v_uid, 'Meta de Faturamento Mensal', v_goal_value, 'monthly_revenue', now());
    end if;
    v_goal := true;
  end if;

  -- Folgas/férias (datas únicas já registradas não se repetem, como no app)
  if jsonb_array_length(p_time_off) > 0 then
    insert into public.teacher_time_off (teacher_id, start_date, end_date, type, title)
    select v_uid, (e ->> 'start_date')::date, (e ->> 'end_date')::date,
           coalesce(nullif(e ->> 'type', ''), 'Férias'), nullif(btrim(e ->> 'title'), '')
      from jsonb_array_elements(p_time_off) e
     where not ((e ->> 'start_date') = (e ->> 'end_date') and exists (
             select 1 from public.teacher_time_off t
              where t.teacher_id = v_uid and t.start_date = (e ->> 'start_date')::date
                and t.end_date = t.start_date));
    get diagnostics v_time_off = row_count;
  end if;

  delete from public.bloom_onboarding_setup_passes where txid = txid_current();

  return jsonb_build_object('packages', v_packages, 'monthly_goal', v_goal, 'time_off', v_time_off,
                            'initial_only', v_initial_only);
end;
$$;

revoke all on function public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb) from public, anon;
grant execute on function public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb) to authenticated;

comment on function public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb) is
  'Grava os dados iniciais do onboarding (pacotes, meta mensal, folgas) do próprio professor antes de concluí-lo. Sem assinatura válida, só a primeira configuração (tabelas vazias) passa pelo bloqueio de gravações.';

commit;
