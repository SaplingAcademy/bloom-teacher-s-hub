# Pix Automático na Bloom: o que existe, como testar e a troca cartão → Pix no teste grátis

Auditoria feita em 10/12/2026 sobre o código e a documentação oficial da AbacatePay (API v2,
docs.abacatepay.com: "Pix Automático", "Assinaturas", "Modo Teste", "Mudar plano",
"Cancelar assinatura", "Webhooks de assinatura", "Portal do cliente").

## 1. Qual Pix a Bloom usa

**Pix Automático**, não Pix comum. O checkout de assinatura é criado com `methods: ["PIX"]` no
produto mensal próprio de R$ 78,80 (`BLOOM_PRO_PRODUCTION_PRODUCT_IDS.PIX`). O webhook trata
`subscription.completed`, `renewed`, `payment_failed` (carência de 5 dias só no Pix) e `cancelled`
(inclusive `cancelledDueTo: "pix_automatic_authorization_refused"`, a autorização revogada no banco).
Não há cobrança Pix avulsa (QR Code comum) para o Bloom Pro.

Situação no código antes desta mudança:

- Assinaturas novas são **só no cartão** desde o teste grátis de 4 dias (`NEW_SUBSCRIPTION_METHOD`).
  `startProCheckout` recusa `PIX` com `CHECKOUT_INVALID_METHOD`. Isso continua igual.
- Assinantes Pix antigos continuam renovando pelo webhook.

O que a AbacatePay diz sobre o Pix Automático:

- A pessoa autoriza **uma vez** no app do banco (QR Code válido por 1 hora). **A autorização já paga
  a 1ª cobrança**, e depois cada ciclo é debitado automaticamente (`subscription.renewed`).
- **Não tem teste grátis**, cupom nem `retryPolicy`. `change-plan` só aceita produtos de mesmo valor.
- Recusa do banco gera `subscription.payment_failed` (com `rejectCode`) e a assinatura continua
  ACTIVE. Autorização revogada gera `subscription.cancelled`.
- **Liberação conta a conta:** "O Pix Automático é liberado conta a conta. Para usar, fale com o
  suporte em ajuda@abacatepay.com. A liberação vale para a produção e para o Modo Teste."
  Sem a liberação, a API recusa `PIX` com "PIX Automático is not available for this store".

## 2. Como testar no Modo Teste (sem cobrança real)

1. Pedir a liberação do Pix Automático à AbacatePay (ajuda@abacatepay.com). É preciso também para o
   Modo Teste.
2. No painel em **Modo Teste**, criar um produto mensal de **R$ 78,80** (`cycle: MONTHLY`, sem
   `trialDays`). O id dele vai em `ABACATEPAY_PIX_PRODUCT_ID`, que precisa ser diferente dos produtos
   de cartão.
3. Num ambiente de **Preview** (nunca Production), configurar:
   `ABACATEPAY_API_KEY=abc_dev_…`, `ABACATEPAY_PIX_PRODUCT_ID`, `ABACATEPAY_CARD_PRODUCT_ID`,
   `ABACATEPAY_CARD_TRIAL_PRODUCT_ID`, `BILLING_CHECKOUT_ENABLED=true`,
   `BILLING_CHECKOUT_TESTER_IDS=<seu id>` e, para a troca, `BILLING_PIX_SWITCH_ENABLED=true`.
   No webhook do Modo Teste, apontar para `/api/webhooks/abacatepay` com o segredo do
   ambiente.
4. Aplicar no banco de teste `docs/migrations/20261222120000_billing_pix_switch_manual.sql` e
   conferir com o `_verify.sql`.
5. Assinar com o cartão de teste `4242 4242 4242 4242` (teste grátis de 4 dias). Para chegar ao
   último dia sem esperar, crie o produto de teste com `trialDays` menor ou ajuste
   `trial_ends_at` só no banco de teste. O lembrete do último dia usa a mesma regra da pílula do
   teste no cabeçalho: só aparece para um teste de produção (no Modo Teste, confira a pergunta e a
   troca em /assinatura).
6. Em /assinatura, responda "Prefiro Pix Automático" e clique em **Mudar para Pix agora** (ou em
   **Alterar forma de pagamento**). Depois clique em **Continuar para o Pix**. No
   checkout do Modo Teste, o botão **"Simular Pagamento"** aprova a autorização e a 1ª cobrança.
7. Conferir o resultado:
   - o webhook responde `switch_confirmed`;
   - `billing_subscriptions`: Pix `active` e cartão com `superseded_by`;
   - em seguida chega `subscription.cancelled` do cartão e ele fica `cancelled`;
   - `billing_method_switches.cancel_status = 'cancelled'`;
   - o Pro continua liberado o tempo todo.
8. Para testar falhas:
   - fechar o checkout sem pagar: nada muda e o cartão continua no teste;
   - cartões de teste recusados (final 0002, 0069, 0127) no teste grátis;
   - cancelar no Bloom;
   - para renovação e recusa do Pix, usar o painel do Modo Teste ou os eventos simulados dos testes
     automáticos.

Os testes automáticos cobrem os mesmos cenários sem chamar a AbacatePay:

- `tests/sql/billing_pix_switch.run.sh` (Postgres descartável com a cadeia real de migrations);
- `tests/payment-switch.test.ts` (servidor e regras);
- `tests/abacatepay-webhook.test.ts` (cancelamento do cartão no webhook);
- `tests/pro-checkout-page.test.tsx` (tela).

## 3. A troca cartão → Pix durante o teste grátis

**A AbacatePay não troca a forma de pagamento de uma assinatura.** Não existe endpoint para isso:
`change-plan` só troca produtos e o portal do cliente só troca o cartão. Por isso a troca é
**criar uma assinatura Pix nova e cancelar a do cartão**. Não há teste grátis no Pix, então
**os dias restantes do teste não são preservados**: a autorização paga R$ 78,80 na hora e o ciclo
mensal começa nesse dia. Também nunca há um segundo teste grátis, porque o checkout da troca é
sempre sem teste.

### Fluxo seguro implementado (atrás de `BILLING_PIX_SWITCH_ENABLED`, desligado por padrão)

1. **Pedido.** A troca é opcional e antecipada: aparece em /assinatura como "Mudar para Pix agora"
   (para quem respondeu que prefere Pix) ou "Alterar forma de pagamento". O servidor
   (`startPixSwitch`) e depois o banco (`billing_claim_method_switch`, com a mesma trava por
   professor do checkout único) só aceitam quando:
   - a assinatura viva é um teste de cartão confirmado pelo webhook;
   - nada foi cobrado (`activated_at` nulo);
   - não há cancelamento pedido;
   - não há outra assinatura viva;
   - faltam **mais de 24 horas** para a 1ª cobrança (`nextChargeAt`, ou o fim do teste).

   Cliques repetidos reaproveitam o mesmo checkout Pix (30 min) e pedidos simultâneos criam um só.
2. **O cartão não é tocado.** Se o professor não autorizar o Pix, recusar ou deixar o QR Code
   expirar, nada muda: o teste continua e a cobrança do cartão segue agendada. O professor nunca
   precisa abrir o app para evitar uma cobrança, porque não fazer nada mantém o cartão.
3. **Confirmação só pelo webhook verificado.** Quando a AbacatePay confirma a 1ª cobrança Pix paga
   (`subscription.completed`), o banco só confirma a troca (`switch_confirmed`) se o cartão ainda
   está no teste, sem cobrança, não substituído e antes do fim do teste. Nesse caso:
   - o Pix vira a assinatura legítima;
   - o cartão é marcado como substituído (`superseded_by`);
   - o handler cancela o **cartão** na AbacatePay. Cancelar no teste não cobra nada.

   Se o cancelamento falhar, o handler responde 502 e a AbacatePay reenvia (nova tentativa); depois
   de 3 falhas, a troca fica com `admin_action_required`. O status do cartão só vira `cancelled` com
   o webhook `subscription.cancelled`.
4. **Sem cobrança dupla silenciosa.** Há três casos de proteção:
   - O Pix é confirmado tarde demais (cartão já cobrado ou teste encerrado): segue a regra de
     duplicata que já existe. Fica sem acesso, é cancelado na AbacatePay e a cobrança Pix recebe
     `refund_status = 'required'`.
   - O cartão substituído é cobrado mesmo assim: `superseded_charged`. Ele nunca vira uma segunda
     assinatura ativa, o reembolso fica marcado para decisão administrativa e o cancelamento volta
     para a fila.
   - Reembolso nunca é automático.
5. **Acesso preservado.** Durante toda a transição há uma assinatura com acesso: o teste do cartão
   até a confirmação, e depois o Pix pago.

### Preferência antecipada e lembrete no último dia

- **Dias 1 a 3:** /assinatura pergunta uma vez "Como você prefere pagar sua assinatura depois do
  teste grátis?", com as opções "Continuar no cartão" e "Prefiro Pix Automático".
  - A resposta fica em `public.teacher_payment_preferences` (uma linha por professor, gravada pelo
    próprio professor sob RLS e protegida pelo bloqueio de gravações). Pode ser alterada em
    /assinatura.
  - **É só uma preferência:** não abre checkout, não cancela o cartão, não cobra nada e não muda o
    acesso.
  - Quem prefere Pix vê, enquanto a troca é segura, a opção "Mudar para Pix agora", com a explicação
    de que o Pix cobra na autorização e encerra os dias restantes do teste, e o prazo final.
- **Dia 4/4:** ao entrar na Bloom aparece um lembrete discreto, dispensável e mostrado no máximo uma
  vez por sessão (um novo login mostra de novo). O texto depende da preferência:
  - cartão: "continuará no cartão cadastrado";
  - Pix: só oferece "Mudar para Pix" se o servidor ainda disser que a troca é segura; senão, explica
    que a cobrança será no cartão;
  - sem resposta: a cobrança segue no cartão, salvo uma troca já concluída.

  Não aparece para quem tem assinatura paga, Pro manual, super_admin ou teste encerrado. As datas vêm
  do teste confirmado pelo webhook.

**Limitação do último dia.** Com o teste de 4 dias e a margem de segurança de 24 horas, o dia 4 é
exatamente o período de 24 horas antes da cobrança. Por isso a troca **já está fechada durante todo
o dia 4**, e o lembrete de quem prefere Pix explica isso, sem oferecer uma ação impossível. A troca
precisa ser feita até o fim do dia 3: a tela mostra esse prazo a quem escolhe Pix.

Essa margem não foi reduzida. A AbacatePay não oferece forma de adiar ou suspender a cobrança agendada
do cartão: a única forma de evitá-la é cancelar a assinatura do cartão. Isso só é seguro depois da
confirmação do Pix, que depende da autorização no banco (QR Code válido por 1 hora) e do webhook.
Reduzir a margem aumentaria o risco de o cartão ser cobrado antes do cancelamento (cobrança dupla,
com reembolso manual). Se o dono quiser trocar no dia 4, a decisão é reduzir
`billing_pix_switch_min_hours()` (e a constante espelhada em `payment-switch.ts`), aceitando esse
risco.

### O que a tela promete (e o que não promete)

- Salvar a preferência por Pix não suspende a cobrança no cartão, e a tela diz isso.
- A janela de confirmação diz que o Pix é pago na autorização e que os dias de teste não são
  mantidos. Diz também que o cartão só é cancelado depois da confirmação do Pix e que, sem
  autorização, a cobrança do cartão continua prevista para a data mostrada.
- A menos de 24 horas da cobrança, ou com a troca desligada no servidor, **não aparece nenhum botão
  de troca**, só a explicação e a data da cobrança.

### Para ligar em produção (decisão do dono)

1. Ter a liberação do Pix Automático na conta (ajuda@abacatepay.com).
2. Validar o fluxo inteiro no Modo Teste (seção 2).
3. Aplicar a migration manualmente (SQL Editor) e conferir o `_verify.sql`.
4. Definir `BILLING_PIX_SWITCH_ENABLED=true`. Por enquanto a troca só vale para quem já passa pelo
   portão do checkout (`BILLING_CHECKOUT_PUBLIC`/testers).

Consulta administrativa (somente leitura):

```sql
select * from public.billing_method_switches where admin_action_required order by requested_at;
```

Rollback: `docs/migrations/20261222120000_billing_pix_switch_rollback.sql`. Ele recusa enquanto
houver troca em andamento.
