-- =========================================================================================
-- BLOOM — Portal do Aluno para todos os professores com acesso válido         20261225120000
-- Nome sugerido no SQL Editor: "Portal do Aluno e Jogos — todos os planos"
--
-- Aplicação MANUAL, somente com aprovação da dona do projeto. Idempotente. Rollback:
-- 20261225120000_portal_games_all_plans_rollback.sql. Verificação somente leitura:
-- 20261225120000_portal_games_all_plans_verify.sql.
--
-- O QUE MUDA
--   O Portal do Aluno nasceu desligado (student_portal_settings.enabled = false): só super_admin
--   o usava. Este script liga o interruptor global. Não existe (e nunca existiu) restrição por
--   TIPO de plano no portal nem nos Jogos interativos: quem decide o acesso continua sendo o
--   paywall (billing_access_gate ok/trial: assinatura ativa, teste, Pro manual, isenção, contas
--   antigas sem exigência de assinatura). Os Jogos interativos não precisam de SQL.
--
-- O QUE NÃO MUDA
--   * Paywall: sem assinatura, teste vencido ou assinatura vencida → as RPCs do professor no
--     portal (emitir código, liberar acesso, corrigir, progresso) recusam com
--     ACCESS_SUBSCRIPTION_REQUIRED (bloqueio de leitura 20261223/20261224) e as tabelas do
--     portal e dos jogos ficam invisíveis e sem gravação (bloqueios de leitura e de gravação).
--   * Alunos: login próprio (role bloom_student), código de uso único, RPCs student_portal_*,
--     isolamento por professor e por aluno, nenhum plano/assinatura para o aluno.
--   * Interruptor: voltar a false (rollback) desliga o portal para todos menos super_admin.
--
-- PRÉ-REQUISITO (checado abaixo; sem ele nada é alterado)
--   Bloqueio de leitura instalado e envolvendo as RPCs do professor no portal, para que ligar o
--   portal nunca o abra a professores sem acesso válido.
-- =========================================================================================
begin;

do $$
begin
  if to_regclass('public.student_portal_settings') is null then
    raise exception 'Portal do Aluno (20261208120000) não instalado: nada foi alterado';
  end if;
  if to_regprocedure('public.bloom_read_allowed()') is null then
    raise exception 'Bloqueio de leitura (20261223120000) não instalado: nada foi alterado';
  end if;
  if exists (
    select 1 from unnest(array[
      'public.student_portal_issue_code(uuid,text)',
      'public.student_portal_set_access(uuid,boolean)',
      'public.student_portal_grade_submission(uuid,jsonb,text,boolean)',
      'public.student_portal_teacher_progress(uuid)']) f
     where to_regprocedure(f) is null
        or coalesce(obj_description(to_regprocedure(f), 'pg_proc'), '') not like 'bloom_read_gate_wrapper:%')
  then
    raise exception 'RPCs do professor no portal sem o bloqueio de leitura (aplique 20261223 e 20261224): nada foi alterado';
  end if;
end $$;

update public.student_portal_settings
   set enabled = true, updated_at = now()
 where id and not enabled;

comment on table public.student_portal_settings is
  'Interruptor global do Portal do Aluno. true (20261225120000): todos os professores com acesso válido (paywall ok/trial); false: só super_admin.';

commit;
