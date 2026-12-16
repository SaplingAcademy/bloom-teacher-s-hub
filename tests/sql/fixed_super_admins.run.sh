#!/usr/bin/env bash
# Testes LOCAIS de 20261231120000 (administradores fixos por e-mail). Cria um Postgres descartável,
# aplica a cadeia de papéis, completa auth.users/auth.identities como no Supabase, aplica a migration
# (duas vezes), roda os testes, a verificação e o rollback (duas vezes). NUNCA aponta para o Supabase.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb | tail -1)")"
WORK="$(mktemp -d /tmp/bloom-fsa.XXXXXX)"
PORT="${PGTEST_PORT:-55447}"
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
  "$T/fixed_super_admins.seed.sql" \
  "$M/20261231120000_fixed_super_admins_manual.sql" \
  "$M/20261231120000_fixed_super_admins_manual.sql"; do
  psql_file "$f" >/dev/null 2>"$WORK/err" || { echo "ERRO ao aplicar $(basename "$f")"; cat "$WORK/err"; exit 1; }
done

OUT="$WORK/out"
PSQL=("${RUN_AS[@]}" "$BIN/psql" -X -q -A -t -h "$WORK" -p "$PORT" -U postgres -d postgres)
{
  psql_file "$T/fixed_super_admins.test.sql"

  # No Supabase cada e-mail tem uma única conta: remove os casos negativos que repetem e-mails autorizados.
  "${PSQL[@]}" -c "delete from auth.users where id in ('00000000-0000-0000-0000-0000000000d1',
    '00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000f1')" >/dev/null
  echo "--- Verificação (_verify.sql)"
  "${PSQL[@]}" -F '|' -f "$M/20261231120000_fixed_super_admins_verify.sql" \
    | awk -F'|' '{ print ($2 == "t" ? "OK    " : "FAIL  ") "verify: " $1 " (" $3 ")" }'

  echo "--- Rollback"
  psql_file "$M/20261231120000_fixed_super_admins_rollback.sql" >/dev/null 2>&1
  psql_file "$M/20261231120000_fixed_super_admins_rollback.sql" >/dev/null 2>&1
  "${PSQL[@]}" -c "
    select case when to_regprocedure('public.bloom_fixed_super_admin_sync(uuid)') is null
      and not exists (select 1 from pg_trigger where tgname like 'bloom_fixed_super_admin%')
      and (select count(*) from public.user_roles where role = 'super_admin') = 3
      then 'OK    rollback (2x): gatilhos e funções removidos; papéis concedidos mantidos'
      else 'FAIL  rollback' end"
} 2>&1 | tee "$OUT"

if grep -q '^ *FAIL' "$OUT" || grep -qi 'ERROR' "$OUT"; then echo "Resultado: HÁ FALHAS"; exit 1; fi
echo "Resultado: $(grep -c '^ *OK' "$OUT") verificações OK, 0 falhas"
