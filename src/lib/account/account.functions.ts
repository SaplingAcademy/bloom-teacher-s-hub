import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { getRequestHeader, setResponseHeader } from "@tanstack/react-start/server";

// Same pattern as billing: the session bearer travels in a header, never in the RPC data, and the
// server never accepts an account id from the browser.
const accountBearer = createMiddleware({ type: "function" }).client(async ({ next }) => {
  const { supabase } = await import("../supabase");
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session) throw new Error("ACCOUNT_DELETION_AUTH_REQUIRED");
  return next({ headers: { Authorization: `Bearer ${data.session.access_token}` } });
});

/** Subscription state shown in the "delete my account" confirmation window. */
export const getAccountDeletionPreview = createServerFn({ method: "POST" })
  .middleware([accountBearer])
  .handler(async () => {
    setResponseHeader("Cache-Control", "no-store");
    const { getAccountDeletionPreview: preview, AccountDeletionError } =
      await import("./account-deletion.server");
    try {
      return await preview(getRequestHeader("Authorization"));
    } catch (error) {
      throw new Error(
        error instanceof AccountDeletionError ? error.code : "ACCOUNT_DELETION_UNAVAILABLE",
      );
    }
  });

/** Cancels any subscription that could still charge, then deletes the signed-in teacher's account. */
export const deleteMyAccount = createServerFn({ method: "POST" })
  .middleware([accountBearer])
  .inputValidator((input: unknown) => {
    const confirmation = (input as { confirmation?: unknown } | null)?.confirmation;
    if (typeof confirmation !== "string" || confirmation.length > 20)
      throw new Error("ACCOUNT_DELETION_CONFIRMATION_REQUIRED");
    return { confirmation };
  })
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "no-store");
    const { deleteMyAccount: run, AccountDeletionError } =
      await import("./account-deletion.server");
    try {
      return await run(getRequestHeader("Authorization"), data.confirmation);
    } catch (error) {
      // stable codes only: no provider payloads, keys or database messages reach the browser
      throw new Error(
        error instanceof AccountDeletionError ? error.code : "ACCOUNT_DELETION_FAILED",
      );
    }
  });
