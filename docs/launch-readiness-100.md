# Preparação para 100 professores simultâneos (10/12/2026)

Continuação do teste de carga (`docs/load-test-100.md`, PR #239). Tudo rodou em ambiente local e descartável: sem produção, sem cobrança real, sem alterar Vercel ou Supabase. **Resultados locais não comprovam a capacidade de produção.**

## 1. Checkout interrompido (reserva de 45 s)
- **Por que a reserva não foi reduzida:** `billing_register_claimed_checkout` grava o checkout criado **mesmo se a reserva já venceu**, para nunca deixar um checkout pago sem registro. Uma reserva menor que o tempo máximo de criação (timeout de 15 s na AbacatePay mais o registro) permitiria que duas tentativas devolvessem duas URLs pagáveis ao mesmo professor. Os 45 s e toda a regra de idempotência ficaram iguais.
- **O que mudou:** quando `/assinatura` recebe `CHECKOUT_IN_PROGRESS`, mostra "Estamos concluindo uma tentativa anterior… tentaremos de novo automaticamente (até 1 minuto)" e repete o mesmo clique a cada 5 s por até 60 s (`shouldRetryBusyCheckout`).
  - É seguro porque o banco só reusa o checkout registrado ou cria um.
  - Se ainda estiver ocupado ao fim dos 60 s, a mensagem diz para aguardar cerca de 1 minuto e garante que nada será cobrado em dobro.
- **Teste 8.3:** a instância morreu com 20 checkouts em voo e os 20 professores recuperaram com a nova tentativa automática. A espera máxima foi de 45,7 s, com 1 linha por professor.

## 2. Webhook AbacatePay (`cancelPolicy`)
Documentação oficial (docs.abacatepay.com, eventos de assinatura):
- `cancelPolicy` aceita só `NOW` (encerra agora) e `NEXT_CYCLE` (acesso até o fim do ciclo pago).
- A AbacatePay reenvia em caso de 5xx, 408, 429 e timeout: 7 tentativas em cerca de 18 h, sempre com o mesmo id de evento.
- Não reenvia em 400, 401 e 404.

Correção (`src/lib/billing/cancel-policy.ts`):
- **Valores documentados:** aceitos sem diferenciar maiúsculas de minúsculas.
- **`subscription.cancelled` com valor não documentado:** classificado como `unsupported`. Nada é lido nem aplicado, a resposta é **503** (a AbacatePay reenvia enquanto o suporte é adicionado) e o log traz só o id do evento e o motivo.
- **Outros eventos:** um valor desconhecido é descartado e o evento segue normalmente.
- **Reconciliação:** o mesmo caso vira o alerta crítico `unknown_cancel_policy`, nunca uma correção.

Garantias:
- Eventos sem relevância para a Bloom continuam com 200 `ignored`, sem alterar nada.
- Falhas transitórias continuam com 5xx; a idempotência pelo id do evento se mantém.

**Teste 4.13:**
- Com valor desconhecido: 503 na primeira entrega e na reentrega, assinatura e acesso inalterados, nenhum evento gravado.
- Depois, com `next_cycle`: 200 e cancelamento aplicado.

## 3. Conexões com o Supabase (auditoria)
- **Conexões diretas:** a aplicação não abre nenhuma conexão direta com o Postgres. Todo acesso é HTTPS via `supabase-js` para PostgREST, Auth e Storage.
- **Efeito na Vercel:** o número de conexões ao banco não cresce com o número de instâncias, porque quem abre as conexões são os pools gerenciados pelo próprio Supabase. A aplicação não precisa de pool próprio.
- **Clientes por usuário:** criados por requisição, com o bearer do professor, `persistSession: false` e sem atualização automática de token. Nenhum compartilhamento de sessão (teste 5.5: 200 chamadas intercaladas de 100 professores, nenhuma divergência).
- **Clientes service-role:** reaproveitados por instância (#237). Não carregam sessão de usuário.
- **Cliente do navegador** (`src/lib/supabase.ts`): nunca é importado por código de servidor.
- **Vazamento:** nenhum. Clientes `supabase-js` não seguram sockets próprios (usam o `fetch` com keep-alive) e o servidor não abre canais realtime.
- **Supabase hospedado:** o esgotamento visto no GoTrue local veio de um pool sem limite. No hospedado, Auth, PostgREST e Storage têm pools dimensionados pelo Supabase.
  - O limite total por compute é: Nano/Micro 60, Small 90, Medium 120 conexões. O pooler aceita 200, 400 e 600 clientes, respectivamente.
  - O mesmo tipo de gargalo pode acontecer se esses pools somados se aproximarem do limite do compute.
- **Rate limit:** `getUser` no servidor é GET `/auth/v1/user`, que **não** tem limite por IP. No código do Supabase Auth, o limite vale só para PUT `/user`. Os IPs compartilhados da Vercel não esgotam esse limite.

## 4. Cadastro e e-mail
- **Confirmação por e-mail:** a Bloom depende dela. Depois do `signUp` a tela sempre vai para "confirme seu e-mail", e reenvio e recuperação de senha também mandam e-mail.
- **SMTP padrão do Supabase** (docs oficiais): só entrega para endereços da equipe da organização ("Email address not authorized" para os demais) e envia 2 e-mails por hora. Sem SMTP próprio o cadastro público não funciona.
- **SMTP próprio:** ativado pelo painel, o limite passa a 30 e-mails por hora. É configurável em Authentication → Rate Limits. Com 100 cadastros na mesma hora, cerca de 70 recebem 429 (`over_email_send_rate_limit`), e a interface mostra "muitas tentativas, aguarde".
- **Limites por IP do Auth:** cadastro, recuperação e reenvio somam 30 requisições a cada 5 minutos, com rajada de 30. Login e refresh (`/token`) têm 150 a cada 5 minutos. Professores em redes diferentes não esbarram nisso; um evento presencial com todos no mesmo Wi-Fi esbarra.
- **Por usuário:** 60 s entre pedidos de confirmação ou de recuperação para o mesmo usuário.

## 5. Nova rodada de testes (local)

| Métrica | 10 | 50 | 100 |
|---|---|---|---|
| Erros (todas as operações A–N) | 0 | 0 | 0 |
| p95 do cadastro (ms) | 410 | 1727 | 3399 |
| p95 do checkout (ms) | 132 | 574 | 1035 |
| p95 do webhook (ms) | 44 | 219 | 552 |
| p95 do painel (ms) | 169 | 832 | 1596 |
| p95 da exportação (ms) | 281 | 938 | 1495 |
| Timeouts | 0 | 0 | 0 |
| Pico de conexões Postgres | 41 | 53 | 53 |
| Vazamentos | 0 | 0 | 0 |

- **Financeiro e concorrência:** 28/28.
- **Resiliência:** 6/6. Checkout com o Supabase +1 s em 4,1 s; pico de 300 requisições com p95 de 2,0 s; reentrega com o backend fora do ar ativa o trial.
- **Integridade das assinaturas:** 100 checkouts únicos, nenhum duplicado ou alheio; 100 trials confirmados.

### Comparação com o PR #239 (mesma stack local)

| 100 professores | #239 antes do limite de pool | #239 depois | esta rodada |
|---|---|---|---|
| Cadastro | 71% ok (87 erros) | p95 3,0 s, 100% | p95 3,4 s, 100% |
| Checkout | 99% (1 erro) | p95 0,95 s, 100% | p95 1,0 s, 100% |
| Exportação | 89% ok (32 erros) | p95 1,2 s, 100% | p95 1,5 s, 100% |
| Pico de conexões | 95 de 100 | 53 | 53 |
| Instância morta com 20 checkouts | o navegador recebia `CHECKOUT_IN_PROGRESS` por até cerca de 45 s e precisava clicar de novo | — | 20 de 20 recuperados sozinhos (espera máxima de 45,7 s), 1 linha por professor |

As diferenças de p95 (de 0,1 a 0,4 s) estão dentro da variação entre rodadas da mesma máquina; não houve regressão nem erro novo.

### Correções validadas
- **Checkout interrompido** (cenário 8.3 de `resilience.mjs`, que repete a nova tentativa automática da página, a cada 5 s por até 60 s): 20 de 20 professores receberam o checkout sem clicar de novo. Foram 40 checkouts no provedor (20 órfãos da instância morta, que nunca chegam ao professor) e 1 linha por professor.
- **`cancelPolicy` desconhecido** (cenário 4.13 de `finance.mjs`): o webhook responde 503, nada é lido nem aplicado e a assinatura continua como estava. NOW e NEXT_CYCLE continuam funcionando.
- Testes unitários: `abacatepay-webhook`, `billing-reconcile` e `pro-checkout-page` passaram (72 + 66 testes); `tsc` sem erros.
