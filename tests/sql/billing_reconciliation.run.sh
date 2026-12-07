#!/usr/bin/env bash
# Testes LOCAIS de 20261215120000 (conciliação AbacatePay ↔ Bloom e webhooks perdidos).
# Cria um Postgres descartável, aplica a cadeia de planos/cobrança, o bloqueio de gravações, o Pro
# no teste grátis, a assinatura única e a migration (duas vezes); roda os testes, uma corrida REAL
# de duas execuções simultâneas (sessões paralelas), a verificação e o rollback (duas vezes).
# Nenhuma chamada à AbacatePay, nenhuma cobrança. NUNCA aponta para o Supabase.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb | tail -1)")"
WORK="$(mktemp -d /tmp/bloom-rc.XXXXXX)"
PORT="${PGTEST_PORT:-55438}"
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
  "$M/20261215120000_billing_reconciliation_manual.sql" \
  "$M/20261215120000_billing_reconciliation_manual.sql"; do
  psql_file "$f" >/dev/null 2>"$WORK/err" || { echo "ERRO ao aplicar $(basename "$f")"; cat "$WORK/err"; exit 1; }
done

OUT="$WORK/out"
PSQL=("${RUN_AS[@]}" "$BIN/psql" -X -q -A -t -h "$WORK" -p "$PORT" -U postgres -d postgres)
{
  psql_file "$T/billing_reconciliation.test.sql"

  echo "--- 15. Duas execuções simultâneas (sessões paralelas)"
  "${PSQL[@]}" -c "update public.billing_reconcile_runs set status = 'ok', finished_at = now() where status = 'running';" >/dev/null
  # a 1ª sessão segura a trava; a 2ª espera e encontra a execução em andamento
  "${PSQL[@]}" -c "begin; select coalesce(public.billing_reconcile_begin(false, 'apply', 'cron')::text, 'busy'); select pg_sleep(1); commit;" > "$WORK/r1" &
  sleep 0.3
  "${PSQL[@]}" -c "select coalesce(public.billing_reconcile_begin(false, 'apply', 'cron')::text, 'busy');" > "$WORK/r2" &
  wait
  if grep -Eq '^[0-9a-f-]{36}$' "$WORK/r1" && [ "$(grep -v '^$' "$WORK/r2")" = "busy" ]; then
    echo "OK    Duas execuções simultâneas (sessões paralelas): uma roda, a outra sai sem fazer nada"
  else echo "FAIL  Duas execuções simultâneas: $(cat "$WORK/r1" "$WORK/r2" | tr '\n' ' ')"; fi
  # a mesma correção enviada ao mesmo tempo por duas execuções: aplicada uma vez
  ev="select public.billing_apply_event(jsonb_build_object('event_id', 'reconcile:renewed:subs_b5_1:PAR', 'event_type', 'subscription.renewed', 'dev_mode', false, 'occurred_at', now(), 'checkout_id', 'bill_b5_1', 'subscription_id', 'subs_b5_1', 'period_end', now() + interval '40 days', 'payload', '{}'::jsonb))->>'outcome';"
  "${PSQL[@]}" -c "begin; $ev select pg_sleep(1); commit;" > "$WORK/w1" &
  sleep 0.3
  "${PSQL[@]}" -c "$ev" > "$WORK/w2" &
  wait
  if [ "$(cat "$WORK/w1" "$WORK/w2" | grep -v '^$' | grep -v -E 'BEGIN|COMMIT' | sort | tr '\n' ' ')" = "duplicate renewed " ]; then
    echo "OK    Mesma correção em duas execuções simultâneas: aplicada uma única vez"
  else echo "FAIL  Correção simultânea: $(cat "$WORK/w1" "$WORK/w2" | tr '\n' ' ')"; fi

  echo "--- Verificação (_verify.sql)"
  "${PSQL[@]}" -F '|' -f "$M/20261215120000_billing_reconciliation_verify.sql" \
    | awk -F'|' '{ print ($2 == "t" ? "OK    " : "FAIL  ") "verify: " $1 }'

  echo "--- Rollback"
  "${PSQL[@]}" -c "select count(*) from public.billing_subscriptions" > "$WORK/subs_before"
  "${PSQL[@]}" -c "select count(*) from public.billing_events" > "$WORK/ev_before"
  psql_file "$M/20261215120000_billing_reconciliation_rollback.sql" >/dev/null 2>&1
  psql_file "$M/20261215120000_billing_reconciliation_rollback.sql" >/dev/null 2>&1
  "${PSQL[@]}" -c "
    select case when to_regclass('public.billing_alerts') is null
      and to_regclass('public.billing_reconcile_runs') is null
      and to_regprocedure('public.billing_reconcile_begin(boolean, text, text, uuid, integer)') is null
      and to_regprocedure('public.billing_apply_event(jsonb)') is not null
      and position('duplicate_subscription' in pg_get_functiondef('public.billing_process_event(text)'::regprocedure)) > 0
      and not exists (select 1 from public.bloom_write_gate_unclassified())
      and (select count(*) from public.billing_subscriptions) = $(tr -d '[:space:]' < "$WORK/subs_before")
      and (select count(*) from public.billing_events) = $(tr -d '[:space:]' < "$WORK/ev_before")
      then 'OK    rollback (2x): objetos da conciliação removidos; assinaturas, eventos e webhook intactos'
      else 'FAIL  rollback' end"
} 2>&1 | tee "$OUT"

if grep -q '^ *FAIL' "$OUT" || grep -qi 'ERROR' "$OUT"; then echo "Resultado: HÁ FALHAS"; exit 1; fi
echo "Resultado: $(grep -c '^ *OK' "$OUT") verificações OK, 0 falhas"
