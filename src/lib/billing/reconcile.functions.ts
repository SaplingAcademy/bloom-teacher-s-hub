import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { getRequestHeader, setResponseHeader } from "@tanstack/react-start/server";

// Same pattern as checkout.functions.ts: the session bearer travels in a header, never in the data.
// Every function requires super_admin on the server (and again in the database).
const adminBearer = createMiddleware({ type: "function" }).client(async ({ next }) => {
  const { supabase } = await import("../supabase");
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session) throw new Error("BILLING_ADMIN_AUTH_REQUIRED");
  return next({ headers: { Authorization: `Bearer ${data.session.access_token}` } });
});

async function stableErrors<T>(run: () => Promise<T>): Promise<T> {
  const { BillingAdminError } = await import("./reconcile-admin.server");
  try {
    return await run();
  } catch (error) {
    // stable codes only: no provider payloads, keys or stack traces reach the browser
    throw new Error(error instanceof BillingAdminError ? error.code : "BILLING_ADMIN_UNAVAILABLE");
  }
}

/** Open billing alerts (pending items) for the administrator. */
export const listBillingAlerts = createServerFn({ method: "POST" })
  .middleware([adminBearer])
  .handler(async () => {
    setResponseHeader("Cache-Control", "no-store");
    const server = await import("./reconcile-admin.server");
    return stableErrors(() => server.listBillingAlerts(getRequestHeader("Authorization")));
  });

/** Reprocesses a stored 'unknown_checkout' event with its original parameters. */
export const reprocessBillingEvent = createServerFn({ method: "POST" })
  .middleware([adminBearer])
  .inputValidator((input: unknown) => {
    const value = (input ?? {}) as { eventId?: unknown; note?: unknown };
    return {
      eventId: String(value.eventId ?? ""),
      note: typeof value.note === "string" ? value.note : "",
    };
  })
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "no-store");
    const server = await import("./reconcile-admin.server");
    return stableErrors(() =>
      server.reprocessBillingEvent(getRequestHeader("Authorization"), data),
    );
  });

/** Closes a pending item with a mandatory note (audited). */
export const resolveBillingAlert = createServerFn({ method: "POST" })
  .middleware([adminBearer])
  .inputValidator((input: unknown) => {
    const value = (input ?? {}) as { alertId?: unknown; note?: unknown };
    return {
      alertId: String(value.alertId ?? ""),
      note: typeof value.note === "string" ? value.note : "",
    };
  })
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "no-store");
    const server = await import("./reconcile-admin.server");
    return stableErrors(() => server.resolveBillingAlert(getRequestHeader("Authorization"), data));
  });

/** Runs the reconciliation now (same switch, mode and environment as the cron). */
export const runBillingReconciliation = createServerFn({ method: "POST" })
  .middleware([adminBearer])
  .handler(async () => {
    setResponseHeader("Cache-Control", "no-store");
    const server = await import("./reconcile-admin.server");
    return stableErrors(() =>
      server.runBillingReconciliationAsAdmin(getRequestHeader("Authorization")),
    );
  });
