-- ============================================================================
-- TESTES LOCAIS de 20261217120000 (exclusão de conta). NUNCA executar no Supabase.
-- ============================================================================
\set QUIET on
\pset tuples_only on
\pset format unaligned
create function pg_temp.ok(c boolean, label text) returns text language sql as $$
  select case when coalesce(c, false) then 'OK    ' else 'FAIL  ' end || label $$;
create function pg_temp.try(q text) returns text language plpgsql as $$
begin execute q; return 'ok'; exception when others then return sqlstate || ':' || sqlerrm; end $$;
create function pg_temp.as_auth(q text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-0000-0000-0000000000d1"}', true);
  set local role authenticated;
  begin execute q; v := 'ok'; exception when others then v := sqlstate; end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $$;
create function pg_temp.rid(t text) returns uuid language sql as $$
  select id from public.account_deletion_requests where teacher_id = ('00000000-0000-0000-0000-0000000000' || t)::uuid
   order by created_at desc limit 1 $$;
create function pg_temp.d1() returns uuid language sql as $$ select '00000000-0000-0000-0000-0000000000d1'::uuid $$;

select '--- 1. Permissões';
select pg_temp.ok(pg_temp.as_auth($$select public.account_deletion_begin('00000000-0000-0000-0000-0000000000b1')$$) = '42501',
  'Professor autenticado não chama as funções (nem para outra conta)');
select pg_temp.ok(pg_temp.as_auth($$select public.account_deletion_execute(gen_random_uuid())$$) = '42501',
  'Professor autenticado não executa a exclusão');
select pg_temp.ok(pg_temp.as_auth($$select count(*) from public.account_deletion_requests$$) = '42501',
  'Professor autenticado não lê a auditoria');
select pg_temp.ok(pg_temp.try($$select public.account_deletion_begin('00000000-0000-0000-0000-0000000000e9')$$) like '%ACCOUNT_DELETION_NOT_TEACHER%',
  'Conta de aluno não usa a exclusão de professor');
select pg_temp.ok(pg_temp.try($$select public.account_deletion_begin('00000000-0000-0000-0000-0000000000a1')$$) like '%ACCOUNT_DELETION_ADMIN%',
  'super_admin não se exclui por aqui');
select pg_temp.ok(pg_temp.try($$select public.account_deletion_begin(gen_random_uuid())$$) like '%ACCOUNT_DELETION_AUTH_REQUIRED%',
  'Conta inexistente é recusada');

select '--- 2. Início, concorrência e ordem';
select pg_temp.ok((public.account_deletion_begin(pg_temp.d1()) ->> 'attempt') = '1', 'Abre o pedido (1ª tentativa)');
select pg_temp.ok((public.account_deletion_begin(pg_temp.d1()) ->> 'busy') = 'true', 'Segunda chamada simultânea: ocupado');
select pg_temp.ok(pg_temp.try(format('select public.account_deletion_execute(%L)', pg_temp.rid('d1'))) like '%OUT_OF_ORDER%',
  'Executar antes de resolver a cobrança é recusado');
select pg_temp.ok(pg_temp.try(format('select public.account_deletion_mark(%L, ''storage_cleared'')', pg_temp.rid('d1'))) like '%OUT_OF_ORDER%',
  'Pular a etapa de cobrança é recusado');

select '--- 3. Cobrança não resolvida bloqueia (nada é apagado)';
select public.account_deletion_mark(pg_temp.rid('d1'), 'billing_cleared', '{"resolved": [], "dev_mode": false}'::jsonb) is not null;
select public.account_deletion_mark(pg_temp.rid('d1'), 'storage_cleared') is not null;
select pg_temp.ok(pg_temp.try(format('select public.account_deletion_execute(%L)', pg_temp.rid('d1'))) like '%ACCOUNT_DELETION_BILLING_UNRESOLVED%',
  'Assinatura ativa sem cancelamento confirmado impede a exclusão');
select pg_temp.ok(exists (select 1 from auth.users where id = pg_temp.d1()) and exists (select 1 from public.students where teacher_id = pg_temp.d1()),
  'Conta e dados intactos após a recusa');
select public.account_deletion_mark(pg_temp.rid('d1'), 'failed', null, 'BILLING_CANCEL_FAILED') is not null;
select pg_temp.ok((select status = 'failed' and last_error = 'BILLING_CANCEL_FAILED' and lease_until is null
                     from public.account_deletion_requests where id = pg_temp.rid('d1')), 'Falha registrada com código, sem reserva');
select pg_temp.ok((public.account_deletion_begin(pg_temp.d1()) ->> 'attempt') = '2', 'Nova tentativa retoma o mesmo pedido (2ª)');

select '--- 4. Checkout recente pendente bloqueia';
select (public.account_deletion_begin('00000000-0000-0000-0000-0000000000a9') ->> 'attempt') is not null;
select public.account_deletion_mark(pg_temp.rid('a9'), 'billing_cleared', '{"resolved": [], "dev_mode": false}'::jsonb) is not null;
select public.account_deletion_mark(pg_temp.rid('a9'), 'storage_cleared') is not null;
select pg_temp.ok(pg_temp.try(format('select public.account_deletion_execute(%L)', pg_temp.rid('a9'))) like '%CHECKOUT_PENDING%',
  'Checkout criado há menos de 24 h impede a exclusão');

select '--- 5. Arquivos';
select public.account_deletion_mark(pg_temp.rid('d1'), 'billing_cleared',
  '{"resolved": ["00000000-0000-0000-0000-00000000b0d1"], "dev_mode": false, "cancelled": 1}'::jsonb) is not null;
select pg_temp.ok((select array_agg(name order by name) from public.account_deletion_storage_objects(pg_temp.rid('d1')))
                  = array['00000000-0000-0000-0000-0000000000d1/c1/contrato.pdf', 'aluno/entrega.pdf', 'd1/material.pdf'],
  'Lista só os arquivos da professora e do acesso de aluno dela');
select public.account_deletion_mark(pg_temp.rid('d1'), 'storage_cleared', null, null, 3) is not null;

select '--- 6. Falha parcial: tudo desfeito';
select (public.account_deletion_begin('00000000-0000-0000-0000-0000000000f1') ->> 'attempt') is not null;
select public.account_deletion_mark(pg_temp.rid('f1'), 'billing_cleared', '{"resolved": [], "dev_mode": false}'::jsonb) is not null;
select public.account_deletion_mark(pg_temp.rid('f1'), 'storage_cleared') is not null;
select pg_temp.ok(pg_temp.try(format('select public.account_deletion_execute(%L)', pg_temp.rid('f1'))) like '23503:%',
  'Dado que a cascata não apaga faz a execução falhar');
select pg_temp.ok(exists (select 1 from auth.users where id = '00000000-0000-0000-0000-0000000000f1')
                  and exists (select 1 from public.profiles where id = '00000000-0000-0000-0000-0000000000f1')
                  and (select status from public.account_deletion_requests where id = pg_temp.rid('f1')) = 'storage_cleared',
  'Nada apagado e pedido não concluído (retentável / recuperação administrativa)');

select '--- 7. Exclusão concluída';
select pg_temp.ok((public.account_deletion_execute(pg_temp.rid('d1')) ->> 'completed') = 'true', 'Executa a exclusão');
select pg_temp.ok(not exists (select 1 from auth.users where id = pg_temp.d1())
                  and not exists (select 1 from public.profiles where id = pg_temp.d1())
                  and not exists (select 1 from public.settings where user_id = pg_temp.d1()),
  'Conta, perfil e configurações removidos');
select pg_temp.ok(not exists (select 1 from public.students where teacher_id = pg_temp.d1())
                  and not exists (select 1 from public.lesson_plans where teacher_id = pg_temp.d1())
                  and not exists (select 1 from public.placement_templates where teacher_id = pg_temp.d1()),
  'Alunos, planos e avaliação publicada removidos (cascata)');
select pg_temp.ok(not exists (select 1 from public.calendar_events where teacher_id = pg_temp.d1())
                  and not exists (select 1 from public.community_posts where teacher_id = pg_temp.d1())
                  and not exists (select 1 from public.invoices where teacher_id = pg_temp.d1()),
  'Dados sem FK (aulas, posts, faturas) varridos: nada órfão');
select pg_temp.ok(not exists (select 1 from auth.users where id = '00000000-0000-0000-0000-0000000000e9')
                  and not exists (select 1 from public.student_portal_accounts where teacher_id = pg_temp.d1()),
  'Acesso de aluno criado pela professora removido');
select pg_temp.ok((select count(*) from public.billing_subscriptions where teacher_id = pg_temp.d1()) = 2,
  'Histórico de cobrança retido (obrigação legal)');
select pg_temp.ok((select status = 'completed' and completed_at is not null and (billing_summary ->> 'student_accounts_deleted') = '1'
                     from public.account_deletion_requests where id = pg_temp.rid('d1')), 'Auditoria concluída, sem dados pessoais');
select pg_temp.ok(pg_temp.try(format('select public.account_deletion_execute(%L)', pg_temp.rid('d1'))) like '%OUT_OF_ORDER%',
  'Repetir a execução não faz nada (idempotente)');

select '--- 8. Outros professores intactos';
select pg_temp.ok(exists (select 1 from auth.users where id = '00000000-0000-0000-0000-0000000000b1')
                  and (select count(*) from public.students where teacher_id = '00000000-0000-0000-0000-0000000000b1') = 1
                  and (select count(*) from public.calendar_events where teacher_id = '00000000-0000-0000-0000-0000000000b1') = 1
                  and (select count(*) from public.community_posts where teacher_id = '00000000-0000-0000-0000-0000000000b1') = 1
                  and exists (select 1 from storage.objects where name = 'b1/material-da-bia.pdf')
                  and (select count(*) from public.students where teacher_id = '00000000-0000-0000-0000-0000000000a1') = 2,
  'Dados de outras professoras preservados');
select pg_temp.ok(pg_temp.try($$delete from public.profiles where id = '00000000-0000-0000-0000-0000000000b1'$$) like '%BILLING_HISTORY_RETAINED%',
  'Perfil com histórico de cobrança continua protegido fora da exclusão');
