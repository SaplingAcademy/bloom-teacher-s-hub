# Confirmação de e-mail por código (cadastro)

O cadastro com e-mail e senha é confirmado pelo **OTP nativo do Supabase**: o mesmo e-mail
"Confirm signup" traz um código de 6 dígitos (`{{ .Token }}`), digitado na tela da Bloom
(`/auth`, visão "unconfirmed"), que chama `supabase.auth.verifyOtp({ email, token, type: "email" })`.
Não há tabela nem serviço paralelo. Google OAuth não passa por essa tela.

## Configuração manual (painel do Supabase — não feita automaticamente)

1. **Authentication → Sign In / Providers → Email**
   - "Confirm email" **ligado** (sem isso o Supabase cria sessão sem confirmação).
   - "Email OTP Length" = **6**; "Email OTP Expiration" = **3600** s (o app trata
     "expirado" a partir de 1 hora).
2. **Authentication → Emails → Templates → Confirm signup**: inclua o código, por exemplo:

   ```html
   <h2>Confirme seu e-mail na Bloom</h2>
   <p>Seu código de confirmação é:</p>
   <p style="font-size:28px;font-weight:bold;letter-spacing:6px">{{ .Token }}</p>
   <p>O código vale por 1 hora. Se preferir, você também pode
     <a href="{{ .ConfirmationURL }}">confirmar pelo link</a>.</p>
   ```

   Sem `{{ .Token }}` o e-mail só terá o link (que continua funcionando).
3. **SMTP próprio (obrigatório para cadastro público)**: o SMTP padrão do Supabase só envia
   para membros da equipe do projeto e com limite de poucas mensagens por hora, então
   professores novos **não recebem o código**. Em Authentication → Emails → SMTP Settings,
   configure um provedor. Opções gratuitas:
   - **Brevo** (300 e-mails/dia grátis): host `smtp-relay.brevo.com`, porta 587, usuário e
     chave SMTP do painel Brevo; remetente verificado.
   - **Resend** (3.000/mês, 100/dia grátis): host `smtp.resend.com`, porta 465, usuário
     `resend`, senha = API key; exige verificar o domínio `bloomtool.com.br` (registros DNS
     SPF/DKIM).
   - Alternativa provisória: Gmail com senha de app (`smtp.gmail.com`, 587), com limite diário
     e maior risco de spam.
   Para entregabilidade, configure SPF/DKIM (e de preferência DMARC) do domínio remetente.
4. **Authentication → Rate Limits**: depois do SMTP próprio, ajuste "Rate limit for sending
   emails" (ex.: 30–100/hora) conforme o plano do provedor.

## Segurança

- Roles administrativas nunca vêm do e-mail digitado: `super_admin` continua concedido só pela
  regra no banco (`20261231120000_fixed_super_admins_manual.sql`), que exige
  `email_confirmed_at >= confirmation_sent_at` — satisfeito pela confirmação via código.
- Contas existentes e sessões já confirmadas não são afetadas; `needsEmailVerification` só
  bloqueia sessões de provedor e-mail sem `email_confirmed_at` (nunca Google ou alunos).
