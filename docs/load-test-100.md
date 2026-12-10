# Teste de carga, concorrência e resistência — 100 professores (10/12/2026)

Tudo rodou **localmente, num ambiente isolado e descartável**. Nada tocou produção (Supabase, Vercel, AbacatePay), nenhuma cobrança real foi feita e nenhum e-mail foi enviado. Os números valem só para esta máquina (4 CPUs, 15 GB) e **não são capacidade de produção**.

## O que é real e o que é simulado

| Componente | Situação |
|---|---|
| Código da Bloom (`startProCheckout`, `getBillingOverview`, webhook, exportação) | **Real**: módulos `.server.ts` empacotados com Vite e servidos por Node 22 (`tests/load/backend.ts`) |
| Postgres + cadeia de migrações (paywall, write/read gate, #236, #238, billing, legal, onboarding) | **Real**: `supabase/postgres:15.8.1.060`, aplicado como `postgres` (sem superusuário) |
| Supabase Auth / PostgREST / Storage | **Componentes reais** (`gotrue v2.170.0`, `postgrest v12.2.3`, `storage-api v1.19.3`), configuração local |
| Gateway (Kong) | **Substituto**: proxy Node (`gateway.mjs`) com as mesmas rotas |
| AbacatePay | **Mock** (`abacatepay-sim.mjs`): cria, lê e cancela assinaturas e assina webhooks com o mesmo HMAC. **Não comprova cobrança real.** |
| Esquema base anterior às migrações (profiles, students, calendar...) | **Simulado** (`base.sql`): resumo do `setup.sql`, com menos colunas que produção |
| Políticas de Storage dos buckets privados | **Simuladas** (`storage_policies.sql`): pasta `<teacher_id>/`, como documentado; as de produção não estão no repositório |
| Transporte TanStack (`_serverFn`) e modelo serverless da Vercel | **Não reproduzidos** (endpoints HTTP diretos, processo único) |
| Captcha (Turnstile), SMTP e limites de taxa do Auth | **Desligados/elevados** localmente |

## Resultados

### Etapa 2 — lançamento: 100 professores numa janela de 3 s (medido, 2 rodadas)
Cadastro → termos → onboarding → /assinatura → checkout → cartão (mock) → webhook → trial → painel: **100/100 em todas as etapas** nas duas rodadas.

Integridade:
- 100 checkouts, todos únicos, nenhum alheio;
- 0 assinaturas duplicadas, nenhuma perdida;
- 100 `trialing`, 100 com plano pro e 100 com gate `trial`.

Tempos:
- **Ativação:** p50 4,9 s, p95 6,0 s (do início do cadastro ao trial liberado).
- **Cadastro:** p95 2,8–3,2 s.
- **Checkout:** p95 1,1 s.
- **Webhook:** p95 0,2 s.
- **Pico de conexões:** 78–81, das quais 65 do GoTrue.

### Etapa 3 — níveis (3 iterações por usuário; medido)

| Cenário (média / p95 ms) | 10 | 25 | 50 | 100 antes | 100 depois |
|---|---|---|---|---|---|
| A cadastro | 243 / 343 | 669 / 1105 | 1388 / 2004 | **71% ok** (87 erros) | 2030 / 2999, 100% |
| A login | 158 / 232 | 366 / 661 | 723 / 1246 | 97,7% ok | 1576 / 2807, 100% |
| B /assinatura | 70 / 129 | 187 / 393 | 371 / 740 | 800 / 1852 | 856 / 1846 |
| C checkout | 94 / 99 | 223 / 252 | 435 / 470 | 99% (1 erro) | 820 / 950, 100% |
| D webhook | 26 / 31 | 60 / 76 | 123 / 206 | 249 / 399 | 100% |
| E ativação do trial | 32 / 38 | 80 / 100 | 176 / 226 | 321 / 441 | 100% |
| F painel | 56 / 112 | 115 / 182 | 216 / 510 | 456 / 1001 | 577 / 1656 |
| G/H alunos | 13 / 20 | 34 / 61 | 55 / 139 | 103 / 268 | 100% |
| I aulas e planos | 20 / 30 | 58 / 94 | 99 / 219 | 199 / 474 | 100% |
| J financeiro | 21 / 40 | 54 / 138 | 106 / 223 | 234 / 599 | 100% |
| K arquivos privados | 85 / 113 | 199 / 258 | 317 / 406 | 625 / 1052 | 100% |
| L exportação | 136 / 193 | 326 / 579 | 638 / 1135 | **89% ok** (32 erros) | 857 / 1215, 100% |
| M bloqueado (SELECT/INSERT/RPC/Storage) | 100% negado | 100% | 100% | 100% | 100% |
| N recurso compartilhado | 14 / 24 | 36 / 55 | 75 / 167 | 140 / 191 | 100% |
| Pico de conexões Postgres | 41 | 52 | 76 | **95** (de 100) | 53 |

**Falha real (infraestrutura do teste):**
- *Causa:* o GoTrue local não tinha limite de pool e chegou a 62 conexões. Somadas às do Storage (21) e do PostgREST (11), esgotaram o `max_connections=100` (`FATAL: too many clients`).
- *Efeito:* cadastros falharam com 500. A exportação e o checkout fecharam por segurança, porque `getUser` falhou, e devolveram `DATA_EXPORT_AUTH_REQUIRED` e `CHECKOUT_UNAVAILABLE`.
- *Correção no ambiente:* `GOTRUE_DB_MAX_POOL_SIZE=20`, como o Supabase hospedado limita o pool do Auth. Depois: 100% e pico de 53 conexões.
- *Código da Bloom:* nenhuma alteração.

### Etapa 4 — concorrência financeira (27/27 verificações; componentes reais + AbacatePay mock)
- **Checkouts:** 100 simultâneos geram 100 únicos, nenhum alheio, 100 criados no provedor. p95 1,3 s.
- **Webhooks:** 100 simultâneos dão 100 trials; gate `trial` para todos.
- **Mesmo evento 5× ao mesmo tempo (20 professores):** 1 linha e 1 evento por professor.
- **Fora de ordem:** um `trial_started` antigo não rebaixa uma assinatura paga. Um `cancelled` é sempre aplicado, mesmo atrasado, por projeto, porque o cancelamento é terminal na AbacatePay.
- **Webhook atrasado 5 s:** o professor segue em trial durante a espera e vira `ok` quando o evento chega.
- **Mesmo professor clicando 10× ao mesmo tempo e depois 10× em sequência:** 1 checkout no provedor, a mesma URL em todos os cliques, 1 linha.
- **Provedor 429/500:** erro `CHECKOUT_PROVIDER_ERROR`, reserva liberada, nova tentativa imediata funciona.
- **Latência do provedor 1/3/5/10 s:** funciona (tempo ≈ latência).
- **Latência de 20 s:** o timeout de 15 s dispara e a nova tentativa funciona. Fica 1 checkout órfão no provedor, nunca registrado nem mostrado ao professor.
- **Leitura da assinatura falha (500) ou lenta (12 s, timeout de 10 s) durante o webhook:** 502, sem acesso concedido; a reentrega ativa.
- **Navegador fecha no meio do checkout:** ao reabrir, reusa o checkout pendente, sem segundo checkout.
- **PostgREST fora do ar:** checkout responde `CHECKOUT_UNAVAILABLE`; webhook responde 500 e a reentrega ativa.
- **Reentrega da AbacatePay e clique manual ao mesmo tempo:** 1 linha; o clique recebe `CHECKOUT_ALREADY_SUBSCRIBED`.
- **Evento de A, assinatura falsa ou sem segredo:** 401, e B continua bloqueado.

### Etapa 5 — segurança no estado #236/#238 (real)

| Estado | gate | SELECT | INSERT | UPDATE/DELETE | RPC protegida | Upload |
|---|---|---|---|---|---|---|
| trial | trial | ok | ok | ok | ok | ok |
| pago | ok | ok | ok | ok | ok | ok |
| Pro manual | ok | ok | ok | ok | ok | ok |
| trial expirado | subscription_required | 0 linhas | 42501 | 0 linhas | 42501 | negado |
| sem assinatura | subscription_required | 0 linhas | 42501 | 0 linhas | 42501 | negado |

- **Autopromoção:** o professor bloqueado tentou se dar Pro, ficar isento, inserir uma assinatura, mudar `billing_settings` e chamar `billing_apply_event`. Nada mudou.
- **JWT adulterado** (`sub` trocado): recusado pelo REST (401) e pelo backend.
- **Sessões simultâneas:** duas sessões do mesmo professor funcionam juntas, e sair de uma não derruba a outra.
- **Clientes compartilhados no backend:** 200 consultas de status intercaladas de 100 professores, sem mistura de sessão entre eles.

### Etapa 6 — uso normal: 100 professores Pro durante 180 s (medido)
Mix: 30% painel, 20% alunos, 20% aulas, 10% financeiro, 10% biblioteca e 10% jogos, com pausa de 0,5–2 s entre ações.

**10.793 ações (60/s), 100% de sucesso**, p50 4–32 ms, p95 184–415 ms, máximo de cerca de 2,1 s. Nenhuma escrita divergente e nenhum vazamento.

Recursos: pico de 31 conexões. Postgres com 256 MiB e CPU baixa nas amostras do `docker stats`, que são instantâneas e indicativas.

### Etapa 8 — resiliência (6/6)
- **Supabase lento:** com +300 ms por chamada, o checkout leva 1,3 s; com +1 s, leva 4,1 s. São cerca de 4 idas sequenciais ao Supabase, sem erro.
- **Pico de requisições:** 300 /assinatura simultâneas dão 100% de sucesso, com p95 de 2,5 s.
- **Instância morta** (SIGKILL) com 20 checkouts em voo: o navegador recebe erro de rede. A nova tentativa imediata devolve `CHECKOUT_IN_PROGRESS` **até cerca de 45 s**, até a reserva expirar, e então funciona. Fica 1 linha por professor e 20 checkouts órfãos no provedor, que nunca chegam ao professor.
- **Webhook com o backend fora:** falha de rede; a reentrega ativa o trial.
- **Cold start após reinício:** 103 ms.

## Limitações e riscos que este teste não cobre
- Limites reais do Supabase hospedado: conexões por plano, pool do Auth e Supavisor, rate limit do Auth e do e-mail. O esgotamento visto aqui mostra que **as conexões são o primeiro gargalo**.
- SMTP: com confirmação de e-mail ligada, o SMTP padrão do Supabase limita os e-mails por hora. Esse limite não foi medido.
- Turnstile, latência de rede real, cold starts da Vercel e o transporte `_serverFn`.
- AbacatePay real: só o mock foi exercitado.

## Como rodar (local)
1. `node tests/load/keys.mjs > <scratch>/load.env`.
2. `docker compose -p bloom-load -f tests/load/docker-compose.yml --env-file <scratch>/load.env up -d`, depois `bash tests/load/apply.sh`.
3. `npx vite build --config tests/load/vite.backend.config.ts` e `bash tests/load/services.sh start`, com o env carregado.
4. Os scripts:
   - `node tests/load/launch.mjs 100 3000 L`
   - `node tests/load/levels.mjs 10,25,50,100 3`
   - `node tests/load/finance.mjs 100`
   - `LOAD_RUN_ID=<run do levels> node tests/load/usage.mjs 100 180`
   - `node tests/load/resilience.mjs`

O driver recusa alvos que não sejam `127.0.0.1`/`localhost`, e o backend bloqueia qualquer host real da AbacatePay.
