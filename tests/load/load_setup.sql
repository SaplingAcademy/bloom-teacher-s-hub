-- Configuração do cenário de lançamento (LOCAL): contas novas exigem assinatura, como numa campanha.
update public.billing_settings set require_subscription_since = now() - interval '1 minute';
