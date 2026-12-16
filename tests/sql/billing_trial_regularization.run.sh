#!/usr/bin/env bash
# Testes LOCAIS de 20270105120000 (regularização após teste grátis vencido).
# Cria um Postgres descartável, aplica a cadeia de planos/cobrança, o bloqueio de gravações, o Pro
# no teste grátis e a migration (duas vezes); roda os testes, duas corridas REAIS com sessões
# paralelas (cliques simultâneos e dois webhooks de ativação ao mesmo tempo), a verificação e o
# rollback (recusado com duplicatas; aplicado duas vezes depois de tratá-las).
# Nenhuma chamada à AbacatePay, nenhuma cobrança. NUNCA aponta para o Supabase.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb | tail -1)")"
WORK="$(mktemp -d /tmp/bloom-reg.XXXXXX)"
PORT="${PGTEST_PORT:-55441}"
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
  "$M/20261212120000_trial_pro_access_manual.sql" \
  "$M/20261214120000_billing_single_subscription_manual.sql" \
  "$M/20270105120000_billing_trial_regularization_manual.sql" \
  "$M/20270105120000_billing_trial_regularization_manual.sql"; do
  psql_file "$f" >/dev/null 2>"$WORK/err" || { echo "ERRO ao aplicar $(basename "$f")"; cat "$WORK/err"; exit 1; }
done

OUT="$WORK/out"
PSQL=("${RUN_AS[@]}" "$BIN/psql" -X -q -A -t -h "$WORK" -p "$PORT" -U postgres -d postgres)
{
  echo "--- Regressão: testes de 20261214120000 com a função nova"
  # Mudança intencional (nunca dois checkouts pagáveis): onde 20261214 criava um segundo checkout com
  # outro pendente ainda pagável, a função nova pede a desativação comprovada ('retire_required').
  sed -e "s/'action' = 'create', 'Checkout de outro tipo (teste) não reaproveita o pendente'/'action' = 'retire_required', 'Checkout de outro tipo (teste) exige desativar o pendente [20270105]'/" \
      -e "s/'action' = 'create', 'Pendente com mais de 30 min: não é reaproveitado (novo checkout)'/'action' = 'retire_required', 'Pendente com mais de 30 min: desativação comprovada antes de outro [20270105]'/" \
      -e "s/^update public.billing_checkout_leases set expires_at = now() - interval '1 second' where teacher_id = pg_temp.u('a1');/&\\nupdate public.billing_subscriptions set checkout_retired_at = now() where provider_checkout_id = 'bill_a1_1';/" \
      "$T/billing_single_subscription.test.sql" > "$WORK/regression.sql"
  grep -c '\[20270105\]' "$WORK/regression.sql" | awk '{ print ($1 == 2 ? "OK    " : "FAIL  ") "regressão: 2 expectativas trocadas de propósito" }'
  psql_file "$WORK/regression.sql"
  echo "--- Regularização"
  psql_file "$T/billing_trial_regularization.test.sql"

  echo "--- Verificação (_verify.sql)"
  "${PSQL[@]}" -F '|' -f "$M/20270105120000_billing_trial_regularization_verify.sql" \
    | awk -F'|' 'NF == 2 && ($2 == "t" || $2 == "f") { print ($2 == "t" ? "OK    " : "FAIL  ") "verify: " $1 }'

  echo "--- Rollback (duas vezes)"
  psql_file "$M/20270105120000_billing_trial_regularization_rollback.sql" >/dev/null
  psql_file "$M/20270105120000_billing_trial_regularization_rollback.sql" >/dev/null
  "${PSQL[@]}" -c "
    select case when position('regularization_required' in pg_get_functiondef('public.billing_claim_checkout(uuid, boolean, text, boolean, integer)'::regprocedure)) = 0
      and (select count(*) from public.billing_subscriptions where teacher_id::text like '00000000-0000-0000-0000-0000000000b%') >= 5
      and to_regprocedure('public.billing_retire_pending_checkout(uuid, boolean, text)') is null
      and exists (select 1 from information_schema.columns where table_schema = 'public'
                    and table_name = 'billing_subscriptions' and column_name = 'checkout_retired_at')
      then 'OK    rollback: função anterior restaurada, retire removida, coluna e assinaturas mantidas'
      else 'FAIL  rollback' end"
} 2>&1 | tee "$OUT"

if grep -q '^ *FAIL' "$OUT" || grep -qi 'ERROR' "$OUT"; then echo "Resultado: HÁ FALHAS"; exit 1; fi
echo "Resultado: $(grep -c '^ *OK' "$OUT") verificações OK, 0 falhas"
