/**
 * AbacatePay ↔ Bloom reconciliation runner. SERVER ONLY: uses the AbacatePay API key and the
 * Supabase service role, which never reach the browser and are never logged.
 *
 * Off by default: runs only with BILLING_RECONCILE_ENABLED=true and the billing configuration of
 * the webhook. BILLING_RECONCILE_MODE=apply applies corrections; anything else (default "report")
 * only records alerts with the proposed correction. The environment follows the API key
 * (abc_dev_ → Modo Teste rows only; abc_prod_ → production rows only, and only where the webhook
 * accepts production: ABACATEPAY_ALLOW_PRODUCTION=true on Vercel Production).
 *
 * One run per environment at a time (public.billing_reconcile_begin: lock + 10 min lease; a crashed
 * run expires and the next one takes over). Every gateway read is independent: a temporary API
 * failure only marks that subscription for the next run (rotation by last check) and the run as
 * partial, which raises a 'reconcile_failure' alert that the next clean run closes.
 */
import {
  applyEventWithServiceRole,
  ABACATEPAY_API_BASE,
  apiKeyMatchesEnvironment,
  cancelDuplicateAtProvider,
  cancelDuplicateSubscription,
  duplicateCancelTargetFromDb,
  DUPLICATE_SUBSCRIPTION_OUTCOMES,
  readBillingServerConfig,
  recordDuplicateCancelInDb,
  serviceClient,
  type BillingServerConfig,
  type WebhookDeps,
} from "./abacatepay-webhook.server";
import {
  CORRECTION_OK_OUTCOMES,
  decideReconciliation,
  parseGatewayCheckout,
  parseGatewaySubscriptionList,
  parseGatewaySubscriptionResponse,
  runStatus,
  type GatewayCheckout,
  type GatewayLookup,
  type GatewaySubscription,
  type ReconcileCandidate,
  type ReconcileEventParams,
  type ReconcileSummary,
} from "./reconcile";

type Env = Record<string, string | undefined>;

export const RECONCILE_DEFAULT_BATCH = 100;
/** Stop starting new reads after this budget (Vercel functions have a maximum duration). */
export const RECONCILE_DEFAULT_BUDGET_MS = 45_000;
export const MIN_CRON_SECRET_LENGTH = 32;

export interface ReconcileConfig {
  billing: BillingServerConfig;
  mode: "report" | "apply";
  devMode: boolean;
  batch: number;
  budgetMs: number;
}

export type ReconcileConfigResult =
  | { ok: true; config: ReconcileConfig }
  | { ok: false; reason: "disabled" | "not_configured" | "production_disabled" };

export function readReconcileConfig(env: Env = process.env): ReconcileConfigResult {
  if (env.BILLING_RECONCILE_ENABLED !== "true") return { ok: false, reason: "disabled" };
  const billing = readBillingServerConfig(env);
  if (!billing) return { ok: false, reason: "not_configured" };
  const devMode = apiKeyMatchesEnvironment(billing.apiKey, true)
    ? true
    : apiKeyMatchesEnvironment(billing.apiKey, false)
      ? false
      : null;
  if (devMode === null) return { ok: false, reason: "not_configured" };
  if (!devMode && !billing.allowProduction) return { ok: false, reason: "production_disabled" };
  const batch = Number.parseInt(env.BILLING_RECONCILE_BATCH ?? "", 10);
  return {
    ok: true,
    config: {
      billing,
      mode: env.BILLING_RECONCILE_MODE === "apply" ? "apply" : "report",
      devMode,
      batch: Number.isFinite(batch) && batch > 0 ? Math.min(batch, 500) : RECONCILE_DEFAULT_BATCH,
      budgetMs: RECONCILE_DEFAULT_BUDGET_MS,
    },
  };
}

export interface AlertInput {
  kind: "divergence" | "lost_webhook";
  key: string;
  severity: "warning" | "critical";
  subscriptionId: string;
  eventId?: string | null;
  details: Record<string, unknown>;
}

export interface ReconcileDeps {
  now: () => Date;
  begin: (
    input: {
      devMode: boolean;
      mode: "report" | "apply";
      trigger: "cron" | "admin";
      startedBy: string | null;
    },
    config: ReconcileConfig,
  ) => Promise<string | null>;
  finish: (
    input: {
      runId: string;
      status: "ok" | "partial" | "failed";
      checked: number;
      corrected: number;
      alerts: number;
      errors: number;
      error?: string;
    },
    config: ReconcileConfig,
  ) => Promise<void>;
  scan: (devMode: boolean, config: ReconcileConfig) => Promise<number>;
  candidates: (
    devMode: boolean,
    limit: number,
    config: ReconcileConfig,
  ) => Promise<ReconcileCandidate[]>;
  recordCheck: (
    input: {
      runId: string;
      subscriptionId: string;
      result: string;
      gatewayStatus: string | null;
      error: boolean;
      openDivergences: string[];
    },
    config: ReconcileConfig,
  ) => Promise<void>;
  raiseAlert: (input: AlertInput, config: ReconcileConfig) => Promise<void>;
  getSubscription: (
    id: string,
    config: ReconcileConfig,
  ) => Promise<GatewaySubscription | "not_found">;
  listCheckoutSubscriptions: (
    checkoutId: string,
    config: ReconcileConfig,
  ) => Promise<GatewaySubscription[]>;
  getCheckout: (checkoutId: string, config: ReconcileConfig) => Promise<GatewayCheckout | null>;
  applyEvent: (
    params: ReconcileEventParams,
    config: ReconcileConfig,
  ) => Promise<{ outcome: string }>;
  duplicateCancel: Pick<
    WebhookDeps,
    "duplicateCancelTarget" | "cancelDuplicate" | "recordDuplicateCancel"
  >;
}

export class ReconcileReadError extends Error {}

async function gatewayGet(path: string, config: ReconcileConfig): Promise<unknown | "not_found"> {
  let response: Response;
  try {
    response = await fetch(`${ABACATEPAY_API_BASE}${path}`, {
      headers: { Authorization: `Bearer ${config.billing.apiKey}`, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new ReconcileReadError("network");
  }
  if (response.status === 404) return "not_found";
  if (!response.ok) throw new ReconcileReadError(`http_${response.status}`);
  const json: unknown = await response.json().catch(() => null);
  if (json === null) throw new ReconcileReadError("invalid_json");
  return json;
}

async function rpc<T>(
  config: ReconcileConfig,
  fn: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await serviceClient(config.billing).rpc(fn, args);
  if (error) throw new Error(`BILLING_RPC_FAILED:${fn}:${error.code ?? ""}`);
  return data as T;
}

const defaultDeps: ReconcileDeps = {
  now: () => new Date(),
  async begin(input, config) {
    const id = await rpc<string | null>(config, "billing_reconcile_begin", {
      p_dev_mode: input.devMode,
      p_mode: input.mode,
      p_trigger: input.trigger,
      p_started_by: input.startedBy,
    });
    return typeof id === "string" ? id : null;
  },
  async finish(input, config) {
    await rpc(config, "billing_reconcile_finish", {
      p_run_id: input.runId,
      p_status: input.status,
      p_checked: input.checked,
      p_corrected: input.corrected,
      p_alerts: input.alerts,
      p_errors: input.errors,
      p_error: input.error ?? null,
    });
  },
  async scan(devMode, config) {
    return (
      Number(await rpc<number>(config, "billing_reconcile_scan", { p_dev_mode: devMode })) || 0
    );
  },
  async candidates(devMode, limit, config) {
    const rows = await rpc<ReconcileCandidate[] | null>(config, "billing_reconcile_candidates", {
      p_dev_mode: devMode,
      p_limit: limit,
    });
    return Array.isArray(rows) ? rows : [];
  },
  async recordCheck(input, config) {
    await rpc(config, "billing_reconcile_record_check", {
      p_run_id: input.runId,
      p_subscription_id: input.subscriptionId,
      p_result: input.result,
      p_gateway_status: input.gatewayStatus,
      p_error: input.error,
      p_open_divergences: input.openDivergences,
    });
  },
  async raiseAlert(input, config) {
    await rpc(config, "billing_raise_alert", {
      p_kind: input.kind,
      p_dedupe_key: input.key,
      p_severity: input.severity,
      p_dev_mode: config.devMode,
      p_subscription_id: input.subscriptionId,
      p_event_id: input.eventId ?? null,
      p_details: input.details,
    });
  },
  async getSubscription(id, config) {
    const json = await gatewayGet(`/subscriptions/get?id=${encodeURIComponent(id)}`, config);
    if (json === "not_found") return "not_found";
    const sub = parseGatewaySubscriptionResponse(json);
    if (!sub) throw new ReconcileReadError("unexpected_response");
    return sub;
  },
  async listCheckoutSubscriptions(checkoutId, config) {
    const json = await gatewayGet(
      `/subscriptions/list?checkoutId=${encodeURIComponent(checkoutId)}&limit=10`,
      config,
    );
    if (json === "not_found") return [];
    const list = parseGatewaySubscriptionList(json);
    if (!list) throw new ReconcileReadError("unexpected_response");
    return list;
  },
  async getCheckout(checkoutId, config) {
    const json = await gatewayGet(
      `/subscriptions/checkouts/get?id=${encodeURIComponent(checkoutId)}`,
      config,
    );
    if (json === "not_found") return null;
    return parseGatewayCheckout(json);
  },
  async applyEvent(params, config) {
    return applyEventWithServiceRole(params, config.billing);
  },
  duplicateCancel: {
    duplicateCancelTarget: duplicateCancelTargetFromDb,
    cancelDuplicate: cancelDuplicateAtProvider,
    recordDuplicateCancel: recordDuplicateCancelInDb,
  },
};

/**
 * Read-only AbacatePay lookups (the same GET requests as the reconciliation), reused by the account
 * deletion (src/lib/account/account-deletion.server.ts) to confirm the real gateway state. No writes.
 */
export function gatewayReaderFor(apiKey: string) {
  const config = { billing: { apiKey } } as unknown as ReconcileConfig;
  return {
    getSubscription: (id: string) => defaultDeps.getSubscription(id, config),
    listCheckoutSubscriptions: (checkoutId: string) =>
      defaultDeps.listCheckoutSubscriptions(checkoutId, config),
    getCheckout: (checkoutId: string) => defaultDeps.getCheckout(checkoutId, config),
  };
}
export type GatewayReader = ReturnType<typeof gatewayReaderFor>;

async function lookup(
  candidate: ReconcileCandidate,
  deps: ReconcileDeps,
  config: ReconcileConfig,
): Promise<GatewayLookup> {
  if (candidate.provider_subscription_id) {
    const sub = await deps.getSubscription(candidate.provider_subscription_id, config);
    return sub === "not_found"
      ? { kind: "not_found" }
      : { kind: "subscription", subscription: sub };
  }
  const subscriptions = await deps.listCheckoutSubscriptions(
    candidate.provider_checkout_id!,
    config,
  );
  const checkout =
    subscriptions.length === 1
      ? await deps.getCheckout(candidate.provider_checkout_id!, config)
      : null;
  return { kind: "checkout", subscriptions, checkout };
}

const errorCode = (error: unknown) =>
  error instanceof ReconcileReadError ? error.message : "internal";

export async function runBillingReconciliation(
  options: { trigger: "cron" | "admin"; startedBy?: string | null },
  overrides: Partial<ReconcileDeps> & { config?: ReconcileConfigResult } = {},
): Promise<ReconcileSummary> {
  const configResult = overrides.config ?? readReconcileConfig();
  const deps: ReconcileDeps = { ...defaultDeps, ...overrides };
  const empty = { checked: 0, corrected: 0, proposed: 0, alerts: 0, errors: 0, runId: null };
  if (!configResult.ok) return { status: "disabled", mode: "report", devMode: null, ...empty };
  const config = configResult.config;
  const base = { mode: config.mode, devMode: config.devMode };

  const runId = await deps.begin(
    {
      devMode: config.devMode,
      mode: config.mode,
      trigger: options.trigger,
      startedBy: options.startedBy ?? null,
    },
    config,
  );
  if (!runId) return { status: "busy", ...base, ...empty };

  const started = deps.now().getTime();
  const counts = { checked: 0, corrected: 0, proposed: 0, alerts: 0, errors: 0 };
  try {
    counts.alerts += await deps.scan(config.devMode, config);
    const candidates = await deps.candidates(config.devMode, config.batch, config);

    for (const candidate of candidates) {
      if (deps.now().getTime() - started > config.budgetMs) break; // the rest goes first next run
      if (candidate.dev_mode !== config.devMode) continue; // never cross environments
      counts.checked += 1;

      let gateway: GatewayLookup;
      try {
        gateway = await lookup(candidate, deps, config);
      } catch (error) {
        counts.errors += 1;
        console.error("[billing] reconcile read failed", candidate.id, errorCode(error));
        await deps.recordCheck(
          {
            runId,
            subscriptionId: candidate.id,
            result: `read_failed:${errorCode(error)}`,
            gatewayStatus: null,
            error: true,
            openDivergences: [],
          },
          config,
        );
        continue;
      }

      const decision = decideReconciliation(candidate, gateway, deps.now());
      const divergences = [...decision.divergences];

      if (decision.correction) {
        const correction = decision.correction;
        let outcome = "proposed";
        if (config.mode === "apply") {
          try {
            outcome = (await deps.applyEvent(correction, config)).outcome;
          } catch (error) {
            counts.errors += 1;
            outcome = "apply_failed";
            console.error("[billing] reconcile apply failed", candidate.id, errorCode(error));
          }
          if (CORRECTION_OK_OUTCOMES.has(outcome)) counts.corrected += 1;
          else if (outcome !== "apply_failed")
            divergences.push({
              key: `divergence:${candidate.id}:correction_${outcome}`,
              reason: `correction_${outcome}`,
              severity: "warning",
              details: { event_id: correction.event_id },
            });
          // a pending checkout that turned out to be a second subscription: approved duplicate rule
          if (DUPLICATE_SUBSCRIPTION_OUTCOMES.has(outcome))
            await cancelDuplicateSubscription(
              correction.subscription_id,
              candidate.dev_mode,
              deps.duplicateCancel,
              config.billing,
            );
        } else {
          counts.proposed += 1;
        }
        await deps.raiseAlert(
          {
            kind: "lost_webhook",
            key: `lost_webhook:${correction.event_id}`,
            severity: correction.event_type === "subscription.cancelled" ? "critical" : "warning",
            subscriptionId: candidate.id,
            eventId: correction.event_id,
            details: {
              result: decision.result,
              event_type: correction.event_type,
              mode: config.mode,
              outcome,
              gateway: correction.payload.gateway,
            },
          },
          config,
        );
        counts.alerts += 1;
      }

      if (decision.cancelDuplicate && candidate.provider_subscription_id) {
        if (config.mode === "apply") {
          const ok = await cancelDuplicateSubscription(
            candidate.provider_subscription_id,
            candidate.dev_mode,
            deps.duplicateCancel,
            config.billing,
          );
          if (ok) counts.corrected += 1;
          // failures stay in billing_duplicate_subscriptions; the scan raises duplicate_cancel_failed
        } else {
          counts.proposed += 1;
          divergences.push({
            key: `divergence:${candidate.id}:duplicate_cancel_pending`,
            reason: "duplicate_cancel_pending",
            severity: "critical",
            details: { cancel_status: candidate.duplicate_cancel_status },
          });
        }
      }

      for (const alert of divergences) {
        await deps.raiseAlert(
          {
            kind: "divergence",
            key: alert.key,
            severity: alert.severity,
            subscriptionId: candidate.id,
            details: { reason: alert.reason, ...alert.details },
          },
          config,
        );
        counts.alerts += 1;
      }

      await deps.recordCheck(
        {
          runId,
          subscriptionId: candidate.id,
          result: decision.result,
          gatewayStatus:
            gateway.kind === "subscription" ? gateway.subscription.status : gateway.kind,
          error: false,
          openDivergences: divergences.map((d) => d.key),
        },
        config,
      );
    }
  } catch (error) {
    counts.errors += 1;
    console.error("[billing] reconcile run failed", errorCode(error));
    await deps
      .finish({ runId, status: "failed", ...counts, error: errorCode(error) }, config)
      .catch(() => undefined);
    return { status: "failed", ...base, ...counts, runId };
  }

  const status = runStatus(counts.checked, counts.errors);
  await deps.finish({ runId, status, ...counts }, config);
  return { status, ...base, ...counts, runId };
}

/**
 * Cron endpoint (GET, as Vercel Cron calls it): `Authorization: Bearer <CRON_SECRET>`.
 * 503 while disabled or without a CRON_SECRET of 32+ characters; 401 for any other caller.
 * The response carries counts only (no teacher, subscription or provider data).
 */
export async function handleReconcileCron(
  request: Request,
  overrides: Partial<ReconcileDeps> & {
    config?: ReconcileConfigResult;
    cronSecret?: string | null;
  } = {},
): Promise<Response> {
  const cronSecret =
    "cronSecret" in overrides ? overrides.cronSecret : process.env.CRON_SECRET?.trim();
  const configResult = overrides.config ?? readReconcileConfig();
  if (!configResult.ok || !cronSecret || cronSecret.length < MIN_CRON_SECRET_LENGTH)
    return json(503, { error: configResult.ok ? "not_configured" : configResult.reason });

  const { safeEqual } = await import("./abacatepay-webhook");
  const auth = request.headers.get("authorization") ?? "";
  if (!safeEqual(auth, `Bearer ${cronSecret}`)) return json(401, { error: "unauthorized" });

  try {
    const summary = await runBillingReconciliation(
      { trigger: "cron" },
      { ...overrides, config: configResult },
    );
    return json(summary.status === "failed" ? 500 : 200, { ...summary });
  } catch (error) {
    console.error("[billing] reconcile cron failed", errorCode(error));
    return json(500, { error: "reconcile_failed" });
  }
}

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
