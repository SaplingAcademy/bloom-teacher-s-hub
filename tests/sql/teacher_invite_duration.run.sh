#!/usr/bin/env bash
# Testes LOCAIS de 20270103120000 (alterar a duração dos convites) sobre 20270101120000: mesma
# cadeia de teacher_access_invites.run.sh; roda a suíte de 20270101 (regressão), guarda os convites
# existentes, aplica 20270103 duas vezes, confere que nenhum convite mudou, roda
# teacher_invite_duration.test.sql (7/15/30/60 dias, alterar, segurança), as duas verificações e o
# rollback (duas vezes) + reaplicação. NUNCA aponta para o Supabase.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb | tail -1)")"
WORK="$(mktemp -d /tmp/bloom-invdur.XXXXXX)"
PORT="${PGTEST_PORT:-55482}"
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
MIG="$M/20270101120000_teacher_access_invites_manual.sql"
# o Supabase tem auth.users.email_confirmed_at; a simulação da cadeia não
ADDCOL="$WORK/addcol.sql"
echo "alter table auth.users add column if not exists email_confirmed_at timestamptz;" > "$ADDCOL"
chmod a+r "$ADDCOL"
for f in "${CHAIN[@]}" "$M/20261221120000_paywall_hardening_manual.sql" "$T/paywall_read_gate.seed.sql" \
         "$T/paywall_read_gate_rpc.seed.sql" "$M/20261223120000_paywall_read_gate_manual.sql" \
         "$M/20261224120000_paywall_read_gate_rpc_review_manual.sql" "$ADDCOL" "$MIG" "$MIG"; do
  psql_file "$f" >/dev/null 2>"$WORK/err" || { echo "ERRO ao aplicar $(basename "$f")"; cat "$WORK/err"; exit 1; }
done

DUR="$M/20270103120000_teacher_invite_duration_manual.sql"
OUT="$WORK/out"
{
  echo "=== Regressão: suíte de 20270101120000"
  psql_file "$T/teacher_access_invites.test.sql"
  "${PSQL[@]}" -c "create schema if not exists zz_snap; create table zz_snap.invites as select * from public.teacher_access_invites;" >/dev/null
  psql_file "$DUR" >/dev/null
  psql_file "$DUR" >/dev/null
  "${PSQL[@]}" -A -t -c "
    select case when not exists (select * from zz_snap.invites except select * from public.teacher_access_invites)
      and (select count(*) from zz_snap.invites) = (select count(*) from public.teacher_access_invites)
      and (select count(*) from zz_snap.invites) > 0
      then 'OK    aplicar 20270103 (2x) não altera nenhum convite existente'
      else 'FAIL  convites existentes alterados' end"
  echo "=== 20270103120000"
  psql_file "$T/teacher_invite_duration.test.sql"
  echo "--- Verificação 20270101 (_verify.sql)"
  "${PSQL[@]}" -A -t -F '|' -f "$M/20270101120000_teacher_access_invites_verify.sql" \
    | grep -v 'nenhuma RPC sem revisão' | awk -F'|' '{ print ($2 == "t" ? "OK    " : "FAIL  ") "verify: " $1 }'
  echo "--- Verificação 20270103 (_verify.sql)"
  "${PSQL[@]}" -A -t -F '|' -f "$M/20270103120000_teacher_invite_duration_verify.sql" \
    | grep -v 'nenhuma RPC sem revisão' | awk -F'|' '{ print ($2 == "t" ? "OK    " : "FAIL  ") "verify: " $1 }'
  # a cadeia simulada tem RPCs de outros módulos sem revisão; as de convite precisam estar revisadas
  "${PSQL[@]}" -A -t -c "
    select case when not exists (select 1 from public.bloom_read_gate_rpc_review() r where r::text like '%invite%')
      then 'OK    bloqueio de leitura: nenhuma RPC de convite sem revisão (inclui admin_set_teacher_invite_duration)'
      else 'FAIL  RPC de convite sem revisão' end"
  echo "--- Rollback (2x)"
  psql_file "$M/20270103120000_teacher_invite_duration_rollback.sql" >/dev/null
  psql_file "$M/20270103120000_teacher_invite_duration_rollback.sql" >/dev/null
  "${PSQL[@]}" -A -t -c "
    select case when to_regprocedure('public.admin_set_teacher_invite_duration(uuid, integer)') is null
      and not ('admin_set_teacher_invite_duration' = any (bloom_gated.reviewed_open_names()))
      and 'teacher_invite_activate' = any (bloom_gated.reviewed_open_names())
      and not exists (select 1 from public.bloom_read_gate_rpc_review() r where r::text like '%invite%')
      and exists (select 1 from public.teacher_access_invite_actions where action = 'set_duration')
      and (select duration_days from public.teacher_access_invites where email = 'e1@invite.test') = 15
      then 'OK    rollback: função removida, lista revisada restaurada, convites e auditoria mantidos'
      else 'FAIL  rollback' end"
  psql_file "$DUR" >/dev/null
  "${PSQL[@]}" -A -t -c "
    select case when to_regprocedure('public.admin_set_teacher_invite_duration(uuid, integer)') is not null
      and not exists (select 1 from public.bloom_read_gate_rpc_review() r where r::text like '%invite%')
      then 'OK    reaplicação após o rollback' else 'FAIL  reaplicação' end"
} 2>&1 | tee "$OUT"

if grep -q '^ *FAIL' "$OUT" || grep -qi 'ERROR' "$OUT"; then echo "Resultado: HÁ FALHAS"; exit 1; fi
echo "Resultado: $(grep -c '^ *OK' "$OUT") verificações OK, 0 falhas"
