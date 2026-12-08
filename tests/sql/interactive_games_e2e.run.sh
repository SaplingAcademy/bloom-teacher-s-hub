#!/usr/bin/env bash
# Partidas completas dos 12 jogos pela página pública real (/jogar/$token), desktop (mouse) e celular
# (toque), com as chamadas ao Supabase respondidas pelas funções SQL REAIS (como anon) de um Postgres
# descartável. NUNCA aponta para o Supabase nem para dados reais.
# Uso: tests/sql/interactive_games_e2e.run.sh [pasta-para-screenshots]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb | tail -1)")"
WORK="$(mktemp -d /tmp/bloom-ig-e2e.XXXXXX)"
PORT="${PGTEST_PORT:-55441}"
APP_PORT="${E2E_APP_PORT:-8091}"
SHOTS="${1:-$WORK/shots}"
mkdir -p "$SHOTS"
RUN_AS=()
if [ "$(id -u)" = "0" ]; then chown postgres "$WORK"; RUN_AS=(runuser -u postgres --); fi
VITE_PID=""
cleanup() {
  [ -n "$VITE_PID" ] && kill "$VITE_PID" >/dev/null 2>&1 || true
  "${RUN_AS[@]}" "$BIN/pg_ctl" -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$WORK/data"
}
trap cleanup EXIT

"${RUN_AS[@]}" "$BIN/initdb" -D "$WORK/data" -A trust -U postgres -E UTF8 --locale=C.UTF-8 >/dev/null
"${RUN_AS[@]}" "$BIN/pg_ctl" -D "$WORK/data" -o "-p $PORT -k $WORK -c listen_addresses=''" -l "$WORK/log" -w start >/dev/null
M="$ROOT/docs/migrations"
T="$ROOT/tests/sql"
psql_file() { "${RUN_AS[@]}" "$BIN/psql" -X -q -h "$WORK" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -f "$1"; }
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
  "$M/20261208120000_bloom_student_portal_manual.sql" \
  "$M/20261219120000_interactive_games_manual.sql"; do
  psql_file "$f" >/dev/null 2>"$WORK/err" || { echo "ERRO ao aplicar $(basename "$f")"; cat "$WORK/err"; exit 1; }
done

# Professora de teste cria os 12 jogos (prontos e compartilhados) pelo caminho normal: RLS + gatilho de validação.
{
  echo "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e2', 'e2e@example.test');"
  echo "set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000e2';"
  bun "$T/interactive_games_e2e_seed.ts" sql
} > "$WORK/seed.sql"
bun "$T/interactive_games_e2e_seed.ts" json > "$WORK/games.json"
chmod a+r "$WORK/seed.sql" "$WORK/games.json"
psql_file "$WORK/seed.sql" >/dev/null

# App real (vite) apontando para um Supabase fictício que o Playwright intercepta.
SUPA="https://bloom-e2e.supabase.test"
( cd "$ROOT" && BLOOM_SUPABASE_URL="$SUPA" BLOOM_SUPABASE_PUBLISHABLE_KEY="e2e-public-key" \
    npx vite dev --port "$APP_PORT" --host 127.0.0.1 >"$WORK/vite.log" 2>&1 ) &
VITE_PID=$!
for _ in $(seq 1 60); do curl -s -o /dev/null "http://127.0.0.1:$APP_PORT/" && break; sleep 1; done

PSQL_ARGV="$(node -e 'console.log(JSON.stringify(process.argv.slice(1)))' -- "${RUN_AS[@]}" "$BIN/psql" -h "$WORK" -p "$PORT" -U postgres -d postgres)"
E2E_APP="http://127.0.0.1:$APP_PORT" E2E_SUPABASE="$SUPA" E2E_GAMES="$WORK/games.json" E2E_SHOTS="$SHOTS" \
  E2E_PSQL="$PSQL_ARGV" node "$T/interactive_games_e2e.cjs"
