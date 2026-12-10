#!/usr/bin/env bash
# TESTE LOCAL do bloqueio de leitura sem assinatura (20261223120000): Postgres descartável com a
# cadeia completa do paywall (tests/sql/paywall_audit.chain.sh) + endurecimento 20261221120000,
# RPCs simuladas (paywall_read_gate.seed.sql), migration aplicada duas vezes, contas simuladas
# (paywall_read_gate.test.sql), verificação, rollback (duas vezes) e reaplicação.
# NUNCA aponta para o Supabase. Uso: tests/sql/paywall_read_gate.run.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb | tail -1)")"
WORK="$(mktemp -d /tmp/bloom-readgate.XXXXXX)"
PORT="${PGTEST_PORT:-55473}"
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
MIG="$M/20261223120000_paywall_read_gate_manual.sql"
for f in "${CHAIN[@]}" "$M/20261221120000_paywall_hardening_manual.sql" "$T/paywall_read_gate.seed.sql" "$MIG" "$MIG"; do
  psql_file "$f" >/dev/null 2>"$WORK/err" || { echo "ERRO ao aplicar $(basename "$f")"; cat "$WORK/err"; exit 1; }
done

OUT="$WORK/out"
{
  psql_file "$T/paywall_read_gate.test.sql"
  echo "--- Verificação (_verify.sql)"
  "${PSQL[@]}" -A -t -F '|' -f "$M/20261223120000_paywall_read_gate_verify.sql" \
    | awk -F'|' 'NF == 2 && ($2 == "t" || $2 == "f") { print ($2 == "t" ? "OK    " : "FAIL  ") "verify: " $1; next } NF { print "      info: " $0 }'
  psql_file "$M/20261223120000_paywall_read_gate_rollback.sql" >/dev/null
  psql_file "$M/20261223120000_paywall_read_gate_rollback.sql" >/dev/null
  echo "--- Rollback"
  "${PSQL[@]}" -A -t -c "
    select case when not exists (select 1 from pg_policy where polname in ('bloom_read_gate', 'bloom_read_gate_storage_select'))
      and to_regnamespace('bloom_gated') is null
      and to_regprocedure('public.bloom_read_allowed()') is null
      and to_regprocedure('public.list_my_contacts()') is not null
      and obj_description('public.list_my_contacts()'::regprocedure, 'pg_proc') is null
      and not has_function_privilege('anon', 'public.list_my_contacts()', 'execute')
      and has_function_privilege('authenticated', 'public.list_my_contacts()', 'execute')
      and position('bloom_read_gate' in pg_get_functiondef('public.bloom_write_gate_protect(regclass)'::regprocedure)) = 0
      and not exists (select 1 from information_schema.columns where table_name = 'billing_settings' and column_name = 'enforce_read_block')
      then 'OK    rollback: políticas, invólucros, funções e interruptor removidos; RPCs originais de volta com os grants'
      else 'FAIL  rollback' end"
  "${PSQL[@]}" -A -t -c "
    select set_config('request.jwt.claims', json_build_object('sub', md5('bloom-read-lv')::uuid, 'role', 'authenticated')::text, false);
    set role authenticated;
    select case when (select count(*) from public.students) = 1 and (select count(*) from public.list_my_contacts()) = 1
      then 'OK    rollback: leitura volta ao comportamento anterior (dados intactos)' else 'FAIL  rollback: leitura' end;
    reset role;" | grep -v '^{' | grep -v '^$' || true
  psql_file "$MIG" >/dev/null
  "${PSQL[@]}" -A -t -c "
    select case when (select count(*) from bloom_gated.wrapped_functions) = 9 and not exists (select 1 from public.bloom_read_gate_unclassified())
      then 'OK    reaplicação após rollback: idempotente' else 'FAIL  reaplicação' end"
} 2>&1 | tee "$OUT"

if grep -q '^ *FAIL' "$OUT" || grep -qi 'ERROR' "$OUT"; then echo "Resultado: HÁ FALHAS"; exit 1; fi
echo "Resultado: $(grep -c '^ *OK' "$OUT") verificações OK, 0 falhas"
