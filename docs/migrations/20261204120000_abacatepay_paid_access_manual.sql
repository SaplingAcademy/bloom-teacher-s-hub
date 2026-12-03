-- =========================================================================================
-- Cobrança recorrente AbacatePay — Etapa 3: acesso pago após pagamento confirmado
-- Aplicação MANUAL no SQL Editor do Supabase. Não usar ferramentas de migração gerenciadas.
-- Nome sugerido para salvar a consulta: "Bloom — AbacatePay acesso pago (etapa 3)"
--
-- PRÉ-REQUISITOS
--   20261117120000_plan_upgrade_celebration_manual.sql (apply_plan_purchase)
--   20261203120000_abacatepay_billing_manual.sql, versão final (billing_process_event)
--
-- O QUE FAZ
--   Quando uma assinatura AbacatePay fica ACTIVE (só o webhook verificado, via
--   billing_apply_event/billing_process_event, muda esse estado), o professor recebe o Pro pago:
--     * conta free → plan 'pro' por apply_plan_purchase (origem 'purchase': comemoração de upgrade)
--       e access_source 'paid';
--     * conta que já é Pro (manual ou paga) → nada muda. O Pro manual nunca é convertido.
--   A URL de sucesso do checkout nunca concede acesso.
--
-- O QUE NÃO FAZ (etapa seguinte, antes de qualquer produção)
--   Não rebaixa ninguém: suspensão e cancelamento continuam calculados em billing_teacher_access /
--   my_billing_access, mas as permissões (Academy, Biblioteca, Placement, limite de alunos) ainda
--   leem teacher_subscriptions.plan. Nada volta para o plano free. Closed Alpha, RLS e grants
--   existentes não mudam.
--
-- Reexecutar o arquivo é seguro (idempotente). Tudo roda em uma transação.
-- =========================================================================================
begin;

do $$
begin
  if to_regprocedure('public.apply_plan_purchase(uuid, text)') is null then
    raise exception 'PRECHECK: apply_plan_purchase não existe — aplique 20261117120000_plan_upgrade_celebration_manual.sql antes.';
  end if;
  if to_regprocedure('public.billing_process_event(text)') is null then
    raise exception 'PRECHECK: billing_process_event não existe — aplique a versão final de 20261203120000_abacatepay_billing_manual.sql antes.';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public'
                   and table_name = 'teacher_subscriptions' and column_name = 'access_source') then
    raise exception 'PRECHECK: teacher_subscriptions.access_source não existe.';
  end if;
end $$;

create or replace function public.billing_grant_paid_access()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan text;
begin
  select plan into v_plan from public.teacher_subscriptions
   where teacher_id = new.teacher_id
   for update;

  if not found then
    -- a linha é criada pelo banco no cadastro; o pagamento nunca cria outra (falha visível, com retentativa)
    raise exception 'BILLING_TEACHER_SUBSCRIPTION_MISSING' using errcode = 'P0001';
  end if;

  if v_plan = 'pro' then
    -- Pro manual (ou já pago): preservado como está
    return null;
  end if;

  perform public.apply_plan_purchase(new.teacher_id, 'pro');
  update public.teacher_subscriptions
     set access_source = 'paid', updated_at = now()
   where teacher_id = new.teacher_id;
  return null;
end;
$$;

revoke all on function public.billing_grant_paid_access() from public, anon, authenticated;

drop trigger if exists billing_subscriptions_grant_paid_access on public.billing_subscriptions;
create trigger billing_subscriptions_grant_paid_access
  after insert or update of status on public.billing_subscriptions
  for each row
  when (new.status = 'active')
  execute function public.billing_grant_paid_access();

commit;
