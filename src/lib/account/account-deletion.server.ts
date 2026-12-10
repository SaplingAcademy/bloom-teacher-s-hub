/**
 * "Excluir minha conta" (Meu Perfil) — server only, service role.
 *
 * The teacher is identified ONLY from the session bearer (never an id sent by the browser), must
 * have signed in again in the last few minutes (password or Google) and type the confirmation word.
 * Order, each step recorded in public.account_deletion_requests:
 *   1. Billing, checked against the REAL AbacatePay state (never the age of a row):
 *      - every subscription that could still charge is read at AbacatePay; if not already
 *        cancelled there it is cancelled (same API call as the teacher cancellation) and read
 *        again: only a cancellation the gateway reports counts as confirmed;
 *      - every checkout still 'pending' in Bloom is read at AbacatePay: EXPIRED/CANCELLED (with no
 *        live subscription created from it) counts as resolved. AbacatePay subscription checkouts
 *        never expire (PENDING until paid), so an abandoned PENDING checkout with no subscription is
 *        deleted at AbacatePay (POST /subscriptions/checkouts/delete: the link stops accepting
 *        payment) and read again. A subscription Bloom has not registered yet (payment in
 *        progress), a failed read or any unknown state STOPS the deletion. Nothing is refunded.
 *   2. account_deletion_execute: ONE database transaction re-checks the billing result, queues the
 *      teacher's Storage objects in account_deletion_storage_queue and deletes the account and its
 *      data (billing history is retained by law). A failure rolls everything back: the account and
 *      ALL files stay intact, and a new attempt starts again from step 1.
 *   3. Only after that commit the queued files are removed through the Storage API. Storage and
 *      PostgreSQL are NOT one transaction: a failed removal leaves the item queued (request
 *      'cleanup_pending'), never an active account without files; the queue is retried by
 *      /api/cron/account-deletion-cleanup (CRON_SECRET) and every retry is idempotent.
 * Logs carry only the request id, counts and stable codes (no names, e-mails, keys or payloads).
 */
import { createClient } from "@supabase/supabase-js";
import {
  cancelSubscriptionAtProvider,
  deleteCheckoutAtProvider,
  readCheckoutConfig,
  type CheckoutConfig,
} from "../billing/abacatepay-checkout.server";
import {
  gatewayReaderFor,
  MIN_CRON_SECRET_LENGTH,
  type GatewayReader,
} from "../billing/reconcile.server";
import type { GatewaySubscription } from "../billing/reconcile";
import { normalizeSupabaseUrl, readPublicSupabaseEnv } from "../supabase-public-env";
import { isRecentAuthentication, REAUTH_MAX_AGE_S } from "./account-security";

export type AccountDeletionErrorCode =
  | "ACCOUNT_DELETION_AUTH_REQUIRED"
  | "ACCOUNT_DELETION_REAUTH_REQUIRED"
  | "ACCOUNT_DELETION_CONFIRMATION_REQUIRED"
  | "ACCOUNT_DELETION_UNAVAILABLE"
  | "ACCOUNT_DELETION_NOT_ALLOWED"
  | "ACCOUNT_DELETION_IN_PROGRESS"
  | "BILLING_UNAVAILABLE"
  | "BILLING_CANCEL_FAILED"
  | "BILLING_STATUS_UNAVAILABLE"
  | "BILLING_CANCEL_UNCONFIRMED"
  | "BILLING_CHECKOUT_PENDING"
  | "BILLING_CHECKOUT_UNCONFIRMED"
  | "BILLING_OTHER_ENVIRONMENT"
  | "ACCOUNT_DELETION_FAILED";

export class AccountDeletionError extends Error {
  constructor(readonly code: AccountDeletionErrorCode) {
    super(code);
  }
}

/** Words accepted as the typed confirmation (pt / en UI). */
export const ACCOUNT_DELETION_CONFIRM_WORDS = ["EXCLUIR", "DELETE"] as const;
/** A sign-in (password or Google) older than this must be repeated before deleting. */
export const ACCOUNT_DELETION_REAUTH_MAX_AGE_S = REAUTH_MAX_AGE_S;
/** Checkout states AbacatePay reports for a checkout that can no longer be paid. */
export const CLOSED_CHECKOUT_STATUSES: readonly string[] = ["EXPIRED", "CANCELLED", "CANCELED"];
/** Storage API removal batch. */
const STORAGE_CHUNK = 100;

export interface BillingRow {
  id: string;
  devMode: boolean;
  status: string;
  providerSubscriptionId: string | null;
  providerCheckoutId: string | null;
  cancelRequestedAt: string | null;
  createdAt: string;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
}

type RpcResult = { data: unknown; error: { code?: string; message?: string } | null };

export interface AccountDeletionDeps {
  now: () => Date;
  /** Validates the bearer with Supabase Auth; null = invalid/expired session. */
  identify: (bearer: string) => Promise<{ userId: string } | null>;
  billingConfig: () => CheckoutConfig | null;
  listBilling: (teacherId: string) => Promise<BillingRow[]>;
  cancelAtProvider: typeof cancelSubscriptionAtProvider;
  /** Closes an abandoned PENDING checkout at AbacatePay (the link stops accepting payment). */
  deleteCheckout: typeof deleteCheckoutAtProvider;
  /** Read-only AbacatePay lookups with the configured key. */
  gateway: (config: CheckoutConfig) => GatewayReader;
  rpc: (fn: string, args: Record<string, unknown>) => Promise<RpcResult>;
  removeFiles: (bucket: string, names: string[]) => Promise<boolean>;
  log: (message: string, detail: Record<string, unknown>) => void;
}

// ---------------------------------------------------------------------------------------------
// Pure helpers

/** A row that AbacatePay could still charge (the database only marks it cancelled from a webhook). */
export function canStillCharge(row: BillingRow): boolean {
  return row.providerSubscriptionId !== null && row.status !== "cancelled";
}

/** A checkout Bloom registered that has not become a subscription in Bloom (any age). */
export function isOpenCheckout(row: BillingRow): boolean {
  return row.status === "pending" && row.providerSubscriptionId === null;
}

/** The gateway itself reports the cancellation (status or cancellation date): no future charge. */
export function isCancelledAtGateway(sub: GatewaySubscription): boolean {
  return sub.status === "CANCELLED" || sub.canceledAt !== null;
}

export interface SubscriptionNotice {
  /** What the confirmation window tells the teacher. */
  state: "none" | "trial" | "active" | "cancel_pending";
  accessUntil: string | null;
  checkoutPending: boolean;
}

/** Summary for the confirmation window: only rows that can matter in this environment. */
export function subscriptionNotice(
  rows: BillingRow[],
  devMode: boolean,
  now: Date,
): SubscriptionNotice {
  const inScope = (row: BillingRow) => row.devMode === devMode || !row.devMode;
  const relevant = rows.filter((row) => canStillCharge(row) && inScope(row));
  // informative only: the server confirms the checkout state at AbacatePay before deleting
  const checkoutPending = rows.some((row) => isOpenCheckout(row) && inScope(row));
  void now;
  if (!relevant.length) return { state: "none", accessUntil: null, checkoutPending };
  const latest = [...relevant].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  const state = relevant.every((row) => row.cancelRequestedAt !== null)
    ? "cancel_pending"
    : latest.status === "trialing"
      ? "trial"
      : "active";
  return {
    state,
    accessUntil: latest.status === "trialing" ? latest.trialEndsAt : latest.currentPeriodEnd,
    checkoutPending,
  };
}

/** Stable code stored in the audit row (never a raw database message). */
export function auditErrorCode(error: { code?: string; message?: string } | null): string {
  const message = error?.message ?? "";
  const known = message.match(/\b(ACCOUNT_DELETION_[A-Z_]+(?::[a-z0-9_]+)?)/);
  if (known) return known[1].slice(0, 120);
  return `DB_${(error?.code ?? "UNKNOWN").replace(/[^A-Za-z0-9]/g, "")}`.slice(0, 120);
}

const isMissingFunction = (error: RpcResult["error"]) =>
  error?.code === "PGRST202" ||
  error?.code === "42883" ||
  /could not find the function/i.test(error?.message ?? "");

function bearerOf(authorization: string | undefined): string {
  const bearer = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!bearer) throw new AccountDeletionError("ACCOUNT_DELETION_AUTH_REQUIRED");
  return bearer;
}

// ---------------------------------------------------------------------------------------------
// Default dependencies (service role; only on the server)

function readServerConfig() {
  const env = process.env;
  const publicEnv = readPublicSupabaseEnv(env);
  const url = normalizeSupabaseUrl(publicEnv.url);
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !publicEnv.publishableKey || !serviceRoleKey) return null;
  return { url, publishableKey: publicEnv.publishableKey, serviceRoleKey };
}

const sessionOptions = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
};

function defaultDeps(): AccountDeletionDeps {
  const config = readServerConfig();
  if (!config) throw new AccountDeletionError("ACCOUNT_DELETION_UNAVAILABLE");
  const admin = createClient(config.url, config.serviceRoleKey, sessionOptions);
  return {
    now: () => new Date(),
    async identify(bearer) {
      const client = createClient(config.url, config.publishableKey, sessionOptions);
      const { data, error } = await client.auth.getUser(bearer);
      return error || !data.user ? null : { userId: data.user.id };
    },
    billingConfig() {
      const result = readCheckoutConfig();
      return result.ok ? result.config : null;
    },
    async listBilling(teacherId) {
      const { data, error } = await admin
        .from("billing_subscriptions")
        .select(
          "id, dev_mode, status, provider_subscription_id, provider_checkout_id, cancel_requested_at, created_at, trial_ends_at, current_period_end",
        )
        .eq("teacher_id", teacherId);
      if (error) throw new AccountDeletionError("BILLING_UNAVAILABLE");
      const text = (value: unknown) => (typeof value === "string" ? value : null);
      return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
        id: String(row.id),
        devMode: row.dev_mode === true,
        status: String(row.status),
        providerSubscriptionId: text(row.provider_subscription_id),
        providerCheckoutId: text(row.provider_checkout_id),
        cancelRequestedAt: text(row.cancel_requested_at),
        createdAt: String(row.created_at),
        trialEndsAt: text(row.trial_ends_at),
        currentPeriodEnd: text(row.current_period_end),
      }));
    },
    cancelAtProvider: cancelSubscriptionAtProvider,
    deleteCheckout: deleteCheckoutAtProvider,
    gateway: (billing) => gatewayReaderFor(billing.apiKey),
    rpc: async (fn, args) => {
      const { data, error } = await admin.rpc(fn, args);
      return { data, error };
    },
    async removeFiles(bucket, names) {
      const { error } = await admin.storage.from(bucket).remove(names);
      return !error;
    },
    log: (message, detail) => console.info(`[account-deletion] ${message}`, JSON.stringify(detail)),
  };
}

function resolve(overrides: Partial<AccountDeletionDeps>): AccountDeletionDeps {
  const needsDefaults = [
    "now",
    "identify",
    "billingConfig",
    "listBilling",
    "cancelAtProvider",
    "deleteCheckout",
    "gateway",
    "rpc",
    "removeFiles",
    "log",
  ].some((key) => !(key in overrides));
  return {
    ...(needsDefaults ? defaultDeps() : ({} as AccountDeletionDeps)),
    ...overrides,
  } as AccountDeletionDeps;
}

async function identifyTeacher(authorization: string | undefined, deps: AccountDeletionDeps) {
  const bearer = bearerOf(authorization);
  const identity = await deps.identify(bearer);
  if (!identity) throw new AccountDeletionError("ACCOUNT_DELETION_AUTH_REQUIRED");
  return { bearer, teacherId: identity.userId };
}

// ---------------------------------------------------------------------------------------------
// Public operations

/** What the confirmation window shows: subscription state and whether a checkout is pending. */
export async function getAccountDeletionPreview(
  authorization: string | undefined,
  overrides: Partial<AccountDeletionDeps> = {},
): Promise<SubscriptionNotice> {
  const deps = resolve(overrides);
  const { teacherId } = await identifyTeacher(authorization, deps);
  const rows = await deps.listBilling(teacherId);
  return subscriptionNotice(rows, deps.billingConfig()?.devMode ?? false, deps.now());
}

export async function deleteMyAccount(
  authorization: string | undefined,
  confirmation: unknown,
  overrides: Partial<AccountDeletionDeps> = {},
): Promise<{ deleted: true }> {
  const deps = resolve(overrides);
  const { bearer, teacherId } = await identifyTeacher(authorization, deps);
  if (
    typeof confirmation !== "string" ||
    !(ACCOUNT_DELETION_CONFIRM_WORDS as readonly string[]).includes(
      confirmation.trim().toUpperCase(),
    )
  )
    throw new AccountDeletionError("ACCOUNT_DELETION_CONFIRMATION_REQUIRED");
  if (!isRecentAuthentication(bearer, deps.now()))
    throw new AccountDeletionError("ACCOUNT_DELETION_REAUTH_REQUIRED");

  const begin = await deps.rpc("account_deletion_begin", { p_teacher: teacherId });
  if (begin.error) {
    if (isMissingFunction(begin.error))
      throw new AccountDeletionError("ACCOUNT_DELETION_UNAVAILABLE");
    if (/ACCOUNT_DELETION_(NOT_TEACHER|ADMIN)/.test(begin.error.message ?? ""))
      throw new AccountDeletionError("ACCOUNT_DELETION_NOT_ALLOWED");
    throw new AccountDeletionError("ACCOUNT_DELETION_FAILED");
  }
  const started = (begin.data ?? {}) as { busy?: boolean; request_id?: string; attempt?: number };
  if (started.busy || !started.request_id)
    throw new AccountDeletionError("ACCOUNT_DELETION_IN_PROGRESS");
  const requestId = started.request_id;

  const fail = async (code: AccountDeletionErrorCode, auditCode: string = code): Promise<never> => {
    await deps
      .rpc("account_deletion_mark", {
        p_request: requestId,
        p_status: "failed",
        p_error: auditCode,
      })
      .catch(() => undefined);
    deps.log("failed", { requestId, code: auditCode });
    throw new AccountDeletionError(code);
  };

  try {
    // 1. Billing: confirmed against AbacatePay; nothing is deleted while a charge could happen.
    const rows = await deps.listBilling(teacherId);
    const billing = await clearBilling(rows, deps);
    if (!billing.ok) return await fail(billing.code);
    const marked = await deps.rpc("account_deletion_mark", {
      p_request: requestId,
      p_status: "billing_cleared",
      p_summary: billing.summary,
    });
    if (marked.error) return await fail("ACCOUNT_DELETION_FAILED", auditErrorCode(marked.error));
    deps.log("billing cleared", {
      requestId,
      cancelled: billing.summary.cancelled,
      alreadyCancelled: billing.summary.already_cancelled,
      checkoutsResolved: billing.summary.checkouts_resolved.length,
    });

    // 2. Account and data: one database transaction (files are only queued here).
    const executed = await deps.rpc("account_deletion_execute", { p_request: requestId });
    if (executed.error)
      return await fail("ACCOUNT_DELETION_FAILED", auditErrorCode(executed.error));
  } catch (error) {
    if (error instanceof AccountDeletionError) throw error;
    return await fail("ACCOUNT_DELETION_FAILED");
  }

  // 3. The account no longer exists: files are removed after the commit. A failure here never
  //    reports the account as active; the items stay queued for the cleanup retry.
  const cleanup = await cleanupQueuedFiles(requestId, deps).catch(() => ({
    removed: 0,
    failed: 1,
  }));
  deps.log("completed", {
    requestId,
    filesRemoved: cleanup.removed,
    filesPending: cleanup.failed > 0,
  });
  return { deleted: true };
}

// ---------------------------------------------------------------------------------------------
// Billing confirmation (AbacatePay)

export interface BillingClearance {
  resolved: string[];
  checkouts_resolved: string[];
  dev_mode: boolean;
  cancelled: number;
  already_cancelled: number;
  /** Abandoned PENDING checkouts closed at AbacatePay during this deletion. */
  checkouts_deleted: number;
}

type Clearance =
  | { ok: true; summary: BillingClearance }
  | { ok: false; code: AccountDeletionErrorCode };

/**
 * Confirms with AbacatePay that no charge can happen after the deletion. Fail closed: any read
 * failure or state that cannot be confirmed stops the deletion. Only a subscription of THIS teacher
 * (its id comes from Bloom's own record) is cancelled; checkouts are never cancelled or refunded.
 */
export async function clearBilling(
  rows: BillingRow[],
  deps: Pick<AccountDeletionDeps, "billingConfig" | "cancelAtProvider" | "deleteCheckout" | "gateway">,
): Promise<Clearance> {
  const config = deps.billingConfig();
  const devMode = config?.devMode ?? false;
  const summary: BillingClearance = {
    resolved: [],
    checkouts_resolved: [],
    dev_mode: devMode,
    cancelled: 0,
    already_cancelled: 0,
    checkouts_deleted: 0,
  };
  const stop = (code: AccountDeletionErrorCode): Clearance => ({ ok: false, code });
  for (const row of rows) {
    const live = canStillCharge(row);
    if (!live && !isOpenCheckout(row)) continue;
    if (row.devMode !== devMode) {
      // a production row can only be checked with the production key
      if (!row.devMode) return stop("BILLING_OTHER_ENVIRONMENT");
      continue; // Modo Teste row seen from production: never charges real money
    }
    if (!config) return stop("BILLING_UNAVAILABLE");
    const gateway = deps.gateway(config);
    const sameEnvironment = (value: boolean | null) => value === null || value === devMode;
    try {
      if (live) {
        const id = row.providerSubscriptionId!;
        const before = await gateway.getSubscription(id);
        if (before === "not_found" || !sameEnvironment(before.devMode))
          return stop("BILLING_CANCEL_UNCONFIRMED");
        if (isCancelledAtGateway(before)) {
          summary.already_cancelled += 1;
          summary.resolved.push(row.id);
          continue;
        }
        const result = await deps.cancelAtProvider(id, config);
        if (!result.ok && !result.alreadyInactive) return stop("BILLING_CANCEL_FAILED");
        const after = await gateway.getSubscription(id);
        if (after === "not_found" || !isCancelledAtGateway(after))
          return stop("BILLING_CANCEL_UNCONFIRMED");
        summary.cancelled += 1;
        summary.resolved.push(row.id);
        continue;
      }
      // open checkout: resolved only when AbacatePay confirms it can no longer be paid — its age
      // never decides. Subscription checkouts do not expire at AbacatePay (PENDING until paid), so an
      // abandoned one is deleted there (documented endpoint: the link stops accepting payment) and
      // read again; a payment already in progress keeps the deletion waiting for its webhook.
      const checkoutId = row.providerCheckoutId;
      if (!checkoutId) return stop("BILLING_CHECKOUT_UNCONFIRMED");
      const subscriptions = await gateway.listCheckoutSubscriptions(checkoutId);
      const checkout = await gateway.getCheckout(checkoutId);
      if (!checkout || !sameEnvironment(checkout.devMode))
        return stop("BILLING_CHECKOUT_UNCONFIRMED");
      if (subscriptions.length > 0) {
        // paid at the gateway but not registered in Bloom yet: wait for the confirmation
        if (!subscriptions.every(isCancelledAtGateway)) return stop("BILLING_CHECKOUT_PENDING");
      } else if (checkout.status === "PENDING") {
        const deleted = await deps.deleteCheckout(checkoutId, config);
        // paid in the meantime (or still being paid): never resolved by a guess
        const after = await gateway.listCheckoutSubscriptions(checkoutId);
        if (after.length > 0 && !after.every(isCancelledAtGateway))
          return stop("BILLING_CHECKOUT_PENDING");
        if (!deleted.ok) {
          const again = await gateway.getCheckout(checkoutId);
          if (again && again.status === "PENDING") return stop("BILLING_CHECKOUT_PENDING");
          if (again && !CLOSED_CHECKOUT_STATUSES.includes(again.status))
            return stop("BILLING_CHECKOUT_UNCONFIRMED");
        }
        summary.checkouts_deleted += 1;
      } else if (!CLOSED_CHECKOUT_STATUSES.includes(checkout.status)) {
        return stop("BILLING_CHECKOUT_UNCONFIRMED");
      }
      summary.checkouts_resolved.push(row.id);
    } catch {
      return stop("BILLING_STATUS_UNAVAILABLE");
    }
  }
  return { ok: true, summary };
}

// ---------------------------------------------------------------------------------------------
// Storage cleanup after the commit (recoverable queue)

type QueuedFile = { request_id: string; bucket_id: string; name: string };

/**
 * Removes queued files of deleted accounts (one request, or every pending one when null). Each
 * successful batch is removed from the queue; a failed batch stays queued with its error code.
 * Removing a file that is already gone succeeds, so retries are idempotent.
 */
export async function cleanupQueuedFiles(
  requestId: string | null,
  deps: Pick<AccountDeletionDeps, "rpc" | "removeFiles" | "log">,
  limit = 1000,
): Promise<{ removed: number; failed: number }> {
  const listed = await deps.rpc("account_deletion_storage_pending", {
    p_request: requestId,
    p_limit: limit,
  });
  if (listed.error) throw new AccountDeletionError("ACCOUNT_DELETION_FAILED");
  const groups = new Map<string, QueuedFile[]>();
  for (const item of (listed.data ?? []) as QueuedFile[]) {
    const key = `${item.request_id}\u0000${item.bucket_id}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  let removed = 0;
  let failed = 0;
  for (const items of groups.values()) {
    const { request_id: request, bucket_id: bucket } = items[0];
    for (let i = 0; i < items.length; i += STORAGE_CHUNK) {
      const names = items.slice(i, i + STORAGE_CHUNK).map((item) => item.name);
      const ok = await deps.removeFiles(bucket, names).catch(() => false);
      const done = await deps.rpc("account_deletion_storage_done", {
        p_request: request,
        p_bucket: bucket,
        p_names: names,
        p_error: ok ? null : "STORAGE_REMOVE_FAILED",
      });
      if (ok && !done.error) removed += names.length;
      else failed += names.length;
    }
  }
  if (failed) deps.log("storage cleanup pending", { requestId, failed });
  return { removed, failed };
}

/**
 * Retry endpoint for the cleanup queue: GET with `Authorization: Bearer <CRON_SECRET>`. Inert (503)
 * without a CRON_SECRET of 32+ characters or the service configuration; counts only in the reply.
 */
export async function handleAccountDeletionCleanupCron(
  request: Request,
  overrides: Partial<AccountDeletionDeps> & { cronSecret?: string | null } = {},
): Promise<Response> {
  const json = (status: number, body: Record<string, unknown>) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  const { cronSecret: secretOverride, ...depOverrides } = overrides;
  const cronSecret = "cronSecret" in overrides ? secretOverride : process.env.CRON_SECRET?.trim();
  if (!cronSecret || cronSecret.length < MIN_CRON_SECRET_LENGTH)
    return json(503, { error: "not_configured" });
  const { safeEqual } = await import("../billing/abacatepay-webhook");
  if (!safeEqual(request.headers.get("authorization") ?? "", `Bearer ${cronSecret}`))
    return json(401, { error: "unauthorized" });
  let deps: AccountDeletionDeps;
  try {
    deps = resolve(depOverrides);
  } catch {
    return json(503, { error: "not_configured" });
  }
  try {
    const result = await cleanupQueuedFiles(null, deps);
    return json(result.failed ? 500 : 200, result);
  } catch {
    return json(500, { error: "cleanup_failed" });
  }
}
