-- Rollback de 20261225120000: desliga o Portal do Aluno para todos (volta a valer só para
-- super_admin). Não apaga nenhum dado: acessos, publicações e atividades continuam salvos.
-- Idempotente. Jogos interativos não são afetados (nunca dependeram deste interruptor).
begin;
update public.student_portal_settings set enabled = false, updated_at = now() where id and enabled;
comment on table public.student_portal_settings is null;
commit;
