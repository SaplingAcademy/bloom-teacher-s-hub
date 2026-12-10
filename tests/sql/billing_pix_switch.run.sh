#!/usr/bin/env bash
# Testes LOCAIS de 20261222120000 (troca cartão → Pix Automático no teste grátis).
# Cria um Postgres descartável, aplica a cadeia de cobrança até a assinatura única e a migration
# (duas vezes); roda os testes, uma corrida REAL com sessões paralelas (dois pedidos de troca ao
# mesmo tempo), a verificação e o rollback (recusado com troca em andamento; aplicado duas vezes
# depois). Nenhuma chamada à AbacatePay, nenhuma cobrança. NUNCA aponta para o Supabase.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb | tail -1)")"
WORK="$(mktemp -d /tmp/bloom-px.XXXXXX)"
PORT="${PGTEST_PORT:-55441}"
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
  "$M/20261222120000_billing_pix_switch_manual.sql" \
  "$M/20261222120000_billing_pix_switch_manual.sql"; do
  psql_file "$f" >/dev/null 2>"$WORK/err" || { echo "ERRO ao aplicar $(basename "$f")"; cat "$WORK/err"; exit 1; }
done

OUT="$WORK/out"
PSQL=("${RUN_AS[@]}" "$BIN/psql" -X -q -A -t -h "$WORK" -p "$PORT" -U postgres -d postgres)
{
  psql_file "$T/billing_pix_switch.test.sql"

  echo "--- 12. Corrida real (sessões paralelas)"
  "${PSQL[@]}" -c "insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000c9');
    insert into public.profiles (id) values ('00000000-0000-0000-0000-0000000000c9');
    insert into public.billing_subscriptions (teacher_id, dev_mode, provider_checkout_id, provider_subscription_id, method, amount_cents, with_trial, status, trial_ends_at)
    values ('00000000-0000-0000-0000-0000000000c9', false, 'bill_c9_card', 'subs_c9_card', 'CARD', 8900, true, 'trialing', now() + interval '3 days');" >/dev/null
  "${PSQL[@]}" -c "begin; select public.billing_claim_method_switch('00000000-0000-0000-0000-0000000000c9', false)->>'action'; select pg_sleep(1); commit;" > "$WORK/r1" &
  sleep 0.3
  "${PSQL[@]}" -c "select public.billing_claim_method_switch('00000000-0000-0000-0000-0000000000c9', false)->>'action';" > "$WORK/r2" &
  wait
  if [ "$(grep -v '^$' "$WORK/r1" | grep -v BEGIN | grep -v COMMIT | head -1)" = "create" ] && [ "$(grep -v '^$' "$WORK/r2")" = "busy" ]; then
    echo "OK    Dois pedidos de troca simultâneos (sessões paralelas): um cria, o outro aguarda"
  else echo "FAIL  Dois pedidos simultâneos: $(cat "$WORK/r1" "$WORK/r2" | tr '\n' ' ')"; fi

  echo "--- Verificação (_verify.sql)"
  # b4 tem cancelamento do cartão pendente de propósito: a última linha deve acusar só ele
  "${PSQL[@]}" -c "update public.billing_method_switches set confirmed_at = now() - interval '2 hours' where cancel_status in ('pending', 'failed');" >/dev/null
  "${PSQL[@]}" -F '|' -f "$M/20261222120000_billing_pix_switch_verify.sql" > "$WORK/verify"
  if grep -q '^nenhum cartão substituído com cancelamento pendente há mais de 1 hora|f$' "$WORK/verify"; then
    echo "OK    verify: acusa o cancelamento do cartão pendente (b4)"
  else echo "FAIL  verify: não acusou o cancelamento pendente"; fi
  grep -v '^nenhum cartão substituído' "$WORK/verify" | awk -F'|' '{ print ($2 == "t" ? "OK    " : "FAIL  ") "verify: " $1 }'

  echo "--- Rollback"
  if psql_file "$M/20261222120000_billing_pix_switch_rollback.sql" >/dev/null 2>"$WORK/rb"; then
    echo "FAIL  rollback deveria ser recusado com troca em andamento"
  elif grep -q ROLLBACK_BLOCKED "$WORK/rb"; then
    echo "OK    rollback recusado enquanto houver troca em andamento"
  else echo "FAIL  rollback: erro inesperado: $(cat "$WORK/rb")"; fi
  "${PSQL[@]}" -c "update public.billing_method_switches set status = 'rejected' where status = 'requested';
    update public.billing_method_switches set cancel_status = 'cancelled', refund_status = case when refund_status = 'required' then 'refunded' else refund_status end;" >/dev/null
  psql_file "$M/20261222120000_billing_pix_switch_rollback.sql" >/dev/null || echo "FAIL  rollback: erro ao aplicar"
  psql_file "$M/20261222120000_billing_pix_switch_rollback.sql" >/dev/null || echo "FAIL  rollback: erro ao reaplicar"
  "${PSQL[@]}" -c "
    select case when to_regprocedure('public.billing_claim_method_switch(uuid, boolean, integer)') is null
      and to_regclass('public.billing_method_switches') is null
      and position('switch_confirmed' in pg_get_functiondef('public.billing_process_event(text)'::regprocedure)) = 0
      and position('duplicate_subscription' in pg_get_functiondef('public.billing_process_event(text)'::regprocedure)) > 0
      and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'billing_subscriptions' and column_name in ('switch_from', 'superseded_by', 'superseded_at'))
      and not exists (select 1 from public.bloom_write_gate_unclassified())
      and (select count(*) from public.billing_subscriptions) > 10
      then 'OK    rollback: versão de 20261214 restaurada, objetos da troca removidos, assinaturas mantidas'
      else 'FAIL  rollback' end"
} 2>&1 | tee "$OUT"

if grep -q '^ *FAIL' "$OUT" || grep -qi 'ERROR' "$OUT"; then echo "Resultado: HÁ FALHAS"; exit 1; fi
echo "Resultado: $(grep -c '^ *OK' "$OUT") verificações OK, 0 falhas"
