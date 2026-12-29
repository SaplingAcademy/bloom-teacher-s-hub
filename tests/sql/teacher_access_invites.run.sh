#!/usr/bin/env bash
# Testes LOCAIS de 20270101120000 (convites de acesso gratuito): Postgres descartável com a cadeia
# do paywall (tests/sql/paywall_audit.chain.sh) + endurecimento + bloqueio de leitura (20261223/24),
# migration aplicada duas vezes, ataques/cenários (teacher_access_invites.test.sql), verificação e
# rollback (duas vezes). NUNCA aponta para o Supabase.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb | tail -1)")"
WORK="$(mktemp -d /tmp/bloom-invites.XXXXXX)"
PORT="${PGTEST_PORT:-55481}"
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

OUT="$WORK/out"
{
  psql_file "$T/teacher_access_invites.test.sql"
  echo "--- Verificação (_verify.sql)"
  "${PSQL[@]}" -A -t -F '|' -f "$M/20270101120000_teacher_access_invites_verify.sql" \
    | grep -v 'nenhuma RPC sem revisão' | awk -F'|' '{ print ($2 == "t" ? "OK    " : "FAIL  ") "verify: " $1 }'
  echo "--- Rollback (2x)"
  psql_file "$M/20270101120000_teacher_access_invites_rollback.sql" >/dev/null
  psql_file "$M/20270101120000_teacher_access_invites_rollback.sql" >/dev/null
  "${PSQL[@]}" -A -t -c "
    select case when to_regprocedure('public.teacher_invite_activate(text)') is null
      and position('teacher_invite' in pg_get_functiondef('public.teacher_has_pro_access(uuid)'::regprocedure)) = 0
      and position('teacher_access_invites' in pg_get_functiondef('public.billing_trial_eligible(uuid, boolean)'::regprocedure)) = 0
      and (select gate from public.billing_access_gate(md5('bloom-invite-nv')::uuid)) = 'subscription_required'
      and (select count(*) from public.teacher_access_invites) > 0
      and not exists (select 1 from public.bloom_read_gate_rpc_review() r where r::text like '%invite%')
      and not ('teacher_invite_activate' = any (bloom_gated.reviewed_open_names()))
      then 'OK    rollback: funções restauradas, acesso por convite encerrado, histórico mantido'
      else 'FAIL  rollback' end"
  psql_file "$MIG" >/dev/null
  "${PSQL[@]}" -A -t -c "
    select case when (select gate from public.billing_access_gate(md5('bloom-invite-nv')::uuid)) = 'ok'
      and not exists (select 1 from public.bloom_read_gate_rpc_review() r where r::text like '%invite%')
      then 'OK    reaplicação após o rollback: convites ativos voltam a valer'
      else 'FAIL  reaplicação' end"
} 2>&1 | tee "$OUT"

if grep -q '^ *FAIL' "$OUT" || grep -qi 'ERROR' "$OUT"; then echo "Resultado: HÁ FALHAS"; exit 1; fi
echo "Resultado: $(grep -c '^ *OK' "$OUT") verificações OK, 0 falhas"
