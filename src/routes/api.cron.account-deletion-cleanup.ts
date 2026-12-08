import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";
import { handleAccountDeletionCleanupCron } from "@/lib/account/account-deletion.server";

/**
 * Retries the removal of Storage files queued by completed account deletions
 * (GET with `Authorization: Bearer <CRON_SECRET>`). Inert (503) without CRON_SECRET; not scheduled
 * by this change. See src/lib/account/account-deletion.server.ts.
 */
export const Route = createFileRoute("/api/cron/account-deletion-cleanup")({
  server: {
    handlers: {
      GET: ({ request }) => handleAccountDeletionCleanupCron(request),
    },
  },
});
