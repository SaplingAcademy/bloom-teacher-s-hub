-- =========================================================================================
-- Quadro branco do Workspace: elementos livres do quadro (Meu Mural e quadros de projeto)
-- Aplicação MANUAL no SQL Editor do Supabase. Não usar ferramentas de migração gerenciadas.
-- Nome sugerido para salvar a consulta: "Bloom — Quadro branco: elementos (aplicação)"
--
-- Requer: 20261115180000_workspace_collab_access_manual.sql (funções de acesso a projetos),
--         20261207120000_subscription_write_gate_manual.sql (bloom_write_gate_protect),
--         20261208120000_bloom_student_portal_manual.sql (bloom_student_isolate) e
--         20261223120000_paywall_read_gate_manual.sql (bloom_read_gate_sync_table: bloqueio de leitura).
--
-- O QUE FAZ
--   public.workspace_board_elements: traços à mão livre, formas, linhas/setas/conectores, textos,
--   imagens (data URL WebP redimensionada no navegador, com limite de tamanho) e recursos de aula
--   (cronômetro, dado, sorteio, placar) de UM quadro — o mesmo escopo dos post-its:
--   project_id NULL = Meu Mural do autor; um projeto = o quadro daquele projeto.
--   Os post-its continuam em workspace_notes (com conexões e imagens); nada neles muda.
--   Permissões iguais às dos post-its: pessoal = só o dono; projeto = participantes com acesso
--   leem, participantes com escrita (projeto ativo) editam qualquer elemento. Autor e quadro nunca
--   mudam depois de criados (trigger). Bloqueio de gravação/leitura por assinatura e isolamento do
--   Bloom Student aplicados como em toda tabela nova.
--
-- ROLLBACK: docs/migrations/20261227120000_workspace_board_elements_rollback.sql
-- Reexecutar o arquivo é seguro (idempotente). Tudo roda em uma transação.
-- =========================================================================================

begin;

do $$
begin
  if to_regclass('public.workspace_projects') is null then
    raise exception 'PRECHECK: public.workspace_projects não existe.';
  end if;
  if to_regprocedure('public.workspace_project_accessible(uuid)') is null
     or to_regprocedure('public.workspace_project_writable(uuid)') is null then
    raise exception 'PRECHECK: aplique 20261115180000_workspace_collab_access_manual.sql antes (funções de acesso a projetos).';
  end if;
  if to_regprocedure('public.bloom_write_gate_protect(regclass)') is null then
    raise exception 'PRECHECK: aplique antes 20261207120000_subscription_write_gate_manual.sql (bloom_write_gate_protect).';
  end if;
  if to_regprocedure('public.bloom_student_isolate(regclass)') is null then
    raise exception 'PRECHECK: aplique antes 20261208120000_bloom_student_portal_manual.sql (bloom_student_isolate).';
  end if;
  -- Sem o bloqueio de leitura instalado, a tabela ficaria legível para contas sem assinatura.
  if to_regprocedure('public.bloom_read_gate_sync_table(regclass)') is null
     or to_regprocedure('public.bloom_read_allowed()') is null then
    raise exception 'PRECHECK: aplique antes 20261223120000_paywall_read_gate_manual.sql (bloqueio de leitura por assinatura).';
  end if;
end $$;

create table if not exists public.workspace_board_elements (
  id uuid primary key default gen_random_uuid(),
  -- Autor do elemento (no Meu Mural, o dono do quadro).
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  -- Quadro: NULL = Meu Mural do autor; um projeto = o quadro daquele projeto.
  project_id uuid references public.workspace_projects(id) on delete cascade,
  kind text not null check (kind in ('stroke', 'shape', 'line', 'text', 'image', 'widget')),
  -- Geometria e conteúdo do elemento (validados pelo app; aqui só forma e tamanho máximo).
  data jsonb not null default '{}'::jsonb
    check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 1500000),
  -- Ordem de desenho (maior = na frente).
  z integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.workspace_board_elements is
  'Elementos livres do quadro branco do Workspace (traços, formas, setas, textos, imagens, recursos de aula), no mesmo escopo dos post-its.';

create index if not exists workspace_board_elements_user_idx on public.workspace_board_elements (user_id) where project_id is null;
create index if not exists workspace_board_elements_project_idx on public.workspace_board_elements (project_id);

-- Autor e quadro são imutáveis; updated_at vem do servidor.
create or replace function public.workspace_board_elements_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.user_id is distinct from old.user_id or new.project_id is distinct from old.project_id then
      raise exception 'BOARD_ELEMENT_SCOPE_LOCKED: autor e quadro não podem mudar.' using errcode = 'P0001';
    end if;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.workspace_board_elements_guard() from public, anon, authenticated;

drop trigger if exists workspace_board_elements_guard on public.workspace_board_elements;
create trigger workspace_board_elements_guard
  before insert or update on public.workspace_board_elements
  for each row execute function public.workspace_board_elements_guard();

alter table public.workspace_board_elements enable row level security;

revoke all on public.workspace_board_elements from public, anon, authenticated;
grant select, insert, update, delete on public.workspace_board_elements to authenticated;
grant all on public.workspace_board_elements to service_role;

drop policy if exists workspace_board_elements_select on public.workspace_board_elements;
create policy workspace_board_elements_select on public.workspace_board_elements
  for select to authenticated
  using (
    (project_id is null and user_id = (select auth.uid()))
    or (project_id is not null and public.workspace_project_accessible(project_id))
  );

drop policy if exists workspace_board_elements_insert on public.workspace_board_elements;
create policy workspace_board_elements_insert on public.workspace_board_elements
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and (project_id is null or public.workspace_project_writable(project_id))
  );

drop policy if exists workspace_board_elements_update on public.workspace_board_elements;
create policy workspace_board_elements_update on public.workspace_board_elements
  for update to authenticated
  using (
    (project_id is null and user_id = (select auth.uid()))
    or (project_id is not null and public.workspace_project_writable(project_id))
  )
  with check (
    (project_id is null and user_id = (select auth.uid()))
    or (project_id is not null and public.workspace_project_writable(project_id))
  );

drop policy if exists workspace_board_elements_delete on public.workspace_board_elements;
create policy workspace_board_elements_delete on public.workspace_board_elements
  for delete to authenticated
  using (
    (project_id is null and user_id = (select auth.uid()))
    or (project_id is not null and public.workspace_project_writable(project_id))
  );

-- Classificação obrigatória de tabela nova: bloqueio por assinatura (gravação e leitura) e
-- isolamento das contas de aluno.
select public.bloom_write_gate_protect('public.workspace_board_elements');
-- Bloqueio de leitura explícito: bloom_write_gate_protect já o aplica desde 20261223, mas reaplicar
-- 20261207 restauraria a versão antiga da função (só gravação). Chamar aqui garante a política
-- RESTRICTIVE bloom_read_gate em qualquer caso (idempotente).
select public.bloom_read_gate_sync_table('public.workspace_board_elements');
select public.bloom_student_isolate('public.workspace_board_elements');

-- Falha a transação inteira se a leitura não ficou bloqueada (nada é instalado pela metade).
do $$
begin
  if not exists (select 1 from pg_policy p
                  where p.polrelid = 'public.workspace_board_elements'::regclass and p.polname = 'bloom_read_gate'
                    and not p.polpermissive and p.polcmd = 'r') then
    raise exception 'POSTCHECK: política de bloqueio de leitura (bloom_read_gate) não foi criada.';
  end if;
end $$;

commit;
