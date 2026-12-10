# Checkout AbacatePay: latência e medições

## Fluxo do clique ao redirecionamento

1. Clique (`ProCheckoutPage`): o botão entra na hora em "Preparando seu pagamento seguro..." e uma
   trava síncrona (`useRef`) impede uma segunda requisição mesmo num duplo clique. O limite no
   navegador é de 25 s (`withCheckoutTimeout`); depois disso aparece uma mensagem clara e é possível
   tentar de novo, com segurança, porque o servidor reaproveita o checkout pendente.
2. Server function `startProCheckout` → `abacatepay-checkout.server.ts`.

| Etapa | Antes | Depois |
| --- | --- | --- |
| Sessão (`auth.getUser`) + `has_role` | 2 idas e voltas, uma após a outra | 1 (em paralelo; `has_role` vai com o mesmo bearer, verificado pelo PostgREST, e só vale para o usuário confirmado) |
| Aceite jurídico, acesso pago, assinatura atual, elegibilidade ao teste | 4 idas e voltas em sequência (só leitura) | 1 (as quatro leituras juntas; regras aplicadas na mesma ordem e precedência) |
| Reserva `billing_claim_checkout` (trava por professor) | 1 | 1 |
| AbacatePay `POST /subscriptions/create` | 1 | 1 |
| Registro do checkout antes do redirecionamento | 1 | 1 |
| Clientes Supabase | um cliente novo por chamada | um cliente service-role por instância |
| Clique concorrente (reserva ocupada) | nova tentativa a cada 500 ms | a cada 250 ms (mesma janela de ~6 s) |

`getBillingOverview` (carrega a página) também passou de 5 leituras em sequência para 1 rodada:
a assinatura atual é lida uma vez e reaproveitada nas regras.

## Medições

- Servidor: cada requisição registra `[billing] checkout timings {...}` nos logs da Vercel e envia o
  cabeçalho `Server-Timing` (auth, checks, claim, provider, register, total), com `cold`
  (primeira requisição da instância), `outcome` (created, reused, refused, failed) e
  `claimRetries`. Só durações: nenhum id, token, URL ou dado de cartão.
- Navegador: `[billing] checkout ready <ms>` / `checkout failed after <ms>` no console.
- Simulação reproduzível (sem rede, sem pagamento): `bun scripts/bench-checkout-latency.ts`
  (`BENCH_PROD=1` inclui a checagem de acesso pago de produção).

Para comparar em produção: filtrar os logs da Vercel por `checkout timings` e comparar `total`,
`provider` e `cold`.
