#!/usr/bin/env bash
# Aplica no Postgres LOCAL do teste de carga: base + cadeia completa do paywall (a mesma dos testes SQL)
# + endurecimento + bloqueio de leitura (#236) + revisão das RPCs (#238) + dados de carga.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
M="$ROOT/docs/migrations"; T="$ROOT/tests/sql"; L="$ROOT/tests/load"
DB_USER="${DB_USER:-postgres}"
URI="postgres://$DB_USER:$PG_PASSWORD@127.0.0.1:54322/postgres"
source "$T/paywall_audit.chain.sh"
FILES=("$L/base.sql" "${CHAIN[@]:1}" "$M/20261221120000_paywall_hardening_manual.sql"
       "$M/20261223120000_paywall_read_gate_manual.sql" "$M/20261224120000_paywall_read_gate_rpc_review_manual.sql"
       "$M/20261226120000_legal_minors_declaration_manual.sql"
       "$L/storage_policies.sql" "$L/load_setup.sql")
for f in "${FILES[@]}"; do
  [ -f "$f" ] || continue
  psql "$URI" -X -q -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>"/tmp/apply_err" || { echo "ERRO em $(basename "$f")"; cat /tmp/apply_err; exit 1; }
done
echo "schema aplicado (${#FILES[@]} arquivos)"
