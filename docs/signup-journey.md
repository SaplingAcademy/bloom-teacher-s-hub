# Jornada de novos professores: plano → conta → termos → onboarding → checkout (10/12/2026)

Sem contratar planos maiores nem serviços pagos. Os resultados vêm de uma stack **local descartável** (Postgres, GoTrue, PostgREST, Storage e simulador da AbacatePay). É simulação: não comprova cobrança real nem desempenho da produção.

## 1. O que já existia e foi reaproveitado
- `/auth?next=` com lista permitida (`src/lib/post-auth-redirect.ts`): guarda `/assinatura?metodo=…` no aparelho por 24 h e o retoma depois do login, dos termos e do onboarding (`ResumeAfterAuth` em `_app`). Sobrevive ao Google OAuth, à confirmação por e-mail no mesmo navegador e ao fechamento da página.
- Ordem do `_app`: termos → onboarding → `my_access_gate`. Conta nova sem assinatura vai sempre para `/assinatura`, mesmo que o aparelho tenha perdido a escolha. A escolha nunca concede nada.
- Checkout: trava contra clique duplo, reserva por professor (`billing_claim_checkout`), reaproveitamento do checkout pendente por 30 min, nova tentativa automática em `CHECKOUT_IN_PROGRESS`, `/assinatura/retorno` relendo o acesso (3 s × 40) e webhook verificado.
- Paywall de leitura e escrita, exportação e exclusão de conta sem assinatura (PR #241), Pro manual e isenções: intocados.

## 2. O que mudou (só frontend e o tratamento de erro do servidor; sem SQL, sem migration)
- **"Começar" leva aos planos.** Os botões do topo, do menu móvel, do hero e do mosaico rolam até `#planos`. O cartão do plano abre `/auth?mode=signup&next=/assinatura?metodo=cartao` (`src/lib/billing/plan-choice.ts`).
- **Pix Automático desligado** (`PIX_AUTOMATICO_AVAILABLE = false`) até o PR #235. A landing continua só com o cartão, e `metodo=pix` não mostra plano. Preços e trial vêm das constantes existentes.
- **`/auth` mostra o plano escolhido** ("Bloom Pro no cartão, 4 dias grátis e depois R$ 89,00/mês"). No cadastro, uma dica diz que o Google entra na hora, sem e-mail de confirmação. O botão do Google já era o primeiro.
- **Envio único no `/auth`.** Uma trava síncrona impede que um clique duplo ou Enter duplo mande dois `signUp`, logins ou recuperações. Cada envio extra gastaria cota de e-mail e um token do Turnstile.
- **Falha temporária do Auth não pede login de novo.** Antes, qualquer erro do `getUser` no servidor virava `CHECKOUT_AUTH_REQUIRED` ("sua sessão expirou"). Agora rede, 429 e 5xx viram `CHECKOUT_AUTH_UNAVAILABLE` (`isTemporaryAuthFailure`), antes de reservar ou criar qualquer checkout. A página tenta de novo sozinha: no checkout a cada 5 s, por até 60 s; na visão da assinatura em 1, 2, 4 e 8 s. Antes, a visão da assinatura respondia "não disponível para a sua conta".

## 3. Carga: 10, 50 e 100 professores (`tests/load/journey.mjs`)
Distribuição por professor:
- metade cria a conta por e-mail, com aceite no cadastro;
- metade usa uma conta "Google", criada já confirmada pela API admin do GoTrue local, com aceite na primeira tela; o OAuth real não roda localmente;
- 10% fazem cadastro com clique duplo;
- 20% assinam em duas abas;
- 10% abandonam e voltam depois;
- 10% desistem e excluem a conta;
- 10% recebem o webhook 8 s depois;
- 10% das validações de sessão no início recebem 429 e outros 10% recebem 503, injetados no gateway.

| | 10 | 50 | 100 |
|---|---|---|---|
| Falhas na jornada | 0 | 0 | 0 |
| Contas duplicadas (clique duplo) | 0 | 0 | 0 |
| Duas abas → mesmo checkout | 2/2 | 10/10 | 20/20 |
| Mais de uma assinatura por professor | 0 | 0 | 0 |
| Auth 429/503 injetados → recuperados sem novo login | 2 falhas, 2 professores, 0 sem acesso | 10, 10, 0 | 20, 16, 0 |
| Abandono → mesmo checkout na volta | 1/1 | 5/5 | 10/10 |
| Bloqueado sem assinatura (leitura premium = 0, exportação ok) | 2/2 | 10/10 | 20/20 |
| Exclusão sem assinatura | 1/1 | 5/5 | 10/10 |
| Webhook atrasado liberado pela página de retorno | 1/1 | 5/5 | 10/10 |
| Acesso liberado após o pagamento | 9/9 | 45/45 | 90/90 |
| p95 cadastro por e-mail | 0,16 s | 1,2 s | 2,7 s |
| p95 login | 0,12 s | 1,0 s | 2,3 s |
| p95 até a URL do checkout (desde o início) | 1,5 s | 2,3 s | 6,3 s |
| p95 webhook | 0,03 s | 0,06 s | 0,4 s |
| Pico de conexões no Postgres | 15 | 33 | 33 |

Os erros que aparecem nas tabelas brutas são os esperados: o segundo `signUp` do clique duplo é recusado, e as respostas 429/503 injetadas são seguidas de novas tentativas bem-sucedidas.

## 4. Limites que dependem de serviços externos
- **SMTP padrão do Supabase:** envia só para endereços da equipe do projeto, até cerca de 2 e-mails por hora. Com ele, **cadastro por e-mail/senha e recuperação de senha não funcionam para o público**, em qualquer volume. Não é viável só com o SMTP padrão.
- **Google:** não envia e-mail de confirmação e não depende do SMTP. É o caminho que funciona hoje sem custo.
- **Limites de taxa do Auth (por IP):** cadastro, recuperação e reenvio têm 30 por 5 min; `/token` (login), 150 por 5 min. Há 60 s entre e-mails de confirmação ou recuperação para o mesmo usuário. Professores atrás do mesmo IP (escola, evento) dividem o limite. O 429 de login aparece como erro no `/auth`; no checkout, a página tenta de novo.
- **Conexões do banco:** o plano atual limita o total. O pico local foi 33 conexões com 100 professores.
- **AbacatePay:** checkouts de assinatura não expiram; o abandono é tratado na volta (reaproveita) e na exclusão (fecha o link).

## 5. O que configurar manualmente (sem custo)
1. **Supabase → Authentication → Sign In / Providers → Google:** confirmar que está ativo, com o Client ID/Secret do Google Cloud. A tela de consentimento OAuth é gratuita.
2. **Supabase → Authentication → URL Configuration:** Site URL de produção e `https://<domínio>/auth` nas Redirect URLs.
3. **E-mail/senha:** só funciona para o público com **SMTP próprio**. Opções sem custo, todas externas e escolha sua: SMTP de uma conta Google Workspace/Gmail com senha de app, que tem limite diário da conta, ou o plano gratuito de um provedor transacional. Configurar em Authentication → Emails → SMTP Settings e depois ajustar "Rate limit for sending emails" em Authentication → Rate Limits para o limite do provedor. Sem isso, oriente os professores a usar o Google.
4. **Não mudar:** confirmação de e-mail (continua obrigatória), variáveis da Vercel e Turnstile.

## 6. Como reproduzir
```bash
LOAD_RUN_ID=j1 node tests/load/journey.mjs 100 3000 J
```
O mesmo ambiente de `docs/load-test-100.md`. `tests/load/deletion.mjs` (exclusão de conta, PR #241) foi incluído com os endpoints de simulador e backend que ele usa.
