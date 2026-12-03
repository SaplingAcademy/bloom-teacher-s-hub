import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";
import { handleAbacatePayWebhook } from "@/lib/billing/abacatepay-webhook.server";

/**
 * AbacatePay webhook receiver (subscription events). Inert until the billing environment
 * variables exist (503), and production events stay refused unless explicitly enabled.
 * See src/lib/billing/abacatepay-webhook.server.ts.
 */
export const Route = createFileRoute("/api/webhooks/abacatepay")({
  server: {
    handlers: {
      POST: ({ request }) => handleAbacatePayWebhook(request),
    },
  },
});
