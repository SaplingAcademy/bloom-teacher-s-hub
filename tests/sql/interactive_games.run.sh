#!/usr/bin/env bash
# Testes LOCAIS dos Jogos interativos (20261219120000). Cria um Postgres descartável (UTF-8),
# aplica a cadeia do Bloom Student (para bloom_write_gate_protect / bloom_student_isolate), a migration
# duas vezes, os testes, a verificação, o rollback duas vezes e confere o rollback.
# NUNCA aponta para o Supabase.  Uso: tests/sql/interactive_games.run.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb | tail -1)")"
WORK="$(mktemp -d /tmp/bloom-ig.XXXXXX)"
PORT="${PGTEST_PORT:-55439}"
RUN_AS=()
if [ "$(id -u)" = "0" ]; then chown postgres "$WORK"; RUN_AS=(runuser -u postgres --); fi
cleanup() { "${RUN_AS[@]}" "$BIN/pg_ctl" -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT

"${RUN_AS[@]}" "$BIN/initdb" -D "$WORK/data" -A trust -U postgres -E UTF8 --locale=C.UTF-8 >/dev/null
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
  "$M/20261208120000_bloom_student_portal_manual.sql" \
  "$M/20261219120000_interactive_games_manual.sql" \
  "$M/20261219120000_interactive_games_manual.sql" \
  "$M/20261220120000_interactive_games_crossword_islands_manual.sql" \
  "$M/20261220120000_interactive_games_crossword_islands_manual.sql"; do
  psql_file "$f" >/dev/null 2>"$WORK/err" || { echo "ERRO ao aplicar $(basename "$f")"; cat "$WORK/err"; exit 1; }
done

# Casos de paridade gerados pelo próprio validateGame (TypeScript) para comparar com o servidor.
bun "$T/interactive_games_fixtures.ts" > "$WORK/fixtures.sql"
chmod a+r "$WORK/fixtures.sql"

OUT="$WORK/out"
{
  "${RUN_AS[@]}" "$BIN/psql" -X -q -h "$WORK" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 \
    -v fixtures="$WORK/fixtures.sql" -f "$T/interactive_games.test.sql"
  psql_file "$M/20261219120000_interactive_games_verify.sql" | sed 's/^/VERIFY /'
  psql_file "$M/20261220120000_interactive_games_crossword_islands_verify.sql" | sed 's/^/VERIFY /'
  psql_file "$M/20261220120000_interactive_games_crossword_islands_rollback.sql" >/dev/null 2>&1
  psql_file "$M/20261220120000_interactive_games_crossword_islands_rollback.sql" >/dev/null 2>&1
  "${RUN_AS[@]}" "$BIN/psql" -X -q -t -h "$WORK" -p "$PORT" -U postgres -d postgres -c \
    "select case when not public.interactive_game_crossword_ok(
                   '[{\"id\":\"a\",\"answer\":\"cat\"},{\"id\":\"b\",\"answer\":\"dog\"}]',
                   '{\"rows\":3,\"cols\":3,\"placements\":[{\"id\":\"a\",\"row\":0,\"col\":0,\"dir\":\"across\",\"number\":1},{\"id\":\"b\",\"row\":2,\"col\":0,\"dir\":\"across\",\"number\":2}]}')
             then 'OK    Rollback das ilhas volta a exigir palavras ligadas'
             else 'FAIL  Rollback das ilhas' end"
  psql_file "$M/20261219120000_interactive_games_rollback.sql" >/dev/null 2>&1
  psql_file "$M/20261219120000_interactive_games_rollback.sql" >/dev/null 2>&1
  "${RUN_AS[@]}" "$BIN/psql" -X -q -t -h "$WORK" -p "$PORT" -U postgres -d postgres -c \
    "select case when to_regclass('public.interactive_games') is null
                  and to_regprocedure('public.interactive_game_public(text)') is null
                  and not exists (select 1 from public.bloom_write_gate_unclassified())
             then 'OK    Rollback remove a tabela e as funções'
             else 'FAIL  Rollback' end"
} 2>&1 | tee "$OUT"

if grep -q '^ *FAIL' "$OUT" || grep -qi 'ERROR' "$OUT" || grep -E '^VERIFY' "$OUT" | grep -q '| f'; then
  echo "Resultado: HÁ FALHAS"; exit 1
fi
echo "Resultado: $(grep -c '^ *OK' "$OUT") verificações OK, 0 falhas"
