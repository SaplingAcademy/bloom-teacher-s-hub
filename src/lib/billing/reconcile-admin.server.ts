/**
 * Administrative billing actions (reconciliation pending items). SERVER ONLY.
 *
 * The caller is identified from the session bearer (Supabase Auth) and must be super_admin; the
 * database checks the role again (has_role) inside each function and audits every action in
 * public.billing_admin_actions. Nothing financial comes from the browser: an event is reprocessed
 * from the parameters stored on its original delivery, and only while its outcome is
 * 'unknown_checkout' (idempotent: otherwise "not_reprocessable"). No refund or cancellation here.
 */
import { createClient } from "@supabase/supabase-js";
import { readBillingServerConfig, type BillingServerConfig } from "./abacatepay-webhook.server";
import { readReconcileConfig, runBillingReconciliation } from "./reconcile.server";
import type { ReconcileSummary } from "./reconcile";
import { normalizeSupabaseUrl, readPublicSupabaseEnv } from "../supabase-public-env";

export type BillingAdminErrorCode =
  | "BILLING_ADMIN_UNAVAILABLE"
  | "BILLING_ADMIN_AUTH_REQUIRED"
  | "BILLING_ADMIN_FORBIDDEN"
  | "BILLING_ADMIN_INVALID_INPUT"
  | "BILLING_ADMIN_EVENT_NOT_FOUND";

export class BillingAdminError extends Error {
  constructor(readonly code: BillingAdminErrorCode) {
    super(code);
  }
}

export interface BillingAlertRow {
  id: string;
  kind: string;
  severity: string;
  dev_mode: boolean;
  teacher_id: string | null;
  subscription_id: string | null;
  provider_subscription_id: string | null;
  event_id: string | null;
  /** JSON text of the alert details (no personal data). */
  details: string;
  occurrences: number;
  first_seen_at: string;
  last_seen_at: string;
}

export interface BillingAdminDeps {
  config: { billing: BillingServerConfig; publishableKey: string } | null;
  /** Session user and whether it is super_admin (has_role), or null without a valid session. */
  identify: (
    bearer: string,
    config: NonNullable<BillingAdminDeps["config"]>,
  ) => Promise<{ userId: string; isSuperAdmin: boolean } | null>;
  rpc: (
    fn: string,
    args: Record<string, unknown>,
    config: NonNullable<BillingAdminDeps["config"]>,
  ) => Promise<{ data: unknown; error: { code?: string; message?: string } | null }>;
  listOpenAlerts: (config: NonNullable<BillingAdminDeps["config"]>) => Promise<BillingAlertRow[]>;
  runReconciliation: (adminId: string) => Promise<ReconcileSummary>;
}

const sessionOptions = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
};

function readAdminConfig(): BillingAdminDeps["config"] {
  const billing = readBillingServerConfig();
  const publishableKey = readPublicSupabaseEnv().publishableKey;
  if (!billing || !publishableKey || !normalizeSupabaseUrl(billing.supabaseUrl)) return null;
  return { billing, publishableKey };
}

const defaultDeps: Omit<BillingAdminDeps, "config"> = {
  async identify(bearer, config) {
    const client = createClient(config.billing.supabaseUrl, config.publishableKey, {
      ...sessionOptions,
      global: { headers: { Authorization: `Bearer ${bearer}` } },
    });
    const { data, error } = await client.auth.getUser(bearer);
    if (error || !data.user) return null;
    const { data: isSuperAdmin, error: roleError } = await client.rpc("has_role", {
      _user_id: data.user.id,
      _role: "super_admin",
    });
    if (roleError) throw new BillingAdminError("BILLING_ADMIN_UNAVAILABLE");
    return { userId: data.user.id, isSuperAdmin: isSuperAdmin === true };
  },
  async rpc(fn, args, config) {
    const admin = createClient(
      config.billing.supabaseUrl,
      config.billing.serviceRoleKey,
      sessionOptions,
    );
    const { data, error } = await admin.rpc(fn, args);
    return { data, error };
  },
  async listOpenAlerts(config) {
    const admin = createClient(
      config.billing.supabaseUrl,
      config.billing.serviceRoleKey,
      sessionOptions,
    );
    const { data, error } = await admin
      .from("billing_alerts")
      .select(
        "id, kind, severity, dev_mode, teacher_id, subscription_id, provider_subscription_id, event_id, details, occurrences, first_seen_at, last_seen_at",
      )
      .is("resolved_at", null)
      .order("last_seen_at", { ascending: false })
      .limit(200);
    if (error) throw new BillingAdminError("BILLING_ADMIN_UNAVAILABLE");
    return ((data ?? []) as (Omit<BillingAlertRow, "details"> & { details: unknown })[]).map(
      (row) => ({
        ...row,
        details: JSON.stringify(row.details ?? {}),
      }),
    );
  },
  runReconciliation: (adminId) =>
    runBillingReconciliation(
      { trigger: "admin", startedBy: adminId },
      { config: readReconcileConfig() },
    ),
};

function resolveDeps(overrides: Partial<BillingAdminDeps>): BillingAdminDeps {
  return {
    ...defaultDeps,
    ...overrides,
    config: "config" in overrides ? (overrides.config ?? null) : readAdminConfig(),
  };
}

async function requireSuperAdmin(bearerHeader: string | undefined, deps: BillingAdminDeps) {
  if (!deps.config) throw new BillingAdminError("BILLING_ADMIN_UNAVAILABLE");
  const bearer = bearerHeader?.replace(/^Bearer\s+/i, "").trim();
  if (!bearer) throw new BillingAdminError("BILLING_ADMIN_AUTH_REQUIRED");
  const who = await deps.identify(bearer, deps.config);
  if (!who) throw new BillingAdminError("BILLING_ADMIN_AUTH_REQUIRED");
  if (!who.isSuperAdmin) throw new BillingAdminError("BILLING_ADMIN_FORBIDDEN");
  return { adminId: who.userId, config: deps.config };
}

const EVENT_ID = /^[A-Za-z0-9_:.\-]{1,200}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cleanNote = (note: unknown) => (typeof note === "string" ? note.trim().slice(0, 500) : "");

export async function listBillingAlerts(
  bearer: string | undefined,
  overrides: Partial<BillingAdminDeps> = {},
) {
  const deps = resolveDeps(overrides);
  const { config } = await requireSuperAdmin(bearer, deps);
  return deps.listOpenAlerts(config);
}

export async function reprocessBillingEvent(
  bearer: string | undefined,
  input: { eventId: unknown; note?: unknown },
  overrides: Partial<BillingAdminDeps> = {},
): Promise<{ outcome: string; previousOutcome: string | null }> {
  if (typeof input.eventId !== "string" || !EVENT_ID.test(input.eventId))
    throw new BillingAdminError("BILLING_ADMIN_INVALID_INPUT");
  const deps = resolveDeps(overrides);
  const { adminId, config } = await requireSuperAdmin(bearer, deps);
  const { data, error } = await deps.rpc(
    "billing_admin_reprocess_event",
    { p_event_id: input.eventId, p_admin_id: adminId, p_note: cleanNote(input.note) || null },
    config,
  );
  if (error) {
    if (/BILLING_EVENT_NOT_STORED/.test(error.message ?? ""))
      throw new BillingAdminError("BILLING_ADMIN_EVENT_NOT_FOUND");
    if (error.code === "42501") throw new BillingAdminError("BILLING_ADMIN_FORBIDDEN");
    throw new BillingAdminError("BILLING_ADMIN_UNAVAILABLE");
  }
  const row = (data ?? {}) as { outcome?: unknown; previous_outcome?: unknown };
  return {
    outcome: String(row.outcome ?? "unknown"),
    previousOutcome: typeof row.previous_outcome === "string" ? row.previous_outcome : null,
  };
}

export async function resolveBillingAlert(
  bearer: string | undefined,
  input: { alertId: unknown; note: unknown },
  overrides: Partial<BillingAdminDeps> = {},
): Promise<{ status: "resolved" | "not_open" }> {
  const note = cleanNote(input.note);
  if (typeof input.alertId !== "string" || !UUID.test(input.alertId) || note.length < 3)
    throw new BillingAdminError("BILLING_ADMIN_INVALID_INPUT");
  const deps = resolveDeps(overrides);
  const { adminId, config } = await requireSuperAdmin(bearer, deps);
  const { data, error } = await deps.rpc(
    "billing_admin_resolve_alert",
    { p_alert_id: input.alertId, p_admin_id: adminId, p_note: note },
    config,
  );
  if (error)
    throw new BillingAdminError(
      error.code === "42501" ? "BILLING_ADMIN_FORBIDDEN" : "BILLING_ADMIN_UNAVAILABLE",
    );
  return { status: data === "resolved" ? "resolved" : "not_open" };
}

/** Runs the reconciliation now (same switch, mode and environment as the cron), audited. */
export async function runBillingReconciliationAsAdmin(
  bearer: string | undefined,
  overrides: Partial<BillingAdminDeps> = {},
): Promise<ReconcileSummary> {
  const deps = resolveDeps(overrides);
  const { adminId, config } = await requireSuperAdmin(bearer, deps);
  const summary = await deps.runReconciliation(adminId);
  const { error } = await deps.rpc(
    "billing_admin_record_action",
    {
      p_admin_id: adminId,
      p_action: "run_reconcile",
      p_target: summary.runId ?? summary.status,
      p_result: summary,
    },
    config,
  );
  if (error) console.error("[billing] admin action not audited", error.code ?? "");
  return summary;
}
