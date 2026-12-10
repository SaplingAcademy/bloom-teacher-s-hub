#!/usr/bin/env bash
# AUDITORIA LOCAL do paywall: Postgres descartável com a cadeia completa de migrations
# (tests/sql/paywall_audit.chain.sh), endurecimento 20261221120000 aplicado duas vezes, ataques
# simulados (paywall_audit.test.sql), verificação e rollback. NUNCA aponta para o Supabase.
# Uso: tests/sql/paywall_audit.run.sh
#      PAYWALL_AUDIT_BASELINE=1 tests/sql/paywall_audit.run.sh  → sem o endurecimento (reproduz A1/A2; deve FALHAR)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb | tail -1)")"
WORK="$(mktemp -d /tmp/bloom-pwaudit.XXXXXX)"
PORT="${PGTEST_PORT:-55471}"
RUN_AS=()
if [ "$(id -u)" = "0" ]; then chown postgres "$WORK"; RUN_AS=(runuser -u postgres --); fi
cleanup() { "${RUN_AS[@]}" "$BIN/pg_ctl" -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT

"${RUN_AS[@]}" "$BIN/initdb" -D "$WORK/data" -A trust -U postgres -E UTF8 --locale=C.UTF-8 >/dev/null
"${RUN_AS[@]}" "$BIN/pg_ctl" -D "$WORK/data" -o "-p $PORT -k $WORK -c listen_addresses=''" -l "$WORK/log" -w start >/dev/null

M="$ROOT/docs/migrations"
T="$ROOT/tests/sql"
psql_file() {
  "${RUN_AS[@]}" "$BIN/psql" -X -q -h "$WORK" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -f "$1"
}
# shellcheck source=paywall_audit.chain.sh
source "$T/paywall_audit.chain.sh"
HARDEN=("$M/20261221120000_paywall_hardening_manual.sql" "$M/20261221120000_paywall_hardening_manual.sql"
        "$M/20261223120000_paywall_read_gate_manual.sql")
if [ "${PAYWALL_AUDIT_BASELINE:-}" = "1" ]; then HARDEN=(); fi
for f in "${CHAIN[@]}" "${HARDEN[@]}"; do
  psql_file "$f" >/dev/null 2>"$WORK/err" || { echo "ERRO ao aplicar $(basename "$f")"; cat "$WORK/err"; exit 1; }
done

OUT="$WORK/out"
{
  psql_file "$T/paywall_audit.test.sql"
  if [ "${PAYWALL_AUDIT_BASELINE:-}" = "1" ]; then exit 0; fi
  echo "--- Verificação (_verify.sql)"
  "${RUN_AS[@]}" "$BIN/psql" -X -q -A -t -F '|' -h "$WORK" -p "$PORT" -U postgres -d postgres -f "$M/20261221120000_paywall_hardening_verify.sql" \
    | awk -F'|' 'NF { print ($2 == "t" ? "OK    " : "FAIL  ") "verify: " $1 }'
  psql_file "$M/20261221120000_paywall_hardening_rollback.sql" >/dev/null 2>&1
  psql_file "$M/20261221120000_paywall_hardening_rollback.sql" >/dev/null 2>&1
  echo "--- Rollback"
  "${RUN_AS[@]}" "$BIN/psql" -X -q -A -t -h "$WORK" -p "$PORT" -U postgres -d postgres -c "
    select case when position('activated_at' in pg_get_functiondef('public.billing_unpaid_account_blocked(uuid)'::regprocedure)) > 0
      and position('auth.users' in pg_get_functiondef('public.billing_account_requires_subscription(uuid)'::regprocedure)) = 0
      then 'OK    rollback: regras de 20261218120000 restauradas'
      else 'FAIL  rollback' end"
} 2>&1 | tee "$OUT"

if grep -q '^ *FAIL' "$OUT" || grep -qi 'ERROR' "$OUT"; then echo "Resultado: HÁ FALHAS"; exit 1; fi
echo "Resultado: $(grep -c '^ *OK' "$OUT") verificações OK, 0 falhas"
