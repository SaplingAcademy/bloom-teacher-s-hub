#!/usr/bin/env bash
# Testes LOCAIS de 20261230120000 (formas de pagamento dos pacotes e Nº de aulas opcional) sobre a
# cadeia de 20261213120000 (onboarding com o bloqueio de gravações). packages.lessons é tornada
# NOT NULL antes, para provar a mudança. Roda também a suíte de 20261213120000 (regressão).
# Cria um Postgres descartável, aplica a cadeia de planos/cobrança, as tabelas do onboarding,
# o bloqueio de gravações, o Pro no teste grátis e a migration (duas vezes); os testes ligam
# require_subscription_for_new_accounts e enforce_write_block SOMENTE neste banco local.
# Depois: verificação e rollback (duas vezes). NUNCA aponta para o Supabase.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb | tail -1)")"
WORK="$(mktemp -d /tmp/bloom-pm.XXXXXX)"
PORT="${PGTEST_PORT:-55437}"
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
  "$T/onboarding_write_gate.seed.sql" \
  "$M/20261207120000_subscription_write_gate_manual.sql" \
  "$M/20261212120000_trial_pro_access_manual.sql" \
  "$M/20261213120000_onboarding_write_gate_manual.sql" \
  "$M/20261213120000_onboarding_write_gate_manual.sql"; do
  psql_file "$f" >/dev/null 2>"$WORK/err" || { echo "ERRO ao aplicar $(basename "$f")"; cat "$WORK/err"; exit 1; }
done
"${RUN_AS[@]}" "$BIN/psql" -X -q -h "$WORK" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c "alter table public.packages alter column lessons set not null" >/dev/null
for f in "$M/20261230120000_package_methods_optional_lessons_manual.sql" "$M/20261230120000_package_methods_optional_lessons_manual.sql"; do
  psql_file "$f" >/dev/null 2>"$WORK/err" || { echo "ERRO ao aplicar $(basename "$f")"; cat "$WORK/err"; exit 1; }
done

OUT="$WORK/out"
{
  echo "=== Regressão: suíte de 20261213120000 com 20261230120000 aplicada"
  psql_file "$T/onboarding_write_gate.test.sql"
  echo "=== 20261230120000"
  psql_file "$T/package_methods_optional_lessons.test.sql"
  echo "--- Verificação (_verify.sql)"
  "${RUN_AS[@]}" "$BIN/psql" -X -q -A -t -F '|' -h "$WORK" -p "$PORT" -U postgres -d postgres -f "$M/20261230120000_package_methods_optional_lessons_verify.sql" \
    | awk -F'|' '{ print ($2 == "t" ? "OK    " : "FAIL  ") "verify: " $1 }'
  psql_file "$M/20261230120000_package_methods_optional_lessons_rollback.sql" >/dev/null 2>&1
  psql_file "$M/20261230120000_package_methods_optional_lessons_rollback.sql" >/dev/null 2>&1
  echo "--- Rollback"
  "${RUN_AS[@]}" "$BIN/psql" -X -q -A -t -h "$WORK" -p "$PORT" -U postgres -d postgres -c "
    select case when position('%L%s' in pg_get_functiondef('public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)'::regprocedure)) > 0
      and position('v_method' in pg_get_functiondef('public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)'::regprocedure)) = 0
      and has_function_privilege('authenticated', 'public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)', 'execute')
      and not has_function_privilege('anon', 'public.bloom_onboarding_initial_setup(jsonb, numeric, jsonb)', 'execute')
      and (select is_nullable = 'YES' from information_schema.columns where table_schema = 'public' and table_name = 'packages' and column_name = 'lessons')
      and (select method from public.packages where name = 'Curso livre') = 'PIX | Barter | Vale-presente'
      then 'OK    rollback: RPC de 20261213120000 restaurado, lessons segue aceitando vazio, dados mantidos'
      else 'FAIL  rollback' end"
} 2>&1 | tee "$OUT"

if grep -q '^ *FAIL' "$OUT" || grep -qi 'ERROR' "$OUT"; then echo "Resultado: HÁ FALHAS"; exit 1; fi
echo "Resultado: $(grep -c '^ *OK' "$OUT") verificações OK, 0 falhas"
