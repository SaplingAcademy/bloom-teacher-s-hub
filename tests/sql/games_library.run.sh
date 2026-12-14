#!/usr/bin/env bash
# TESTE LOCAL de 20261228120000 (biblioteca de jogos). Postgres descartável com a cadeia do paywall.
# Ordem 1: biblioteca aplicada ANTES do bloqueio de leitura (como pode acontecer em produção), depois
# 20261223/20261224 e a biblioteca de novo (reaplicação registra as RPCs). Testes, verificação e
# rollback (duas vezes). NUNCA aponta para o Supabase.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb | tail -1)")"
WORK="$(mktemp -d /tmp/bloom-gl.XXXXXX)"
PORT="${PGTEST_PORT:-55491}"
RUN_AS=()
if [ "$(id -u)" = "0" ]; then chown postgres "$WORK"; RUN_AS=(runuser -u postgres --); fi
cleanup() { "${RUN_AS[@]}" "$BIN/pg_ctl" -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK"; }
[ -n "${KEEP:-}" ] || trap cleanup EXIT; echo "WORK=$WORK PORT=$PORT" >&2
"${RUN_AS[@]}" "$BIN/initdb" -D "$WORK/data" -A trust -U postgres -E UTF8 --locale=C.UTF-8 >/dev/null
"${RUN_AS[@]}" "$BIN/pg_ctl" -D "$WORK/data" -o "-p $PORT -k $WORK -c listen_addresses=''" -l "$WORK/log" -w start >/dev/null
M="$ROOT/docs/migrations"; T="$ROOT/tests/sql"
PSQL=("${RUN_AS[@]}" "$BIN/psql" -X -q -h "$WORK" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1)
psql_file() { "${PSQL[@]}" -f "$1"; }
# shellcheck source=paywall_audit.chain.sh
source "$T/paywall_audit.chain.sh"
MIG="$M/20261228120000_games_library_manual.sql"
for f in "${CHAIN[@]}" "$M/20261221120000_paywall_hardening_manual.sql" "$T/games_library.seed.sql" "$MIG" \
         "$T/paywall_read_gate.seed.sql" "$T/paywall_read_gate_rpc.seed.sql" \
         "$M/20261223120000_paywall_read_gate_manual.sql" "$M/20261224120000_paywall_read_gate_rpc_review_manual.sql" \
         "$MIG" "$MIG"; do
  psql_file "$f" >/dev/null 2>"$WORK/err" || { echo "ERRO ao aplicar $(basename "$f")"; cat "$WORK/err"; exit 1; }
done
OUT="$WORK/out"
{
  psql_file "$T/games_library.test.sql"
  echo "--- Verificação (_verify.sql)"
  "${PSQL[@]}" -A -t -F '|' -f "$M/20261228120000_games_library_verify.sql" \
    | awk -F'|' 'NF == 3 { print ($3 == "t" ? "OK    " : "FAIL  ") "verify " $1 ": " $2 }'
  [ -n "${KEEP:-}" ] && exit 0
  echo "--- Rollback"
  psql_file "$M/20261228120000_games_library_rollback.sql" >/dev/null
  psql_file "$M/20261228120000_games_library_rollback.sql" >/dev/null
  "${PSQL[@]}" -A -t -c "
    select case when to_regclass('public.game_library_favorites') is null
      and not exists (select 1 from information_schema.columns where table_name = 'interactive_games' and column_name = 'visibility')
      and (select count(*) from public.interactive_games) >= 6
      and not exists (select 1 from public.bloom_read_gate_rpc_review() r where r.signature like '%game\\_library%')
      then 'OK    rollback (2x): biblioteca removida; jogos intactos' else 'FAIL  rollback' end"
} 2>&1 | tee "$OUT"
if grep -q '^ *FAIL' "$OUT" || grep -qi 'ERROR' "$OUT"; then echo "Resultado: HÁ FALHAS"; exit 1; fi
echo "Resultado: $(grep -c '^ *OK' "$OUT") verificações OK, 0 falhas"
