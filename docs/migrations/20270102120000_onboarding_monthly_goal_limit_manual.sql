-- =========================================================================================
-- Onboarding: limite e precisão da meta de faturamento mensal
-- Aplicação MANUAL no SQL Editor do Supabase. Não usar ferramentas de migração gerenciadas.
-- Nome sugerido para salvar a consulta: "Bloom — Meta mensal do onboarding: limite e precisão (aplicação)"
--
-- PRÉ-REQUISITOS
--   20261213120000_onboarding_write_gate_manual.sql e
--   20261230120000_package_methods_optional_lessons_manual.sql (versão atual da função).
--
-- PROBLEMA
--   bloom_onboarding_initial_setup só recusava meta <= 0: aceitava valores acima do que o campo
--   permite, arredondava em silêncio mais de 2 casas decimais e trocava por 1 qualquer meta
--   entre 0 e 1 (greatest(1, …)).
--
-- O QUE FAZ
--   Recria bloom_onboarding_initial_setup IGUAL à versão de 20261230120000 (mesma assinatura,
--   mesmas regras, grants e comentário), com uma única mudança: a meta mensal informada precisa
--   estar entre 1,00 e 9.999.999,99 e ter no máximo 2 casas decimais; senão, erro 22023
--   INVALID_MONTHLY_GOAL e nada é gravado (a transação inteira é desfeita). Valores válidos são
--   gravados exatamente como enviados (sem greatest(1, …) nem arredondamento). Meta ausente (NULL)
--   continua significando "pergunta pulada".
--
-- O QUE NÃO MUDA
--   Pacotes, folgas, bloqueio de gravações, teacher_id = auth.uid(), RLS, a meta editada na Growth,
--   tabelas e dados existentes (nenhuma linha é alterada).
--
-- ROLLBACK: docs/migrations/20270102120000_onboarding_monthly_goal_limit_rollback.sql
-- Reexecutar o arquivo é seguro (idempotente). Tudo roda em uma transação.
-- =========================================================================================

begin;

-- 0. Pré-verificações -------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)') is null then
    raise exception 'PRECHECK: aplique antes 20261213120000_onboarding_write_gate_manual.sql';
  end if;
  if position('bloom_onboarding_setup_passes' in pg_get_functiondef('public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)'::regprocedure)) = 0
     or position('v_method' in pg_get_functiondef('public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)'::regprocedure)) = 0 then
    raise exception 'PRECHECK: aplique antes 20261230120000_package_methods_optional_lessons_manual.sql';
  end if;
end $$;

-- 1. RPC do onboarding: meta mensal validada ----------------------------------------------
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
  v_method text;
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
  -- 20270102120000: meta entre 1,00 e 9.999.999,99 (numeric(9,2)) com até 2 casas decimais, as mesmas
  -- regras do campo do onboarding (src/lib/money-input.ts). Fora disso é recusada, nunca arredondada.
  if p_monthly_goal is not null
     and (p_monthly_goal < 1 or p_monthly_goal > 9999999.99 or p_monthly_goal <> round(p_monthly_goal, 2)) then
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

  -- Pacotes: só as colunas que o onboarding grava (lista fixa) e só as chaves enviadas, como o
  -- insert anterior via API (colunas ausentes mantêm o padrão da tabela). teacher_id é sempre
  -- auth.uid(). method: as formas de pagamento escolhidas no pacote (texto, várias separadas por
  -- " | ", até 300 caracteres); sem valor, 'Pix' como antes. lessons: null quando o professor não
  -- informou (nunca 0); um número informado precisa ser positivo.
  for v_pkg in select e from jsonb_array_elements(p_packages) e loop
    if jsonb_typeof(v_pkg) <> 'object' or coalesce(btrim(v_pkg ->> 'name'), '') = '' then
      raise exception 'INVALID_ONBOARDING_PACKAGE' using errcode = '22023';
    end if;
    if v_pkg ? 'lessons' and jsonb_typeof(v_pkg -> 'lessons') <> 'null'
       and (jsonb_typeof(v_pkg -> 'lessons') <> 'number' or (v_pkg ->> 'lessons')::numeric < 1) then
      raise exception 'INVALID_ONBOARDING_PACKAGE' using errcode = '22023';
    end if;
    if v_pkg ? 'method' and jsonb_typeof(v_pkg -> 'method') not in ('string', 'null') then
      raise exception 'INVALID_ONBOARDING_PACKAGE' using errcode = '22023';
    end if;
    v_method := left(coalesce(nullif(btrim(v_pkg ->> 'method'), ''), 'Pix'), 300);
    select coalesce(string_agg(', ' || quote_ident(c), '' order by o), ''),
           coalesce(string_agg(', r.' || quote_ident(c), '' order by o), '')
      into v_cols, v_vals
      from unnest(array['name', 'price', 'lessons', 'lesson_duration_minutes', 'frequency',
                        'default_installment_count', 'billing_model', 'billing_duration_type',
                        'contract_duration_months']::text[]) with ordinality as w(c, o)
     where v_pkg ? c;
    execute format('insert into public.packages (teacher_id, method%s) select $1, $3%s from jsonb_populate_record(null::public.packages, $2) r',
                   v_cols, v_vals)
      using v_uid, v_pkg, v_method;
    v_packages := v_packages + 1;
  end loop;

  -- Meta mensal de faturamento (mesma linha que saveMonthlyGoal grava)
  if p_monthly_goal is not null then
    v_goal_value := p_monthly_goal; -- já validada acima: gravada exatamente como enviada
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
  'Grava os dados iniciais do onboarding (pacotes com suas formas de pagamento, meta mensal, folgas) do próprio professor antes de concluí-lo. Sem assinatura válida, só a primeira configuração (tabelas vazias) passa pelo bloqueio de gravações.';

commit;
