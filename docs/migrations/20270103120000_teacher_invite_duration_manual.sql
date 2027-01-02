-- =========================================================================================
-- Convites de acesso gratuito: alterar a duração (quantidade exata de dias)
-- Aplicação MANUAL no SQL Editor do Supabase. Não usar ferramentas de migração gerenciadas.
-- Nome sugerido para salvar a consulta: "Bloom — Convites: alterar duração (aplicação)"
--
-- PRÉ-REQUISITO: 20270101120000_teacher_access_invites_manual.sql.
--
-- PROBLEMA
--   A duração escolhida ao gerar o convite é gravada corretamente, mas não havia como ALTERAR a
--   duração de um convite já criado: gerar outro convite para o mesmo e-mail é recusado
--   (INVITE_ALREADY_OPEN) e "Prorrogar" só SOMA dias. Trocar 30 por 15 deixava os 30 dias.
--
-- O QUE FAZ
--   1. admin_set_teacher_invite_duration(convite, dias): somente super_admin (conferido no banco),
--      1 a 365 dias, DEFINE a duração (não soma):
--        - convite ainda não ativado (pendente ou com link vencido): duration_days = dias; a
--          ativação continua contando exatamente esses dias a partir do momento da ativação;
--        - convite já ativado: duration_days = dias e access_ends_at = activated_at + dias
--          (sempre contado da ativação). Se esse fim já tiver passado, é recusado
--          (INVITE_DURATION_ALREADY_ENDED): para encerrar o acesso use "Revogar";
--        - revogado → INVITE_REVOKED; conta excluída → INVITE_ACCOUNT_DELETED.
--      Toda alteração fica na auditoria (ação 'set_duration', com os valores anteriores).
--   2. A auditoria passa a aceitar a ação 'set_duration' (as demais continuam iguais).
--   3. A função entra na lista revisada do bloqueio de leitura (administração) e não é
--      executável pelo papel do aluno.
--
-- O QUE NÃO MUDA
--   Criação, ativação, prorrogação, revogação, regras de acesso (teacher_has_pro_access), teste
--   grátis, checkout, AbacatePay, assinaturas, RLS. Nenhum convite existente é alterado.
--
-- ROLLBACK: docs/migrations/20270103120000_teacher_invite_duration_rollback.sql
-- Reexecutar este arquivo é seguro (idempotente). Tudo roda em uma transação.
-- =========================================================================================

begin;
set local client_min_messages = warning;

-- 0. Pré-verificações -----------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.admin_extend_teacher_invite(uuid, integer)') is null
     or to_regclass('public.teacher_access_invite_actions') is null then
    raise exception 'PRECHECK: aplique antes 20270101120000_teacher_access_invites_manual.sql';
  end if;
end $$;

-- 1. Auditoria aceita 'set_duration' ---------------------------------------------------------
do $$
declare
  c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.teacher_access_invite_actions'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) like '%action%' loop
    execute format('alter table public.teacher_access_invite_actions drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.teacher_access_invite_actions
  add constraint teacher_access_invite_actions_action_check
  check (action in ('create', 'regenerate_link', 'extend', 'revoke', 'activate', 'activation_refused', 'set_duration'));

-- 2. Alterar a duração -----------------------------------------------------------------------
create or replace function public.admin_set_teacher_invite_duration(p_invite_id uuid, p_days integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_admin uuid := public.teacher_invite_require_admin();
  v_row public.teacher_access_invites%rowtype;
  v_ends timestamptz;
begin
  if p_days is null or p_days not between 1 and 365 then
    raise exception 'INVITE_INVALID_DURATION' using errcode = '22023';
  end if;
  select * into v_row from public.teacher_access_invites where id = p_invite_id for update;
  if not found then
    raise exception 'INVITE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_row.revoked_at is not null then
    raise exception 'INVITE_REVOKED' using errcode = 'P0001';
  end if;

  if v_row.activated_at is null then
    -- ainda não ativado: a ativação contará exatamente estes dias a partir dela
    update public.teacher_access_invites set duration_days = p_days, updated_at = now() where id = p_invite_id;
    insert into public.teacher_access_invite_actions (invite_id, action, actor_id, details)
    values (p_invite_id, 'set_duration', v_admin,
            jsonb_build_object('previous_duration_days', v_row.duration_days, 'duration_days', p_days));
    return jsonb_build_object('invite_id', p_invite_id, 'duration_days', p_days, 'access_ends_at', null);
  end if;

  if v_row.teacher_id is null then
    raise exception 'INVITE_ACCOUNT_DELETED' using errcode = 'P0001';
  end if;
  -- já ativado: o período é sempre contado da ativação
  v_ends := v_row.activated_at + make_interval(days => p_days);
  if v_ends <= now() then
    raise exception 'INVITE_DURATION_ALREADY_ENDED' using errcode = '22023';
  end if;
  update public.teacher_access_invites
     set duration_days = p_days, access_ends_at = v_ends, updated_at = now()
   where id = p_invite_id;
  insert into public.teacher_access_invite_actions (invite_id, action, actor_id, details)
  values (p_invite_id, 'set_duration', v_admin,
          jsonb_build_object('previous_duration_days', v_row.duration_days, 'duration_days', p_days,
                             'previous_ends_at', v_row.access_ends_at, 'access_ends_at', v_ends));
  return jsonb_build_object('invite_id', p_invite_id, 'duration_days', p_days, 'access_ends_at', v_ends);
end;
$$;
revoke all on function public.admin_set_teacher_invite_duration(uuid, integer) from public, anon;
grant execute on function public.admin_set_teacher_invite_duration(uuid, integer) to authenticated;
comment on function public.admin_set_teacher_invite_duration(uuid, integer) is
  'super_admin: define a duração exata de um convite (não ativado: dias após a ativação; ativado: fim = ativação + dias).';

-- 3. Bloqueio de leitura: função de administração → lista revisada -------------------------
do $$
declare
  names text[];
begin
  if to_regprocedure('bloom_gated.reviewed_open_names()') is null then
    return;
  end if;
  select array_agg(distinct x order by x) into names
    from unnest(bloom_gated.reviewed_open_names() || array['admin_set_teacher_invite_duration']::text[]) x;
  execute format($f$
    create or replace function bloom_gated.reviewed_open_names()
    returns text[]
    language sql
    immutable
    set search_path = ''
    as $b$ select %L::text[] $b$ $f$, names);
  revoke all on function bloom_gated.reviewed_open_names() from public, anon, authenticated;
  grant execute on function bloom_gated.reviewed_open_names() to service_role;
end $$;

-- Nenhuma SECURITY DEFINER nova executável pelo papel do aluno.
select public.bloom_student_lock_functions();

commit;
