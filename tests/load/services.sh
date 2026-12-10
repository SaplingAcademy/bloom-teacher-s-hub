#!/usr/bin/env bash
# Sobe gateway, simulador da AbacatePay e backend da Bloom (LOCAL).
# Uso: services.sh start|stop|restart-backend|kill-backend
#   restart-backend: reinicia só o backend (como um reinício da instância serverless), mantendo o simulador
#   kill-backend:    derruba o backend com SIGKILL (instância morre no meio de requisições)
set -euo pipefail
L="$(cd "$(dirname "$0")" && pwd)"; ROOT="$L/../.."
LOG="${LOAD_LOG_DIR:-/tmp/bloom-load-logs}"; mkdir -p "$LOG"
CMD="${1:-start}"

stop() { for f in "$LOG"/*.pid; do [ -f "$f" ] && kill "$(cat "$f")" 2>/dev/null || true; rm -f "$f"; done; }

start_backend() {
  # Chave fictícia de produção: o fetch para api.abacatepay.com vai ao simulador e qualquer outro host da
  # AbacatePay é recusado, então nenhuma chamada sai para o gateway real. O modo produção é necessário
  # porque o banco só libera trial confirmado em produção (sandbox nunca concede Pro).
  env -i PATH="$PATH" HOME="$HOME" PORT=3100 LOAD_WORKERS="${LOAD_WORKERS:-1}" \
    ABACATEPAY_SIM_URL=http://127.0.0.1:54400 \
    ABACATEPAY_API_KEY="abc_prod_LOADTEST_fake_key_not_real" ABACATEPAY_ALLOW_PRODUCTION=true VERCEL_ENV=production \
    ABACATEPAY_WEBHOOK_SECRET="$WEBHOOK_SECRET" ABACATEPAY_CARD_TRIAL_PRODUCT_ID=prod_LOADTEST_trial \
    BILLING_CHECKOUT_ENABLED=true BILLING_CHECKOUT_PUBLIC=true BLOOM_APP_URL=https://app.bloom.test \
    SUPABASE_URL=http://127.0.0.1:54321 VITE_SUPABASE_URL=http://127.0.0.1:54321 VITE_SUPABASE_PUBLISHABLE_KEY="$ANON_KEY" \
    SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" \
    node /tmp/bloom-load-backend/backend.mjs >>"$LOG/backend.log" 2>&1 & echo $! >"$LOG/backend.pid"
  for _ in $(seq 1 50); do curl -sf 127.0.0.1:3100/health >/dev/null && break; sleep 0.2; done
  curl -sf 127.0.0.1:3100/health
}

case "$CMD" in
  stop) stop ;;
  kill-backend) kill -9 "$(cat "$LOG/backend.pid")" 2>/dev/null || true ;;
  restart-backend) kill "$(cat "$LOG/backend.pid")" 2>/dev/null || true; sleep 0.3; start_backend ;;
  start)
    stop
    SIGNING_KEY="$(grep -A1 'ABACATEPAY_WEBHOOK_SIGNING_KEY =' "$ROOT/src/lib/billing/abacatepay-webhook.ts" | tail -1 | tr -d ' ";')"
    node "$L/gateway.mjs" >"$LOG/gateway.log" 2>&1 & echo $! >"$LOG/gateway.pid"
    WEBHOOK_SECRET="$WEBHOOK_SECRET" ABACATEPAY_SIGNING_KEY="$SIGNING_KEY" SIM_DEV_MODE="${SIM_DEV_MODE:-false}" \
      node "$L/abacatepay-sim.mjs" >"$LOG/sim.log" 2>&1 & echo $! >"$LOG/sim.pid"
    : >"$LOG/backend.log"
    start_backend && echo " serviços no ar" ;;
  *) echo "uso: $0 start|stop|restart-backend|kill-backend" >&2; exit 2 ;;
esac
