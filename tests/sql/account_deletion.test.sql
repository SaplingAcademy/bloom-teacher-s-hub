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
create function pg_temp.files(t text) returns integer language sql as $$
  select count(*)::int from storage.objects where owner = ('00000000-0000-0000-0000-0000000000' || t)::uuid $$;
create function pg_temp.d1() returns uuid language sql as $$ select '00000000-0000-0000-0000-0000000000d1'::uuid $$;

select '--- 1. Permissões';
select pg_temp.ok(pg_temp.as_auth($$select public.account_deletion_begin('00000000-0000-0000-0000-0000000000b1')$$) = '42501',
  'Professor autenticado não chama as funções (nem para outra conta)');
select pg_temp.ok(pg_temp.as_auth($$select public.account_deletion_execute(gen_random_uuid())$$) = '42501',
  'Professor autenticado não executa a exclusão');
select pg_temp.ok(pg_temp.as_auth($$select count(*) from public.account_deletion_requests$$) = '42501',
  'Professor autenticado não lê a auditoria');
select pg_temp.ok(pg_temp.as_auth($$select count(*) from public.account_deletion_storage_queue$$) = '42501'
                  and pg_temp.as_auth($$select * from public.account_deletion_storage_pending(null, 10)$$) = '42501'
                  and pg_temp.as_auth($$select public.account_deletion_storage_done(gen_random_uuid(), 'resources', array['x'])$$) = '42501'
                  and pg_temp.as_auth($$select * from public.account_deletion_list_storage('00000000-0000-0000-0000-0000000000b1')$$) = '42501',
  'Professor autenticado não lê nem baixa a fila de arquivos (nem lista arquivos de outra conta)');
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
  'Executar antes de confirmar a cobrança é recusado');
select pg_temp.ok(pg_temp.try(format('select public.account_deletion_mark(%L, ''completed'')', pg_temp.rid('d1'))) like '%INVALID_STATUS%',
  'O servidor não marca conclusão por fora da execução atômica');

select '--- 3. Cobrança não confirmada bloqueia (nada é apagado, nem arquivos)';
select public.account_deletion_mark(pg_temp.rid('d1'), 'billing_cleared', '{"resolved": [], "checkouts_resolved": [], "dev_mode": false}'::jsonb) is not null;
select pg_temp.ok(pg_temp.try(format('select public.account_deletion_execute(%L)', pg_temp.rid('d1'))) like '%ACCOUNT_DELETION_BILLING_UNRESOLVED%',
  'Assinatura ativa sem cancelamento confirmado impede a exclusão');
select pg_temp.ok(exists (select 1 from auth.users where id = pg_temp.d1()) and exists (select 1 from public.students where teacher_id = pg_temp.d1())
                  and pg_temp.files('d1') = 2 and not exists (select 1 from public.account_deletion_storage_queue),
  'Conta, dados e arquivos intactos; nada na fila');
select public.account_deletion_mark(pg_temp.rid('d1'), 'failed', null, 'BILLING_CANCEL_UNCONFIRMED') is not null;
select pg_temp.ok((select status = 'failed' and last_error = 'BILLING_CANCEL_UNCONFIRMED' and lease_until is null
                     from public.account_deletion_requests where id = pg_temp.rid('d1')), 'Falha registrada com código, sem reserva');

select '--- 4. Checkout pendente: a idade não libera';
select (public.account_deletion_begin('00000000-0000-0000-0000-0000000000a9') ->> 'attempt') is not null;
select public.account_deletion_mark(pg_temp.rid('a9'), 'billing_cleared', '{"resolved": [], "checkouts_resolved": [], "dev_mode": false}'::jsonb) is not null;
select pg_temp.ok(pg_temp.try(format('select public.account_deletion_execute(%L)', pg_temp.rid('a9'))) like '%CHECKOUT_PENDING%',
  'Checkout pendente criado há 30 dias, sem confirmação da AbacatePay, impede a exclusão');
select public.account_deletion_mark(pg_temp.rid('a9'), 'failed', null, 'BILLING_CHECKOUT_PENDING') is not null;
select pg_temp.ok((public.account_deletion_begin('00000000-0000-0000-0000-0000000000a9') ->> 'attempt') = '2', 'Nova tentativa retoma o mesmo pedido');
insert into public.billing_checkout_leases (teacher_id, dev_mode, lease_token, expires_at)
values ('00000000-0000-0000-0000-0000000000a9', false, gen_random_uuid(), now() + interval '45 seconds');
select public.account_deletion_mark(pg_temp.rid('a9'), 'billing_cleared', jsonb_build_object('resolved', '[]'::jsonb, 'dev_mode', false,
  'checkouts_resolved', (select jsonb_agg(id) from public.billing_subscriptions where teacher_id = '00000000-0000-0000-0000-0000000000a9'))) is not null;
select pg_temp.ok(pg_temp.try(format('select public.account_deletion_execute(%L)', pg_temp.rid('a9'))) like '%CHECKOUT_PENDING%',
  'Checkout sendo criado agora (reserva ativa) impede a exclusão');
delete from public.billing_checkout_leases where teacher_id = '00000000-0000-0000-0000-0000000000a9';
select pg_temp.ok((public.account_deletion_execute(pg_temp.rid('a9')) ->> 'files_queued') = '0', 'Checkout confirmado como encerrado: execução aceita');
select pg_temp.ok((select status from public.account_deletion_requests where id = pg_temp.rid('a9')) = 'completed'
                  and (select count(*) from public.billing_subscriptions where teacher_id = '00000000-0000-0000-0000-0000000000a9') = 1,
  'Checkout confirmado como encerrado: exclui; sem arquivos o pedido já fica concluído; histórico retido');

select '--- 5. Falha no banco: tudo desfeito, arquivos intactos, repetição segura';
select (public.account_deletion_begin('00000000-0000-0000-0000-0000000000f1') ->> 'attempt') is not null;
select public.account_deletion_mark(pg_temp.rid('f1'), 'billing_cleared', '{"resolved": [], "checkouts_resolved": [], "dev_mode": false}'::jsonb) is not null;
select pg_temp.ok(pg_temp.try(format('select public.account_deletion_execute(%L)', pg_temp.rid('f1'))) like '23503:%',
  'Dado que a cascata não apaga faz a execução falhar');
select pg_temp.ok(exists (select 1 from auth.users where id = '00000000-0000-0000-0000-0000000000f1')
                  and exists (select 1 from public.profiles where id = '00000000-0000-0000-0000-0000000000f1')
                  and pg_temp.files('f1') = 1
                  and not exists (select 1 from public.account_deletion_storage_queue where request_id = pg_temp.rid('f1'))
                  and (select status from public.account_deletion_requests where id = pg_temp.rid('f1')) = 'billing_cleared',
  'Conta ativa COM os arquivos; nada enfileirado; pedido não concluído');
select public.account_deletion_mark(pg_temp.rid('f1'), 'failed', null, 'DB_23503') is not null;
select pg_temp.ok((public.account_deletion_begin('00000000-0000-0000-0000-0000000000f1') ->> 'attempt') = '2', 'Repetição após falha retoma o pedido');
select public.account_deletion_mark(pg_temp.rid('f1'), 'billing_cleared', '{"resolved": [], "checkouts_resolved": [], "dev_mode": false}'::jsonb) is not null;
select pg_temp.ok(pg_temp.try(format('select public.account_deletion_execute(%L)', pg_temp.rid('f1'))) like '23503:%'
                  and pg_temp.files('f1') = 1 and exists (select 1 from auth.users where id = '00000000-0000-0000-0000-0000000000f1'),
  'Repetição com a mesma falha continua sem apagar nada');

select '--- 6. Exclusão concluída: arquivos só enfileirados no commit';
select (public.account_deletion_begin(pg_temp.d1()) ->> 'attempt') = '2';
select public.account_deletion_mark(pg_temp.rid('d1'), 'billing_cleared',
  '{"resolved": ["00000000-0000-0000-0000-00000000b0d1"], "checkouts_resolved": [], "dev_mode": false, "cancelled": 1}'::jsonb) is not null;
select pg_temp.ok((public.account_deletion_execute(pg_temp.rid('d1')) ->> 'files_queued') = '3', 'Executa a exclusão (3 arquivos na fila)');
select pg_temp.ok((select array_agg(name order by name) from public.account_deletion_storage_queue where request_id = pg_temp.rid('d1'))
                  = array['00000000-0000-0000-0000-0000000000d1/c1/contrato.pdf', 'aluno/entrega.pdf', 'd1/material.pdf'],
  'Fila só com arquivos da professora e do acesso de aluno dela');
select pg_temp.ok((select status = 'cleanup_pending' and data_deleted_at is not null and completed_at is null
                     from public.account_deletion_requests where id = pg_temp.rid('d1')), 'Pedido aguardando limpeza de arquivos');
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
select pg_temp.ok(pg_temp.try(format('select public.account_deletion_execute(%L)', pg_temp.rid('d1'))) like '%OUT_OF_ORDER%'
                  and public.account_deletion_mark(pg_temp.rid('d1'), 'failed', null, 'X') = false,
  'Repetir a execução ou marcar falha depois do commit não faz nada');

select '--- 7. Limpeza do Storage (após o commit, recuperável)';
select pg_temp.ok((select count(*) from public.account_deletion_storage_pending(pg_temp.rid('d1'), 100)) = 3
                  and (select count(*) from public.account_deletion_storage_pending(null, 100)) = 3,
  'Itens pendentes listados (por pedido e no geral)');
select pg_temp.ok(public.account_deletion_storage_done(pg_temp.rid('d1'), 'contracts',
                    array['00000000-0000-0000-0000-0000000000d1/c1/contrato.pdf'], 'STORAGE_REMOVE_FAILED') = 3,
  'Falha na remoção informada pelo servidor');
select pg_temp.ok((select attempts = 1 and last_error = 'STORAGE_REMOVE_FAILED' from public.account_deletion_storage_queue
                        where bucket_id = 'contracts')
                  and (select status = 'cleanup_pending' and last_error = 'STORAGE_REMOVE_FAILED'
                         from public.account_deletion_requests where id = pg_temp.rid('d1')),
  'Falha na remoção: item continua na fila com o código e tentativas');
select pg_temp.ok(public.account_deletion_storage_done(pg_temp.rid('d1'), 'resources', array['aluno/entrega.pdf', 'd1/material.pdf']) = 1,
  'Remoção parcial: itens removidos saem da fila');
select pg_temp.ok(public.account_deletion_storage_done(pg_temp.rid('d1'), 'contracts',
                    array['00000000-0000-0000-0000-0000000000d1/c1/contrato.pdf']) = 0, 'Nova tentativa remove o restante');
select pg_temp.ok((select status = 'completed' and completed_at is not null and storage_removed = 3 and last_error is null
                         and (billing_summary ->> 'student_accounts_deleted') = '1'
                         from public.account_deletion_requests where id = pg_temp.rid('d1')),
  'Nova tentativa conclui: fila vazia → pedido concluído');
select pg_temp.ok(public.account_deletion_storage_done(pg_temp.rid('d1'), 'contracts', array['x']) = 0, 'Baixa repetida aceita');
select pg_temp.ok((select storage_removed = 3 from public.account_deletion_requests where id = pg_temp.rid('d1'))
                  and (select count(*) from public.account_deletion_storage_pending(null, 100)) = 0,
  'Repetir a baixa é idempotente');

select '--- 8. Outros professores intactos';
select pg_temp.ok(exists (select 1 from auth.users where id = '00000000-0000-0000-0000-0000000000b1')
                  and (select count(*) from public.students where teacher_id = '00000000-0000-0000-0000-0000000000b1') = 1
                  and (select count(*) from public.calendar_events where teacher_id = '00000000-0000-0000-0000-0000000000b1') = 1
                  and (select count(*) from public.community_posts where teacher_id = '00000000-0000-0000-0000-0000000000b1') = 1
                  and exists (select 1 from storage.objects where name = 'b1/material-da-bia.pdf')
                  and not exists (select 1 from public.account_deletion_storage_queue where name like 'b1/%')
                  and (select count(*) from public.billing_subscriptions where teacher_id = '00000000-0000-0000-0000-0000000000b1' and status = 'active') = 1
                  and (select count(*) from public.students where teacher_id = '00000000-0000-0000-0000-0000000000a1') = 2,
  'Dados, arquivos e assinatura de outras professoras preservados');
select pg_temp.ok(pg_temp.try($$delete from public.profiles where id = '00000000-0000-0000-0000-0000000000b1'$$) like '%BILLING_HISTORY_RETAINED%',
  'Perfil com histórico de cobrança continua protegido fora da exclusão');
