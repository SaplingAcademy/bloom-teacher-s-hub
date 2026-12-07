import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";
import { handleReconcileCron } from "@/lib/billing/reconcile.server";

/**
 * AbacatePay reconciliation (Vercel Cron calls GET with `Authorization: Bearer <CRON_SECRET>`).
 * Inert (503) until BILLING_RECONCILE_ENABLED=true, the billing variables and CRON_SECRET exist.
 * See src/lib/billing/reconcile.server.ts.
 */
export const Route = createFileRoute("/api/cron/billing-reconcile")({
  server: {
    handlers: {
      GET: ({ request }) => handleReconcileCron(request),
    },
  },
});
