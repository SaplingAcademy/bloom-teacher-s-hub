#!/usr/bin/env bash
# ============================================================================
# TESTE LOCAL DE CONCORRÊNCIA — Cobrança AbacatePay (20261203120000)
# NUNCA executar contra o Supabase de produção: insere dados de teste.
# Uso: PSQL="psql -h <socket> -p <porta> -U postgres -d <banco_local>" bash tests/sql/abacatepay_billing.concurrency.sh
# Rode depois de abacatepay_billing.test.sql (usa as professoras de teste A e C).
# Cada linha deve começar com OK.
# ============================================================================
set -u
Q="${PSQL:?defina PSQL} -X -q -t -A -v ON_ERROR_STOP=1"
A='00000000-0000-0000-0000-00000000000a'
ev() { # event_id checkout occurred_at
  echo "jsonb_build_object('event_id','$1','event_type','subscription.completed','dev_mode',false,'occurred_at','$3','checkout_id','$2','subscription_id','subs_$2','method','PIX','period_end','2027-08-01T00:00:00Z','payload','{}'::jsonb)"
}
reg() { echo "public.billing_register_checkout('$A','$1',null,'PIX',7880,false)"; }
check() { if [ "$1" = "$2" ]; then echo "OK    $3"; else echo "FAIL  $3 (obtido: $1 | esperado: $2)"; fi; }
outcome() { $Q -c "select outcome from public.billing_events where event_id = '$1'"; }
status() { $Q -c "select status from public.billing_subscriptions where provider_checkout_id = '$1'"; }

# 1) Evento já guardado sem dono; a retentativa do webhook segura a transação e o registro chega junto
$Q -c "select public.billing_apply_event($(ev log_c1 bill_C1 2027-07-01T00:00:00Z))->>'outcome'" >/dev/null
$Q -c "begin; select public.billing_apply_event($(ev log_c1 bill_C1 2027-07-01T00:00:00Z))->>'outcome'; select pg_sleep(1.5); commit;" >/tmp/conc1a 2>&1 &
sleep 0.3; $Q -c "select $(reg bill_C1) is not null" >/tmp/conc1r 2>&1; wait
check "$(grep -c deadlock /tmp/conc1a /tmp/conc1r | awk -F: '{s+=$2} END {print s}')" 0 "Retentativa de evento guardado x registro: sem deadlock"
check "$(outcome log_c1)/$(status bill_C1)" "activated/active" "Evento guardado é aplicado uma vez, assinatura ativa"

# 2) Ordem inversa: o registro segura a transação (reprocessa o evento) e a retentativa chega junto
$Q -c "select public.billing_apply_event($(ev log_c2 bill_C2 2027-07-01T00:00:00Z))->>'outcome'" >/dev/null
$Q -c "begin; select $(reg bill_C2) is not null; select pg_sleep(1.5); commit;" >/tmp/conc2r 2>&1 &
sleep 0.3; R2=$($Q -c "select public.billing_apply_event($(ev log_c2 bill_C2 2027-07-01T00:00:00Z))->>'outcome'" 2>&1); wait
check "$(grep -c deadlock /tmp/conc2r)" 0 "Registro x retentativa: sem deadlock"
check "$R2" "duplicate" "A retentativa espera o registro e vira duplicate"
check "$(outcome log_c2)/$(status bill_C2)" "activated/active" "Aplicado uma única vez pelo registro"

# 3) Primeira entrega e registro ao mesmo tempo (as duas ordens)
$Q -c "begin; select public.billing_apply_event($(ev log_c3 bill_C3 2027-07-01T00:00:00Z))->>'outcome'; select pg_sleep(1.5); commit;" >/tmp/conc3a 2>&1 &
sleep 0.3; $Q -c "select $(reg bill_C3) is not null" >/dev/null 2>&1; wait
check "$(outcome log_c3)/$(status bill_C3)" "activated/active" "Primeira entrega segurando a transação: registro a reprocessa"
$Q -c "begin; select $(reg bill_C4) is not null; select pg_sleep(1.5); commit;" >/dev/null 2>&1 &
sleep 0.3; R4=$($Q -c "select public.billing_apply_event($(ev log_c4 bill_C4 2027-07-01T00:00:00Z))->>'outcome'" 2>&1); wait
check "$R4/$(status bill_C4)" "activated/active" "Registro segurando a transação: a entrega espera e aplica"

# 4) A mesma entrega duas vezes ao mesmo tempo (checkout já registrado)
$Q -c "select $(reg bill_C5) is not null" >/dev/null
$Q -c "begin; select public.billing_apply_event($(ev log_c5 bill_C5 2027-07-01T00:00:00Z))->>'outcome'; select pg_sleep(1); commit;" >/tmp/conc5a 2>&1 &
sleep 0.3; R5=$($Q -c "select public.billing_apply_event($(ev log_c5 bill_C5 2027-07-01T00:00:00Z))->>'outcome'" 2>&1); wait
check "$(grep -v '^$' /tmp/conc5a | head -1)/$R5" "activated/duplicate" "Entregas simultâneas do mesmo id: uma aplica, a outra é duplicate"

# 5) Carga: 40 pares retentativa x registro sem pausas, sobre eventos já guardados
for i in $(seq 1 40); do $Q -c "select public.billing_apply_event($(ev log_s$i bill_S$i 2027-07-01T00:00:00Z))" >/dev/null; done
: >/tmp/concS
for i in $(seq 1 40); do
  $Q -c "select public.billing_apply_event($(ev log_s$i bill_S$i 2027-07-01T00:00:00Z))->>'outcome'" >>/tmp/concS 2>&1 &
  $Q -c "select $(reg bill_S$i) is not null" >>/tmp/concS 2>&1 &
done; wait
check "$(grep -ciE 'deadlock|error' /tmp/concS)" 0 "40 pares simultâneos: nenhum deadlock ou erro"
check "$($Q -c "select count(*) from public.billing_events where event_id like 'log_s%' and outcome = 'activated'")/$($Q -c "select count(*) from public.billing_subscriptions where provider_checkout_id like 'bill_S%' and status = 'active'")" "40/40" "Cada evento aplicado exatamente uma vez"
