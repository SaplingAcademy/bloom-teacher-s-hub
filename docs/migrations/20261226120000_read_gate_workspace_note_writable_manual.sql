-- =============================================================================================
-- Bloom — Bloqueio de leitura: revisão de public.workspace_note_writable(uuid)
-- Nome sugerido no SQL Editor: "Bloom — Bloqueio de leitura - revisão workspace_note_writable"
-- =============================================================================================
-- Aplicar DEPOIS de 20261223120000 e 20261224120000 (manual, SQL Editor). Idempotente. Não toca
-- dados, tabelas, políticas nem a própria função.
--
-- Pendência: linha 20 da verificação A3 = public.workspace_note_writable(uuid)=NAO_REVISADA.
-- Decisão: ABERTA (revisada), como as demais auxiliares de políticas do Workspace em 20261224
-- (workspace_note_accessible, workspace_project_writable, ...). Ela só responde true/false se o
-- PRÓPRIO usuário pode gravar na nota (autor da nota e, em nota de projeto,
-- workspace_project_writable) e é usada pelas políticas de workspace_note_images
-- (INSERT/UPDATE/DELETE). Não devolve dados; o bloqueio de leitura/gravação das tabelas do
-- Workspace já vale para contas sem assinatura. Envolvê-la no portão faria as políticas
-- lançarem erro em vez de negar, sem ganho de proteção.
--
-- O que este arquivo faz: acrescenta 'workspace_note_writable' a bloom_gated.reviewed_open_names()
-- preservando todos os nomes já existentes na lista (lida do banco, não reescrita à mão).
-- Nada é envolvido, nada muda nas Notas ou Projetos.
-- Reaplicar 20261223120000 depois deste arquivo volta a lista antiga: reaplique 20261224120000
-- (que já inclui o nome) ou este arquivo.
-- Reversão: remover o nome da lista (bloco comentado no fim).
-- =============================================================================================
begin;
set local client_min_messages = warning;

-- PRECHECK: estrutura do bloqueio de leitura e natureza da função.
do $$
declare
  fn regprocedure := to_regprocedure('public.workspace_note_writable(uuid)');
begin
  if to_regprocedure('bloom_gated.reviewed_open_names()') is null
     or to_regprocedure('public.bloom_read_gate_rpc_review()') is null then
    raise exception 'PRECHECK: aplique antes 20261223120000 e 20261224120000';
  end if;
  if fn is null then
    raise exception 'PRECHECK: public.workspace_note_writable(uuid) não existe';
  end if;
  if (select p.prorettype from pg_proc p where p.oid = fn) <> 'boolean'::regtype then
    raise exception 'PRECHECK: workspace_note_writable não devolve boolean; revisar manualmente';
  end if;
  if (select p.proretset from pg_proc p where p.oid = fn) then
    raise exception 'PRECHECK: workspace_note_writable devolve conjunto; revisar manualmente';
  end if;
  if coalesce(obj_description(fn::oid, 'pg_proc'), '') like 'bloom_read_gate_wrapper:%' then
    raise exception 'PRECHECK: workspace_note_writable já foi envolvida pelo portão; revisar manualmente';
  end if;
end $$;

-- Lista revisada = lista atual do banco + 'workspace_note_writable' (sem duplicar).
do $$
declare
  names text[];
begin
  select array_agg(distinct x order by x) into names
    from unnest(bloom_gated.reviewed_open_names() || array['workspace_note_writable']::text[]) x;
  execute format($f$
    create or replace function bloom_gated.reviewed_open_names()
    returns text[]
    language sql
    immutable
    set search_path = ''
    as $b$ select %L::text[] $b$ $f$, names);
end $$;

revoke all on function bloom_gated.reviewed_open_names() from public, anon, authenticated;
grant execute on function bloom_gated.reviewed_open_names() to service_role;

-- Pós-condição: a função saiu da revisão e não foi envolvida.
do $$
begin
  if exists (select 1 from public.bloom_read_gate_rpc_review() r
              where r.signature = 'workspace_note_writable(uuid)' or r.signature like '%.workspace_note_writable(uuid)') then
    raise exception 'POSCHECK: workspace_note_writable ainda aparece na revisão';
  end if;
end $$;

commit;

-- Verificação (somente leitura): linha 20 do A3 deve ficar ok = true e detalhe vazio.
select 'linha 20 do A3: RPCs sem portão e fora da lista revisada (ideal: vazio)' as item,
       not exists (select 1 from public.bloom_read_gate_rpc_review()) as ok,
       coalesce((select string_agg(signature || '=' || status, ', ') from public.bloom_read_gate_rpc_review()), '') as detalhe
union all
select 'workspace_note_writable na lista revisada e fora do portão',
       'workspace_note_writable' = any (bloom_gated.reviewed_open_names())
       and coalesce(obj_description('public.workspace_note_writable(uuid)'::regprocedure::oid, 'pg_proc'), '')
           not like 'bloom_read_gate_wrapper:%',
       '';

-- Reversão (só se necessário; execute manualmente):
-- do $$ declare names text[]; begin
--   select coalesce(array_agg(x order by x), '{}') into names
--     from unnest(bloom_gated.reviewed_open_names()) x where x <> 'workspace_note_writable';
--   execute format($f$ create or replace function bloom_gated.reviewed_open_names() returns text[]
--     language sql immutable set search_path = '' as $b$ select %L::text[] $b$ $f$, names);
-- end $$;
-- revoke all on function bloom_gated.reviewed_open_names() from public, anon, authenticated;
-- grant execute on function bloom_gated.reviewed_open_names() to service_role;
