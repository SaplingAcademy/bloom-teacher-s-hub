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

// ── "Exportar meus dados": works without a subscription (the read paywall blocks the session) ──
const exportBearer = createMiddleware({ type: "function" }).client(async ({ next }) => {
  const { supabase } = await import("../supabase");
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session) throw new Error("DATA_EXPORT_AUTH_REQUIRED");
  return next({ headers: { Authorization: `Bearer ${data.session.access_token}` } });
});

function exportErrorCode(error: unknown, code: string): string {
  return error instanceof Error && /^DATA_EXPORT_[A-Z_]+$/.test(error.message)
    ? error.message
    : code;
}

/** One page of one table of the fixed export list, read by the server for the signed-in teacher. */
export const exportMyDataPage = createServerFn({ method: "POST" })
  .middleware([exportBearer])
  .inputValidator((input: unknown) => {
    const value = (input ?? {}) as { table?: unknown; cursor?: unknown };
    if (typeof value.table !== "string" || value.table.length > 64)
      throw new Error("DATA_EXPORT_INVALID_REQUEST");
    if (value.cursor !== null && value.cursor !== undefined && typeof value.cursor !== "string")
      throw new Error("DATA_EXPORT_INVALID_REQUEST");
    return { table: value.table, cursor: (value.cursor as string | null | undefined) ?? null };
  })
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "no-store");
    const { exportTablePage } = await import("./data-export.server");
    try {
      const page = await exportTablePage(getRequestHeader("Authorization"), data);
      // rows travel as one JSON string (arbitrary table rows; already sanitized on the server)
      return { rows: JSON.stringify(page.rows), status: page.status, next: page.next };
    } catch (error) {
      throw new Error(exportErrorCode(error, "DATA_EXPORT_FAILED"));
    }
  });

/** The signed-in teacher's files in one export bucket (paths relative to their folder). */
export const exportMyDataFiles = createServerFn({ method: "POST" })
  .middleware([exportBearer])
  .inputValidator((input: unknown) => {
    const bucket = (input as { bucket?: unknown } | null)?.bucket;
    if (typeof bucket !== "string" || bucket.length > 64)
      throw new Error("DATA_EXPORT_INVALID_REQUEST");
    return { bucket };
  })
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "no-store");
    const { exportFileList } = await import("./data-export.server");
    try {
      return await exportFileList(getRequestHeader("Authorization"), data);
    } catch (error) {
      throw new Error(exportErrorCode(error, "DATA_EXPORT_FAILED"));
    }
  });

/** Short-lived signed URLs for a few of the signed-in teacher's own files. */
export const exportMyDataFileUrls = createServerFn({ method: "POST" })
  .middleware([exportBearer])
  .inputValidator((input: unknown) => {
    const value = (input ?? {}) as { bucket?: unknown; paths?: unknown };
    if (typeof value.bucket !== "string" || !Array.isArray(value.paths) || value.paths.length > 25)
      throw new Error("DATA_EXPORT_INVALID_REQUEST");
    return { bucket: value.bucket, paths: value.paths as unknown[] };
  })
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "no-store");
    const { exportFileUrls } = await import("./data-export.server");
    try {
      return await exportFileUrls(getRequestHeader("Authorization"), data);
    } catch (error) {
      throw new Error(exportErrorCode(error, "DATA_EXPORT_FAILED"));
    }
  });
