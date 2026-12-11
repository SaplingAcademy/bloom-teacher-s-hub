#!/usr/bin/env bash
# TESTE LOCAL de 20261227120000 (quadro branco: elementos). Postgres descartável com a cadeia do
# paywall e o bloqueio de leitura (setup simulado + migrations), acesso a projetos simulado, migration aplicada duas vezes,
# testes, verificação e rollback (duas vezes). NUNCA aponta para o Supabase.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb | tail -1)")"
WORK="$(mktemp -d /tmp/bloom-board.XXXXXX)"
PORT="${PGTEST_PORT:-55487}"
RUN_AS=()
if [ "$(id -u)" = "0" ]; then chown postgres "$WORK"; RUN_AS=(runuser -u postgres --); fi
cleanup() { "${RUN_AS[@]}" "$BIN/pg_ctl" -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT
"${RUN_AS[@]}" "$BIN/initdb" -D "$WORK/data" -A trust -U postgres -E UTF8 --locale=C.UTF-8 >/dev/null
"${RUN_AS[@]}" "$BIN/pg_ctl" -D "$WORK/data" -o "-p $PORT -k $WORK -c listen_addresses=''" -l "$WORK/log" -w start >/dev/null
M="$ROOT/docs/migrations"; T="$ROOT/tests/sql"
PSQL=("${RUN_AS[@]}" "$BIN/psql" -X -q -h "$WORK" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1)
psql_file() { "${PSQL[@]}" -f "$1"; }
# shellcheck source=paywall_audit.chain.sh
source "$T/paywall_audit.chain.sh"
MIG="$M/20261227120000_workspace_board_elements_manual.sql"
# Cadeia como em produção: inclui o bloqueio de leitura (20261221, 20261223, 20261224).
for f in "${CHAIN[@]}" "$M/20261221120000_paywall_hardening_manual.sql" "$T/paywall_read_gate.seed.sql" \
         "$T/paywall_read_gate_rpc.seed.sql" "$M/20261223120000_paywall_read_gate_manual.sql" \
         "$M/20261224120000_paywall_read_gate_rpc_review_manual.sql" "$T/workspace_board_elements.seed.sql" "$MIG" "$MIG"; do
  psql_file "$f" >/dev/null 2>"$WORK/err" || { echo "ERRO ao aplicar $(basename "$f")"; cat "$WORK/err"; exit 1; }
done
OUT="$WORK/out"
{
  psql_file "$T/workspace_board_elements.test.sql"
  psql_file "$T/workspace_board_elements_read_gate.test.sql"
  echo "--- Verificação (_verify.sql)"
  "${PSQL[@]}" -A -t -F '|' -f "$M/20261227120000_workspace_board_elements_verify.sql" \
    | awk -F'|' 'NF == 2 { print ($2 == "t" ? "OK    " : "FAIL  ") "verify: " $1 }'
  echo "--- Rollback"
  psql_file "$M/20261227120000_workspace_board_elements_rollback.sql" >/dev/null
  psql_file "$M/20261227120000_workspace_board_elements_rollback.sql" >/dev/null
  "${PSQL[@]}" -A -t -c "
    select case when to_regclass('public.workspace_board_elements') is null
      and (select count(*) from public.workspace_projects) >= 2
      then 'OK    rollback (2x): tabela removida; projetos intactos' else 'FAIL  rollback' end"
} 2>&1 | tee "$OUT"
if grep -q '^ *FAIL' "$OUT" || grep -qi 'ERROR' "$OUT"; then echo "Resultado: HÁ FALHAS"; exit 1; fi
echo "Resultado: $(grep -c '^ *OK' "$OUT") verificações OK, 0 falhas"
