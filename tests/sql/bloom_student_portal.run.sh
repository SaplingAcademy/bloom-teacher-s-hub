#!/usr/bin/env bash
# Testes LOCAIS do Bloom Student (20261208120000 e ecossistema 20261209120000). Cria um Postgres descartável, aplica a cadeia
# de planos/cobrança, o bloqueio de gravações, a migration do portal (duas vezes), os testes,
# o rollback (duas vezes) e os testes de rollback. NUNCA aponta para o Supabase.
# Uso: tests/sql/bloom_student_portal.run.sh   Saída: linhas OK/FAIL; código 1 se houver FAIL.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb | tail -1)")"
WORK="$(mktemp -d /tmp/bloom-st.XXXXXX)"
PORT="${PGTEST_PORT:-55433}"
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
  "$M/20261208120000_bloom_student_portal_manual.sql"; do
  psql_file "$f" >/dev/null 2>"$WORK/err" || { echo "ERRO ao aplicar $(basename "$f")"; cat "$WORK/err"; exit 1; }
done

OUT="$WORK/out"
{
  psql_file "${TEST_FILE:-$T/bloom_student_portal.test.sql}"
  psql_file "$M/20261208120000_bloom_student_portal_verify.sql" | sed 's/^/VERIFY /' | grep -E 'resumo|auth_trigger|guarda|papel_aluno|schemas_api|pre_requisito' || true
  # ecossistema (20261209120000) sobre o portal já testado: aplica duas vezes, testa, desfaz duas vezes
  for f in "$T/bloom_student_ecosystem.seed.sql" "$M/20261209120000_bloom_student_ecosystem_manual.sql" \
           "$M/20261209120000_bloom_student_ecosystem_manual.sql"; do
    psql_file "$f" >/dev/null 2>"$WORK/err" || { echo "ERRO ao aplicar $(basename "$f")"; cat "$WORK/err"; }
  done
  psql_file "$T/bloom_student_ecosystem.test.sql"
  psql_file "$M/20261209120000_bloom_student_ecosystem_verify.sql" | sed 's/^/VERIFY-ECO /'
  psql_file "$M/20261209120000_bloom_student_ecosystem_rollback.sql" >/dev/null 2>&1
  psql_file "$M/20261209120000_bloom_student_ecosystem_rollback.sql" >/dev/null 2>&1
  psql_file "$T/bloom_student_ecosystem.rollback.test.sql"
  psql_file "$M/20261208120000_bloom_student_portal_rollback.sql" >/dev/null 2>&1
  psql_file "$M/20261208120000_bloom_student_portal_rollback.sql" >/dev/null 2>&1
  psql_file "$T/bloom_student_portal.rollback.test.sql"
} 2>&1 | tee "$OUT"

if grep -q '^FAIL' "$OUT" || grep -qi 'ERROR' "$OUT"; then echo "Resultado: HÁ FALHAS"; exit 1; fi
echo "Resultado: $(grep -c '^OK' "$OUT") verificações OK, 0 falhas"
