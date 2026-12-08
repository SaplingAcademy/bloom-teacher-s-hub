#!/usr/bin/env bash
# Testes LOCAIS de 20261217120000 (exclusão de conta). Postgres descartável; NUNCA aponta para o
# Supabase. Cadeia do portal do aluno + migration (duas vezes) + testes + verify + rollback (2x).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb | tail -1)")"
WORK="$(mktemp -d /tmp/bloom-ad.XXXXXX)"
PORT="${PGTEST_PORT:-55440}"
RUN_AS=()
if [ "$(id -u)" = "0" ]; then chown postgres "$WORK"; RUN_AS=(runuser -u postgres --); fi
cleanup() { "${RUN_AS[@]}" "$BIN/pg_ctl" -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT
"${RUN_AS[@]}" "$BIN/initdb" -D "$WORK/data" -A trust -U postgres >/dev/null
"${RUN_AS[@]}" "$BIN/pg_ctl" -D "$WORK/data" -o "-p $PORT -k $WORK -c listen_addresses=''" -l "$WORK/log" -w start >/dev/null
M="$ROOT/docs/migrations"; T="$ROOT/tests/sql"
psql_file() { "${RUN_AS[@]}" "$BIN/psql" -X -q -h "$WORK" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -f "$1"; }
PSQL=("${RUN_AS[@]}" "$BIN/psql" -X -q -A -t -h "$WORK" -p "$PORT" -U postgres -d postgres)
for f in \
  "$T/bloom_student_portal.setup.sql" \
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
  "$T/bloom_student_portal.seed.sql" \
  "$M/20261208120000_bloom_student_portal_manual.sql" \
  "$T/account_deletion.seed.sql" \
  "$M/20261217120000_account_deletion_manual.sql" \
  "$M/20261217120000_account_deletion_manual.sql"; do
  psql_file "$f" >/dev/null 2>"$WORK/err" || { echo "ERRO ao aplicar $(basename "$f")"; cat "$WORK/err"; exit 1; }
done
OUT="$WORK/out"
{
  psql_file "$T/account_deletion.test.sql" | grep -E '^(OK|FAIL|---)' || true
  echo "--- Verificação (_verify.sql)"
  "${PSQL[@]}" -F '|' -f "$M/20261217120000_account_deletion_verify.sql" \
    | awk -F'|' '{ print ($2 == "t" ? "OK    " : "FAIL  ") "verify: " $1 }'
  echo "--- Rollback"
  psql_file "$M/20261217120000_account_deletion_rollback.sql" >/dev/null 2>&1
  psql_file "$M/20261217120000_account_deletion_rollback.sql" >/dev/null 2>&1
  "${PSQL[@]}" -c "select case when to_regprocedure('public.account_deletion_execute(uuid)') is null
      and not exists (select 1 from pg_trigger where tgname = 'account_deletion_profile_guard')
      and exists (select 1 from pg_constraint where conrelid = 'public.billing_subscriptions'::regclass and contype = 'f'
                  and confrelid = 'public.profiles'::regclass and confdeltype = 'r')
      and to_regclass('public.account_deletion_requests') is not null
      and (select count(*) from public.billing_subscriptions) = 4
    then 'OK    rollback (2x): funções e gatilho removidos, FK RESTRICT devolvida, auditoria e cobrança mantidas'
    else 'FAIL  rollback' end"
} 2>&1 | tee "$OUT"
if grep -q '^FAIL' "$OUT" || grep -qi 'ERRO' "$OUT"; then echo "Resultado: HÁ FALHAS"; exit 1; fi
echo "Resultado: $(grep -c '^OK' "$OUT") verificações OK, 0 falhas"
