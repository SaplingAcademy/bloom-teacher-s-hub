/**
 * "Excluir minha conta" (Meu Perfil) — server only, service role.
 *
 * The teacher is identified ONLY from the session bearer (never an id sent by the browser), must
 * have signed in again in the last few minutes (password or Google) and type the confirmation word.
 * Order, each step recorded in public.account_deletion_requests:
 *   1. every AbacatePay subscription that could still charge is cancelled (same API call as the
 *      teacher cancellation); any failure stops here and nothing is deleted;
 *   2. the teacher's Storage files (and those of the student accesses they created) are removed;
 *   3. account_deletion_execute deletes the account and its data in ONE database transaction
 *      (billing history is retained by law). A failure there leaves the account intact.
 * Logs carry only the request id, counts and stable codes (no names, e-mails, keys or payloads).
 */
import { createClient } from "@supabase/supabase-js";
import {
  cancelSubscriptionAtProvider,
  readCheckoutConfig,
  type CheckoutConfig,
} from "../billing/abacatepay-checkout.server";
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
  | "BILLING_CHECKOUT_PENDING"
  | "BILLING_OTHER_ENVIRONMENT"
  | "STORAGE_CLEANUP_FAILED"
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
/** Same window the database enforces for a checkout that may still turn into a subscription. */
export const ACCOUNT_DELETION_PENDING_CHECKOUT_HOURS = 24;

export interface BillingRow {
  id: string;
  devMode: boolean;
  status: string;
  providerSubscriptionId: string | null;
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

export function hasRecentPendingCheckout(rows: BillingRow[], now: Date): boolean {
  const limit = now.getTime() - ACCOUNT_DELETION_PENDING_CHECKOUT_HOURS * 3_600_000;
  return rows.some((row) => row.status === "pending" && Date.parse(row.createdAt) > limit);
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
  const relevant = rows.filter(
    (row) => canStillCharge(row) && (row.devMode === devMode || !row.devMode),
  );
  const checkoutPending = hasRecentPendingCheckout(rows, now);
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
          "id, dev_mode, status, provider_subscription_id, cancel_requested_at, created_at, trial_ends_at, current_period_end",
        )
        .eq("teacher_id", teacherId);
      if (error) throw new AccountDeletionError("BILLING_UNAVAILABLE");
      const text = (value: unknown) => (typeof value === "string" ? value : null);
      return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
        id: String(row.id),
        devMode: row.dev_mode === true,
        status: String(row.status),
        providerSubscriptionId: text(row.provider_subscription_id),
        cancelRequestedAt: text(row.cancel_requested_at),
        createdAt: String(row.created_at),
        trialEndsAt: text(row.trial_ends_at),
        currentPeriodEnd: text(row.current_period_end),
      }));
    },
    cancelAtProvider: cancelSubscriptionAtProvider,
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
    // 1. Billing: nothing is deleted while a charge could still happen.
    const rows = await deps.listBilling(teacherId);
    if (hasRecentPendingCheckout(rows, deps.now())) return await fail("BILLING_CHECKOUT_PENDING");
    const billing = deps.billingConfig();
    const devMode = billing?.devMode ?? false;
    const resolved: string[] = [];
    let cancelled = 0;
    let alreadyInactive = 0;
    for (const row of rows.filter(canStillCharge)) {
      if (row.devMode !== devMode) {
        // a production subscription can only be cancelled with the production key
        if (!row.devMode) return await fail("BILLING_OTHER_ENVIRONMENT");
        continue; // Modo Teste row seen from production: never charges real money
      }
      if (!billing) return await fail("BILLING_UNAVAILABLE");
      const result = await deps.cancelAtProvider(row.providerSubscriptionId!, billing);
      if (result.ok) cancelled += 1;
      else if (result.alreadyInactive) alreadyInactive += 1;
      else return await fail("BILLING_CANCEL_FAILED");
      resolved.push(row.id);
    }
    const summary = { resolved, dev_mode: devMode, cancelled, already_inactive: alreadyInactive };
    const marked = await deps.rpc("account_deletion_mark", {
      p_request: requestId,
      p_status: "billing_cleared",
      p_summary: summary,
    });
    if (marked.error) return await fail("ACCOUNT_DELETION_FAILED", auditErrorCode(marked.error));
    deps.log("billing cleared", { requestId, cancelled, alreadyInactive });

    // 2. Files (Storage API: the database never deletes objects directly).
    const listed = await deps.rpc("account_deletion_storage_objects", { p_request: requestId });
    if (listed.error) return await fail("STORAGE_CLEANUP_FAILED", auditErrorCode(listed.error));
    const byBucket = new Map<string, string[]>();
    for (const item of (listed.data ?? []) as { bucket_id: string; name: string }[]) {
      byBucket.set(item.bucket_id, [...(byBucket.get(item.bucket_id) ?? []), item.name]);
    }
    let removed = 0;
    for (const [bucket, names] of byBucket) {
      for (let i = 0; i < names.length; i += 100) {
        const chunk = names.slice(i, i + 100);
        if (!(await deps.removeFiles(bucket, chunk))) return await fail("STORAGE_CLEANUP_FAILED");
        removed += chunk.length;
      }
    }
    const storageMarked = await deps.rpc("account_deletion_mark", {
      p_request: requestId,
      p_status: "storage_cleared",
      p_storage_removed: removed,
    });
    if (storageMarked.error)
      return await fail("ACCOUNT_DELETION_FAILED", auditErrorCode(storageMarked.error));

    // 3. Account and data: one transaction in the database.
    const executed = await deps.rpc("account_deletion_execute", { p_request: requestId });
    if (executed.error)
      return await fail("ACCOUNT_DELETION_FAILED", auditErrorCode(executed.error));
    deps.log("completed", { requestId, filesRemoved: removed });
    return { deleted: true };
  } catch (error) {
    if (error instanceof AccountDeletionError) throw error;
    return await fail("ACCOUNT_DELETION_FAILED");
  }
}
