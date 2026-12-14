# Paywall completo: bloqueio de leitura sem assinatura

Migration: `docs/migrations/20261223120000_paywall_read_gate_manual.sql` (+ `_verify.sql`, `_rollback.sql`).
Testes: `tests/sql/paywall_read_gate.run.sh` (15 cenários com contas simuladas, Postgres descartável),
`tests/sql/paywall_audit.run.sh` (auditoria completa com a migration aplicada),
`tests/data-export-server.test.ts` (endpoint de exportação).

## Regra

O professor (papel `authenticated`) só lê dados da plataforma quando `billing_access_gate` responde
`ok` ou `trial`. É a mesma regra do portão de gravação e da tela (`my_access_gate`): super_admin,
Pro manual, Pro pago (inclusive carência e cancelado com período restante), contas antigas e
isentas continuam liberadas. O banco decide a cada comando, então uma sessão antiga perde a
leitura assim que a assinatura vence e a recupera assim que o webhook confirma o pagamento.
Nada é apagado.

`public.bloom_read_allowed()` (fail closed: qualquer erro nega) só se aplica ao papel
`authenticated`. service_role (servidor, webhook, cron), chamadas internas (pg_cron, SQL Editor),
`anon` (links públicos, que usam RPCs próprias sem dados privados) e `bloom_student` (portal do
aluno, com isolamento próprio) não passam por ele.

## O que fica bloqueado

| Camada | Como |
| --- | --- |
| Tabelas | política RESTRICTIVE `bloom_read_gate` FOR SELECT TO authenticated em toda tabela protegida pelo portão de gravação (alunos, aulas, agenda, turmas, planos, financeiro, CRM, workspace, biblioteca, jogos, comunidade, relatórios, contratos…) e nas exceções `gated` de `bloom_read_gate_rules` |
| Storage | política RESTRICTIVE de SELECT em `resources`, `contracts`, `workspace-media` (download, listagem e criação de URL assinada) |
| RPCs SECURITY DEFINER | a original vai para o schema interno `bloom_gated`; em public fica um invólucro com a mesma assinatura e grants que chama `bloom_read_gate_assert()` (42501 `ACCESS_SUBSCRIPTION_REQUIRED`) |
| Servidor | funções do servidor já chamam `assertAppAccess` antes de qualquer trabalho |

Continuam legíveis: perfil, configurações, onboarding, plano/assinatura, papéis, aceite jurídico,
avisos e a foto de perfil (`avatars`).

## Exceções técnicas

- Página de assinatura e checkout: servidor (service role) e tabelas de cobrança abertas.
- Login, logout, recuperação e troca de senha: Supabase Auth.
- Aceite jurídico e onboarding: tabelas isentas e RPCs próprios.
- Exportação: `src/lib/account/data-export.server.ts` (veja abaixo).
- Exclusão da conta: `account-deletion.server.ts` (service role), inalterada.

## Exportação sem assinatura

O navegador monta o mesmo ZIP (mesmo `manifest.json`, `LEIA-ME.txt` e aviso de exportação
parcial), mas lê pelo endpoint do servidor (`exportMyDataPage`, `exportMyDataFiles`,
`exportMyDataFileUrls` em `account.functions.ts`):

- professor identificado só pelo bearer validado (`auth.getUser`); contas de aluno recusadas;
- só tabelas da lista fixa `EXPORT_TABLES`, cada uma com o filtro fixo do dono (ou ids de pais lidos
  pelo dono); o navegador escolhe apenas a tabela da lista e um cursor opaco;
- listas explícitas de colunas onde o grant do professor é por coluna; chaves de credencial e
  tokens de URL assinada removidos no servidor;
- arquivos só em `<id do professor>/` nos buckets da exportação, entregues como URL assinada de um
  único arquivo que expira em 15 minutos;
- a chave service role nunca vai ao navegador e o endpoint não muda o que a sessão pode ler.

## Instalação

1. Publicar o código (a exportação já passa pelo servidor; sem a migration nada muda).
2. Aplicar `20261223120000_paywall_read_gate_manual.sql` no SQL Editor (o bloqueio vale na hora:
   `enforce_read_block` já nasce ligado).
3. Aplicar logo em seguida `20261224120000_paywall_read_gate_rpc_review_manual.sql` (revisão das
   RPCs apontadas pela auditoria de produção; recusa instalar sem o passo 2).
4. Rodar `20261223120000_paywall_read_gate_verify.sql` e
   `20261224120000_paywall_read_gate_rpc_review_verify.sql`: linhas `ok` todas `true`; listas de
   tabelas incoerentes, RPCs não revisadas e candidatas com dependências vazias. Revisar as views
   sem `security_invoker` e buckets públicos listados como informativo.

Reversão imediata: `update public.billing_settings set enforce_read_block = false;`.
Reversão completa: `_rollback.sql` (devolve as RPCs originais para public com os mesmos grants).
Só o complemento: `20261224120000_paywall_read_gate_rpc_review_rollback.sql`.

## Revisão das RPCs (auditoria de produção, 20261224120000)

| RPCs | Decisão | Motivo |
|---|---|---|
| `invite_project_member`, `leave_project`, `list_my_project_invites`, `list_project_members`, `remove_project_member`, `respond_project_invite` | com portão | leem membros, convites e projetos do Workspace ignorando o RLS |
| `is_my_contact`, `workspace_media_note_rule`, `workspace_note_accessible`, `workspace_personal_note_owned`, `workspace_project_accessible`, `workspace_project_owner`, `workspace_project_writable`, `workspace_note_writable` (20261226) | abertas | auxiliares de políticas: só true/false do próprio usuário; as tabelas já estão bloqueadas |
| `accept_teacher_diagnostic_consent`, `complete_teacher_diagnostic`, `get_my_teacher_diagnostic`, `save_teacher_diagnostic_step` | abertas | diagnóstico do próprio professor (tabela isenta, fora do fluxo atual) |
| `activate_due_scheduled_contracts` | aberta | só grava (o portão de gravação já recusa) e devolve uma contagem; também roda pelo agendador |

Outros alertas da auditoria, revisados sem mudança: `automation_settings` (configuração da
automação do CRM: bloqueada de propósito; o nome só lembra "settings"), `bloom_backfill_conflicts`
(manutenção, isenta; guarda só ids, datas e horários de sessões antigas, sem conteúdo; a app não lê),
buckets públicos `avatars` (foto de perfil em `<id>/avatar.*`, pública por desenho) e
`academy-covers` (capas da Academy, gravação só por super_admin).

## Manutenção

- Tabela nova: `bloom_write_gate_protect('public.<t>')` já aplica o bloqueio de leitura. Para uma
  tabela protegida que precisa ficar legível (ou isenta que precisa ser bloqueada), registre em
  `public.bloom_read_gate_rules` com motivo e rode `select public.bloom_read_gate_sync_table('public.<t>');`.
- RPC SECURITY DEFINER nova exposta ao professor: incluir em `bloom_gated.target_names()` (com
  portão) ou `bloom_gated.reviewed_open_names()` (revisada, aberta); `bloom_read_gate_rpc_review()`
  deve ficar vazia.
- Tabela nova do professor também entra em `EXPORT_TABLES`.
