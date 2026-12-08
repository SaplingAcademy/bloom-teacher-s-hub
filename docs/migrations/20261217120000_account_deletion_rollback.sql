-- =========================================================================================
-- Rollback de 20261217120000 (exclusão de conta). Aplicação MANUAL. Idempotente.
-- Remove funções e o gatilho e devolve a FK billing_subscriptions.teacher_id → profiles
-- (ON DELETE RESTRICT, NOT VALID: linhas retidas de contas já excluídas continuam válidas).
-- A tabela de auditoria só é removida se estiver vazia (registros de exclusões são retidos).
-- Contas, perfis e cobrança não são alterados.
-- =========================================================================================
begin;

drop function if exists public.account_deletion_execute(uuid);
drop function if exists public.account_deletion_storage_objects(uuid);
drop function if exists public.account_deletion_mark(uuid, text, jsonb, text, integer);
drop function if exists public.account_deletion_begin(uuid);
drop trigger if exists account_deletion_profile_guard on public.profiles;
drop function if exists public.account_deletion_profile_guard();

do $$
begin
  if to_regclass('public.billing_subscriptions') is not null and not exists (
    select 1 from pg_constraint where conrelid = 'public.billing_subscriptions'::regclass
       and contype = 'f' and confrelid = 'public.profiles'::regclass) then
    alter table public.billing_subscriptions
      add constraint billing_subscriptions_teacher_id_fkey foreign key (teacher_id)
      references public.profiles(id) on delete restrict not valid;
  end if;
  if to_regclass('public.account_deletion_requests') is not null then
    if not exists (select 1 from public.account_deletion_requests) then
      drop table public.account_deletion_requests;
      delete from public.bloom_write_gate_exemptions where table_name = 'account_deletion_requests';
    else
      raise notice 'account_deletion_requests mantida: contém registros de auditoria';
    end if;
  end if;
end $$;

commit;
