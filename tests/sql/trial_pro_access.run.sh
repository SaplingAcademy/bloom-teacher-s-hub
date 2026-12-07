#!/usr/bin/env bash
# Testes LOCAIS de 20261212120000 (Pro no teste grátis + limite de alunos pelo Pro efetivo).
# Cria um Postgres descartável, aplica a cadeia de planos/cobrança/bloqueio de gravações, um
# teste grátis já em andamento, a migration (duas vezes), os testes, a verificação e o rollback
# (duas vezes). NUNCA aponta para o Supabase.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb | tail -1)")"
WORK="$(mktemp -d /tmp/bloom-tp.XXXXXX)"
PORT="${PGTEST_PORT:-55435}"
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
  "$T/trial_pro_access.seed.sql" \
  "$M/20261212120000_trial_pro_access_manual.sql" \
  "$M/20261212120000_trial_pro_access_manual.sql"; do
  psql_file "$f" >/dev/null 2>"$WORK/err" || { echo "ERRO ao aplicar $(basename "$f")"; cat "$WORK/err"; exit 1; }
done

OUT="$WORK/out"
{
  psql_file "$T/trial_pro_access.test.sql"
  echo "--- Verificação (_verify.sql)"
  "${RUN_AS[@]}" "$BIN/psql" -X -q -A -t -F '|' -h "$WORK" -p "$PORT" -U postgres -d postgres -f "$M/20261212120000_trial_pro_access_verify.sql" \
    | awk -F'|' '{ print ($2 == "t" ? "OK    " : "FAIL  ") "verify: " $1 }'
  psql_file "$M/20261212120000_trial_pro_access_rollback.sql" >/dev/null 2>&1
  psql_file "$M/20261212120000_trial_pro_access_rollback.sql" >/dev/null 2>&1
  echo "--- Rollback"
  "${RUN_AS[@]}" "$BIN/psql" -X -q -A -t -h "$WORK" -p "$PORT" -U postgres -d postgres -c "
    select case when to_regprocedure('public.billing_trial_access(text, timestamptz, timestamptz, timestamptz, timestamptz)') is null
      and not public.teacher_has_pro_access('00000000-0000-0000-0000-0000000000b0')
      and (select count(*) from public.students) > 0
      and position('teacher_has_pro_access' in pg_get_functiondef('public.enforce_free_plan_active_student_limit()'::regprocedure)) = 0
      then 'OK    rollback: versões anteriores restauradas, teste volta a não dar Pro, alunos intactos'
      else 'FAIL  rollback' end"
} 2>&1 | tee "$OUT"

if grep -q '^ *FAIL' "$OUT" || grep -qi 'ERROR' "$OUT"; then echo "Resultado: HÁ FALHAS"; exit 1; fi
echo "Resultado: $(grep -c '^ *OK' "$OUT") verificações OK, 0 falhas"
