# Conciliação AbacatePay ↔ Bloom

Rotina que compara as assinaturas da Bloom com o que a AbacatePay informa e recupera webhooks
perdidos. Ela **chega desligada**: nada roda até as variáveis abaixo e o agendamento existirem.

SQL: `docs/migrations/20261215120000_billing_reconciliation_{manual,verify,rollback}.sql`.
Código: `src/lib/billing/reconcile.ts` (decisões puras), `reconcile.server.ts` (execução e
endpoint), `reconcile-admin.server.ts` + `reconcile.functions.ts` (ações administrativas).

## Como funciona

1. **Trava de execução.** `billing_reconcile_begin` garante uma execução por ambiente
   (produção/sandbox). Uma segunda chamada simultânea sai sem fazer nada (`busy`). A reserva vale
   10 min: se a execução cair, a próxima assume.
2. **Varredura do banco** (`billing_reconcile_scan`). Levanta pendências que não dependem do
   gateway:
   - duplicatas cujo cancelamento falhou;
   - cobranças em duplicata (reembolso necessário);
   - eventos sem checkout há mais de 1 h;
   - eventos recusados por ambiente ou assinatura divergente.
3. **Candidatos** (`billing_reconcile_candidates`, lote de 100, as verificadas há mais tempo
   primeiro):
   - assinaturas em teste, ativas, em carência ou duplicadas;
   - assinaturas canceladas há menos de 45 dias;
   - checkouts pendentes de 10 min a 7 dias.
4. **Consulta ao gateway** com a chave da Bloom:
   - `GET /v2/subscriptions/get?id=` para quem já tem `subs_`;
   - para checkouts pendentes, `GET /v2/subscriptions/list?checkoutId=` e depois
     `GET /v2/subscriptions/checkouts/get?id=`.
5. **Correção.** O fato confirmado vira um evento sintético com id determinístico
   (`reconcile:<tipo>:<subs>:<data>`), enviado ao mesmo `billing_apply_event` do webhook. Valem
   as mesmas regras: cancelada nunca é reativada, evento fora de ordem é ignorado, segunda
   assinatura vira `duplicate`, R$ 0 nunca ativa e sandbox nunca concede Pro. Repetir a correção
   (outra execução, ou o webhook real chegando depois) não muda nada.

### O que é corrigido automaticamente (modo `apply`)

| Situação | Evidência exigida do gateway | Correção |
| --- | --- | --- |
| Checkout pendente pago | assinatura `ACTIVE` + checkout `PAID` com `paidAmount` > 0 + ciclo atual | `subscription.completed` |
| Teste grátis sem webhook | checkout registrado com teste + `ACTIVE` + checkout `PAID` + `trialEndsAt` futuro | `subscription.trial_started` |
| Cancelamento sem webhook | assinatura `CANCELLED` | `subscription.cancelled` (só reduz acesso) |
| Duplicata ainda ativa | linha já marcada `duplicate` com cancelamento pendente ou que falhou | cancelamento da **duplicata** (regra já aprovada) |

Sem os campos de ciclo, que a documentação da AbacatePay não garante no schema, **nada é
concedido**: o caso vira pendência para o administrador.

**Renovações e o 1º pagamento após o teste grátis nunca são concedidos pela conciliação.** O
`GET /v2/subscriptions/get` não traz nenhum dado de cobrança (status, valor, tentativas):
`currentPeriodStart`/`currentPeriodEnd`/`nextChargeAt` são datas fora do schema da resposta, e
a assinatura fica `ACTIVE` também durante as retentativas de uma cobrança recusada. Um período
novo no gateway vira só a pendência `gateway_period_without_payment_proof` (resultado
`payment_unconfirmed`). O acesso volta pelo webhook assinado (`subscription.renewed` com
`payment.status = APPROVED`), inclusive pelo **Reenviar** de uma entrega que falhou, no dashboard
da AbacatePay (Webhooks → logs).

### O que nunca é feito

- Reembolso.
- Cancelar uma assinatura legítima.
- Reativar uma assinatura cancelada.
- Usar dados vindos do navegador.
- Misturar sandbox e produção.

## Configuração (Vercel → Settings → Environment Variables)

Reaproveita as variáveis do webhook: `ABACATEPAY_API_KEY`, `ABACATEPAY_WEBHOOK_SECRET`,
`SUPABASE_SERVICE_ROLE_KEY`, URL do Supabase e, em produção, `ABACATEPAY_ALLOW_PRODUCTION`.

| Variável | Valor | Efeito |
| --- | --- | --- |
| `BILLING_RECONCILE_ENABLED` | `true` | liga a rotina (padrão: desligada → 503) |
| `BILLING_RECONCILE_MODE` | `report` (padrão) ou `apply` | `report` só registra pendências com a correção proposta; `apply` corrige |
| `CRON_SECRET` | 32+ caracteres aleatórios | a Vercel envia `Authorization: Bearer <CRON_SECRET>` nas chamadas do cron |
| `BILLING_RECONCILE_BATCH` | opcional, padrão 100 (máx. 500) | assinaturas por execução |

O ambiente segue a chave da API: `abc_dev_` concilia só o Modo Teste. `abc_prod_` concilia só
produção, e apenas com `ABACATEPAY_ALLOW_PRODUCTION=true` no ambiente Production da Vercel.

Recomendação: aplicar a migration, rodar em `report` por alguns dias, revisar as pendências e só
então mudar para `apply`.

### Agendamento (não incluído neste PR; ativar manualmente)

**Vercel Cron**, gratuito; no plano Hobby, 1 execução por dia. Crie `vercel.json` na raiz:

```json
{
  "crons": [{ "path": "/api/cron/billing-reconcile", "schedule": "17 9 * * *" }]
}
```

Uma execução diária basta, porque a AbacatePay já reenvia webhooks por cerca de 18 h. No plano
Pro dá para usar `17 */6 * * *`. Sem `vercel.json` o endpoint existe, mas ninguém o chama.

**Alternativa:** pg_cron + pg_net no Supabase, chamando o mesmo endpoint com o header
`Authorization`. Guarde o segredo no Vault, nunca em texto no SQL.

**Teste manual** (sandbox, depois de configurar):

```bash
curl -H "Authorization: Bearer $CRON_SECRET" https://<domínio>/api/cron/billing-reconcile
```

A resposta traz só contagens (`status`, `mode`, `checked`, `corrected`, `proposed`, `alerts`,
`errors`, `runId`).

## Consultar pendências (SQL Editor, somente leitura)

```sql
-- pendências abertas
select kind, severity, dedupe_key, teacher_id, provider_subscription_id, event_id,
       details, occurrences, first_seen_at, last_seen_at
  from public.billing_alerts
 where resolved_at is null
 order by severity, last_seen_at desc;

-- últimas execuções (status ok / partial / failed / expired)
select * from public.billing_reconcile_runs order by started_at desc limit 20;

-- conciliação parada: nenhuma execução ok nas últimas 48 h
select max(finished_at) from public.billing_reconcile_runs where status = 'ok';

-- assinaturas com leitura do gateway falhando seguidamente
select * from public.billing_reconcile_checks where consecutive_errors >= 3;
```

| `kind` | Significado | O que fazer |
| --- | --- | --- |
| `lost_webhook` | a conciliação encontrou um fato sem webhook (`details.outcome`: aplicado ou `proposed` no modo report) | conferir no painel da AbacatePay; em `report`, decidir se liga o `apply` |
| `divergence` | gateway e banco discordam (`details.reason`), ex. `active_at_gateway_cancelled_in_bloom` (possível cobrança indevida), `overdue_payment`, `unconfirmed_subscription` | investigar no painel; fecha sozinha quando a divergência some numa consulta posterior |
| `reconcile_failure` | execução parcial ou com falha (API ou banco) | olhar os logs da Vercel; fecha sozinha na próxima execução limpa |
| `duplicate_cancel_failed` | duplicata que não foi cancelada | cancelar no painel da AbacatePay e resolver |
| `refund_required` | cobrança em assinatura duplicada | reembolsar **manualmente** no painel e resolver |
| `unmatched_event` | webhook de checkout que a Bloom não registrou | ver abaixo |

## Resolver pendências

Somente super_admin, pelo servidor. As server functions em `src/lib/billing/reconcile.functions.ts`
são para uma futura tela de admin:

- `listBillingAlerts()` lista as pendências abertas.
- `resolveBillingAlert({ alertId, note })` resolve uma pendência; a nota é obrigatória e auditada.
- `reprocessBillingEvent({ eventId, note })` reprocessa um evento `unknown_checkout` com os
  parâmetros guardados da entrega original. É idempotente: em qualquer outro estado devolve
  `not_reprocessable`.
- `runBillingReconciliation()` roda a conciliação agora, com a mesma chave, modo e ambiente do
  cron, e a execução é auditada.

O banco confere `has_role(admin, 'super_admin')` de novo e grava tudo em
`public.billing_admin_actions`. Pelo SQL Editor, use o seu próprio id de usuário super_admin:

```sql
select public.billing_admin_resolve_alert('<alert_id>', '<seu_user_id>', 'Reembolso feito no painel em 07/12');
select public.billing_admin_reprocess_event('<event_id>', '<seu_user_id>', 'checkout registrado manualmente');
```

**Eventos que falharam no webhook (resposta 5xx):** não ficam gravados, porque a aplicação é
atômica. Eles voltam por três caminhos:

- o reenvio automático da AbacatePay (cerca de 18 h);
- o reenvio manual no painel da AbacatePay;
- a própria conciliação, que lê o estado atual no gateway.

## Rollback

Desligue `BILLING_RECONCILE_ENABLED` e remova o cron. Depois, se quiser remover os objetos, rode
`20261215120000_billing_reconciliation_rollback.sql`. Assinaturas e eventos ficam intactos; as
pendências e a auditoria são apagadas, então exporte antes se precisar delas.
