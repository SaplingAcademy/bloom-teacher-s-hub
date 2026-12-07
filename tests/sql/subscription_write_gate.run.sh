#!/usr/bin/env bash
# Testes LOCAIS do bloqueio de gravações por assinatura (20261207120000).
# Cria um Postgres descartável (initdb em diretório temporário), aplica a cadeia de migrations
# de planos e cobrança, a migration desta etapa e a do Pro no teste grátis (20261212120000,
# cujo backfill concede Pro às contas com teste vigente) — cada uma duas vezes: idempotência —, os testes, o
# rollback e os testes de rollback. NUNCA aponta para o Supabase.
# Uso: tests/sql/subscription_write_gate.run.sh   (precisa de initdb/pg_ctl/psql 14+ no PATH
# ou em /usr/lib/postgresql/<versão>/bin). Saída: linhas OK/FAIL; código 1 se houver FAIL.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb | tail -1)")"
WORK="$(mktemp -d /tmp/bloom-wg.XXXXXX)"
PORT="${PGTEST_PORT:-55432}"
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
  "$T/subscription_write_gate.seed.sql" \
  "$M/20261207120000_subscription_write_gate_manual.sql" \
  "$M/20261207120000_subscription_write_gate_manual.sql" \
  "$M/20261212120000_trial_pro_access_manual.sql" \
  "$M/20261212120000_trial_pro_access_manual.sql"; do
  psql_file "$f" >/dev/null 2>"$WORK/err" || { echo "ERRO ao aplicar $(basename "$f")"; cat "$WORK/err"; exit 1; }
done

OUT="$WORK/out"
{
  psql_file "$T/subscription_write_gate.test.sql"
  psql_file "$M/20261207120000_subscription_write_gate_verify.sql" | sed 's/^/VERIFY /' | grep -E 'resumo' || true
  psql_file "$M/20261207120000_subscription_write_gate_rollback.sql" >/dev/null 2>&1
  psql_file "$M/20261207120000_subscription_write_gate_rollback.sql" >/dev/null 2>&1
  psql_file "$T/subscription_write_gate.rollback.test.sql"
} 2>&1 | tee "$OUT"

if grep -q '^FAIL' "$OUT" || grep -qi 'ERROR' "$OUT"; then echo "Resultado: HÁ FALHAS"; exit 1; fi
echo "Resultado: $(grep -c '^OK' "$OUT") verificações OK, 0 falhas"
