#!/usr/bin/env bash
# Testes LOCAIS de 20261214120000 (uma assinatura cobrada por professor na AbacatePay).
# Cria um Postgres descartável, aplica a cadeia de planos/cobrança, o bloqueio de gravações, o Pro
# no teste grátis e a migration (duas vezes); roda os testes, duas corridas REAIS com sessões
# paralelas (cliques simultâneos e dois webhooks de ativação ao mesmo tempo), a verificação e o
# rollback (recusado com duplicatas; aplicado duas vezes depois de tratá-las).
# Nenhuma chamada à AbacatePay, nenhuma cobrança. NUNCA aponta para o Supabase.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb | tail -1)")"
WORK="$(mktemp -d /tmp/bloom-bs.XXXXXX)"
PORT="${PGTEST_PORT:-55437}"
RUN_AS=()
if [ "$(id -u)" = "0" ]; then chown postgres "$WORK"; RUN_AS=(runuser -u postgres --); fi
cleanup() { "${RUN_AS[@]}" "$BIN/pg_ctl" -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT

"${RUN_AS[@]}" "$BIN/initdb" -D "$WORK/data" -A trust -U postgres >/dev/null
"${RUN_AS[@]}" "$BIN/pg_ctl" -D "$WORK/data" -o "-p $PORT -k $WORK -c listen_addresses=''" -l "$WORK/log" -w start >/dev/null

M="$ROOT/docs/migrations"
T="$ROOT/tests/sql"
psql_file() {
  "${RUN_AS[@]}" "$BIN/psql" -X -q -h "$WORK" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -f "$1"
}

for f in \
  "$T/subscription_write_gate.setup.sql" \
  "$M/20261105040000_roles_plans_manual.sql" \
  "$M/20261105060000_library_access_manual.sql" \
  "$M/20261121120000_placement_templates_manual.sql" \
  "$M/20261105050000_admin_panel_manual.sql" \
  "$M/20261117120000_plan_upgrade_celebration_manual.sql" \
  "$M/20261203120000_abacatepay_billing_manual.sql" \
  "$M/20261204120000_abacatepay_paid_access_manual.sql" \
  "$M/20261205120000_abacatepay_finalize_manual.sql" \
  "$M/20261206120000_abacatepay_card_trial_manual.sql" \
  "$M/20261207120000_subscription_write_gate_manual.sql" \
  "$M/20261212120000_trial_pro_access_manual.sql" \
  "$M/20261214120000_billing_single_subscription_manual.sql" \
  "$M/20261214120000_billing_single_subscription_manual.sql"; do
  psql_file "$f" >/dev/null 2>"$WORK/err" || { echo "ERRO ao aplicar $(basename "$f")"; cat "$WORK/err"; exit 1; }
done

OUT="$WORK/out"
PSQL=("${RUN_AS[@]}" "$BIN/psql" -X -q -A -t -h "$WORK" -p "$PORT" -U postgres -d postgres)
{
  psql_file "$T/billing_single_subscription.test.sql"

  echo "--- 10. Corridas reais (sessões paralelas)"
  "${PSQL[@]}" -c "insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000c1'), ('00000000-0000-0000-0000-0000000000c2');
    insert into public.profiles (id) values ('00000000-0000-0000-0000-0000000000c1'), ('00000000-0000-0000-0000-0000000000c2');" >/dev/null
  # dois cliques ao mesmo tempo: a 1ª sessão segura a transação; a 2ª espera a trava e vê a reserva
  "${PSQL[@]}" -c "begin; select public.billing_claim_checkout('00000000-0000-0000-0000-0000000000c1', false, 'CARD', false)->>'action'; select pg_sleep(1); commit;" > "$WORK/r1" &
  sleep 0.3
  "${PSQL[@]}" -c "select public.billing_claim_checkout('00000000-0000-0000-0000-0000000000c1', false, 'CARD', false)->>'action';" > "$WORK/r2" &
  wait
  if [ "$(grep -v '^$' "$WORK/r1" | grep -v BEGIN | grep -v COMMIT | head -1)" = "create" ] && [ "$(grep -v '^$' "$WORK/r2")" = "busy" ]; then
    echo "OK    Dois cliques simultâneos (sessões paralelas): um cria, o outro aguarda"
  else echo "FAIL  Dois cliques simultâneos: $(cat "$WORK/r1" "$WORK/r2" | tr '\n' ' ')"; fi
  # dois checkouts do mesmo professor ativados ao mesmo tempo por webhooks paralelos
  "${PSQL[@]}" -c "insert into public.billing_subscriptions (teacher_id, dev_mode, provider_checkout_id, method, amount_cents, with_trial) values
    ('00000000-0000-0000-0000-0000000000c2', false, 'bill_c2_1', 'CARD', 8900, true), ('00000000-0000-0000-0000-0000000000c2', false, 'bill_c2_2', 'CARD', 8900, true);" >/dev/null
  ev() { echo "select public.billing_apply_event(jsonb_build_object('event_id', 'ev_$1', 'event_type', 'subscription.trial_started', 'dev_mode', false, 'occurred_at', now(), 'checkout_id', 'bill_$1', 'subscription_id', 'subs_$1', 'method', 'CARD', 'trial_ends_at', now() + interval '4 days', 'payload', '{}'::jsonb))->>'outcome';"; }
  "${PSQL[@]}" -c "begin; $(ev c2_1) select pg_sleep(1); commit;" > "$WORK/w1" &
  sleep 0.3
  "${PSQL[@]}" -c "$(ev c2_2)" > "$WORK/w2" &
  wait
  "${PSQL[@]}" -c "select case when (select count(*) from public.billing_subscriptions where teacher_id = '00000000-0000-0000-0000-0000000000c2' and status = 'trialing') = 1
      and (select count(*) from public.billing_subscriptions where teacher_id = '00000000-0000-0000-0000-0000000000c2' and status = 'duplicate') = 1
      then 'OK    Dois webhooks de ativação simultâneos: uma assinatura legítima, a outra duplicata'
      else 'FAIL  Dois webhooks simultâneos' end"

  echo "--- Verificação (_verify.sql)"
  "${PSQL[@]}" -F '|' -f "$M/20261214120000_billing_single_subscription_verify.sql" \
    | awk -F'|' '{ print ($2 == "t" ? "OK    " : "FAIL  ") "verify: " $1 }'

  echo "--- Rollback"
  if psql_file "$M/20261214120000_billing_single_subscription_rollback.sql" >/dev/null 2>"$WORK/rb"; then
    echo "FAIL  rollback deveria ser recusado com duplicatas"
  elif grep -q ROLLBACK_BLOCKED "$WORK/rb"; then
    echo "OK    rollback recusado enquanto houver assinaturas duplicate"
  else echo "FAIL  rollback: erro inesperado"; fi
  # tratamento administrativo simulado: duplicatas encerradas
  "${PSQL[@]}" -c "update public.billing_subscriptions set status = 'cancelled', duplicate_of = null where status = 'duplicate';" >/dev/null
  psql_file "$M/20261214120000_billing_single_subscription_rollback.sql" >/dev/null 2>&1
  psql_file "$M/20261214120000_billing_single_subscription_rollback.sql" >/dev/null 2>&1
  "${PSQL[@]}" -c "
    select case when to_regprocedure('public.billing_claim_checkout(uuid, boolean, text, boolean, integer)') is null
      and to_regclass('public.billing_duplicate_subscriptions') is null
      and to_regclass('public.billing_checkout_leases') is null
      and position('duplicate' in pg_get_functiondef('public.billing_process_event(text)'::regprocedure)) = 0
      and pg_get_constraintdef((select oid from pg_constraint where conname = 'billing_subscriptions_status_check')) not like '%duplicate%'
      and not exists (select 1 from public.bloom_write_gate_unclassified())
      and (select count(*) from public.billing_subscriptions) > 10
      then 'OK    rollback: versão anterior restaurada, objetos novos removidos, assinaturas mantidas'
      else 'FAIL  rollback' end"
} 2>&1 | tee "$OUT"

if grep -q '^ *FAIL' "$OUT" || grep -qi 'ERROR' "$OUT"; then echo "Resultado: HÁ FALHAS"; exit 1; fi
echo "Resultado: $(grep -c '^ *OK' "$OUT") verificações OK, 0 falhas"
