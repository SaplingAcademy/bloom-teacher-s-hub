#!/usr/bin/env bash
# TESTE LOCAL de 20261225120000 (Portal do Aluno e Jogos para todos os planos com acesso válido):
# Postgres descartável com a cadeia completa do paywall + endurecimento + bloqueio de leitura
# (20261223/20261224), contas simuladas, fase "antes", migration aplicada duas vezes, fase
# "depois", verificação, rollback (duas vezes) e reaplicação.
# NUNCA aponta para o Supabase. Uso: tests/sql/portal_games_all_plans.run.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb | tail -1)")"
WORK="$(mktemp -d /tmp/bloom-plans.XXXXXX)"
PORT="${PGTEST_PORT:-55483}"
RUN_AS=()
if [ "$(id -u)" = "0" ]; then chown postgres "$WORK"; RUN_AS=(runuser -u postgres --); fi
cleanup() { "${RUN_AS[@]}" "$BIN/pg_ctl" -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT

"${RUN_AS[@]}" "$BIN/initdb" -D "$WORK/data" -A trust -U postgres -E UTF8 --locale=C.UTF-8 >/dev/null
"${RUN_AS[@]}" "$BIN/pg_ctl" -D "$WORK/data" -o "-p $PORT -k $WORK -c listen_addresses=''" -l "$WORK/log" -w start >/dev/null

M="$ROOT/docs/migrations"
T="$ROOT/tests/sql"
PSQL=("${RUN_AS[@]}" "$BIN/psql" -X -q -h "$WORK" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1)
psql_file() { "${PSQL[@]}" -f "$1"; }
# shellcheck source=paywall_audit.chain.sh
source "$T/paywall_audit.chain.sh"
MIG="$M/20261225120000_portal_games_all_plans_manual.sql"
for f in "${CHAIN[@]}" "$M/20261221120000_paywall_hardening_manual.sql" "$T/paywall_read_gate.seed.sql" \
         "$T/paywall_read_gate_rpc.seed.sql" "$M/20261223120000_paywall_read_gate_manual.sql" \
         "$M/20261224120000_paywall_read_gate_rpc_review_manual.sql"; do
  psql_file "$f" >/dev/null 2>"$WORK/err" || { echo "ERRO ao aplicar $(basename "$f")"; cat "$WORK/err"; exit 1; }
done

OUT="$WORK/out"
{
  "${PSQL[@]}" -v phase=before -f "$T/portal_games_all_plans.test.sql"
  psql_file "$MIG" >/dev/null
  psql_file "$MIG" >/dev/null
  "${PSQL[@]}" -v phase=after -f "$T/portal_games_all_plans.test.sql"
  # fixtures zz_* das seeds do bloqueio de leitura não existem em produção
  "${PSQL[@]}" -c "do \$\$ declare r record; begin for r in select tablename from pg_tables where schemaname = 'public' and tablename like 'zz\\_%' loop execute format('drop table if exists public.%I cascade', r.tablename); end loop; end \$\$" >/dev/null
  echo "--- Verificação (_verify.sql)"
  "${PSQL[@]}" -A -t -F '|' -f "$M/20261225120000_portal_games_all_plans_verify.sql" \
    | awk -F'|' 'NF == 2 { print ($2 == "t" ? "OK    " : "FAIL  ") "verify: " $1 }'
  psql_file "$M/20261225120000_portal_games_all_plans_rollback.sql" >/dev/null
  psql_file "$M/20261225120000_portal_games_all_plans_rollback.sql" >/dev/null
  echo "--- Rollback"
  "${PSQL[@]}" -A -t -c "
    select case when not (select enabled from public.student_portal_settings where id)
      and (select count(*) from public.student_portal_accounts) >= 1
      then 'OK    rollback: portal desligado de novo, acessos já emitidos continuam salvos'
      else 'FAIL  rollback' end"
  psql_file "$MIG" >/dev/null
  "${PSQL[@]}" -A -t -c "
    select case when (select enabled from public.student_portal_settings where id)
      then 'OK    migration reaplicada após o rollback' else 'FAIL  reaplicação' end"
  echo "--- Pré-requisito: sem o bloqueio de leitura nada é alterado"
  psql_file "$M/20261225120000_portal_games_all_plans_rollback.sql" >/dev/null
  psql_file "$M/20261224120000_paywall_read_gate_rpc_review_rollback.sql" >/dev/null
  psql_file "$M/20261223120000_paywall_read_gate_rollback.sql" >/dev/null
  if psql_file "$MIG" >/dev/null 2>"$WORK/pre"; then echo "FAIL  pré-requisito: aplicou sem o bloqueio de leitura"
  else
    "${PSQL[@]}" -A -t -c "
      select case when not (select enabled from public.student_portal_settings where id)
        then 'OK    pré-requisito: recusada sem o bloqueio de leitura, portal continua desligado'
        else 'FAIL  pré-requisito' end"
  fi
} >"$OUT" 2>&1 || { cat "$OUT"; exit 1; }
cat "$OUT"
! grep -qE '^FAIL|ERROR' "$OUT"
