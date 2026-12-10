/**
 * AbacatePay webhook endpoint logic. SERVER ONLY: reads secrets from the environment and talks to
 * Supabase with the service role, which never reaches the browser.
 *
 * Order (docs.abacatepay.com → Webhooks / Segurança):
 * 1. Not configured → 503 (inert until the environment variables exist).
 * 2. Secret (header or query) and HMAC signature over the raw body → otherwise 401, nothing processed.
 * 3. Production events (devMode false) are refused unless ABACATEPAY_ALLOW_PRODUCTION=true on Vercel's
 *    Production environment, and the event environment must match the API key (abc_dev_ ↔ Modo
 *    Teste, abc_prod_ ↔ produção).
 * 4. The paid cycle comes from GET /v2/subscriptions/get (webhooks carry no period), and the
 *    subscription must belong to the same checkout as the event.
 * 5. public.billing_apply_event applies the event atomically; a repeated id returns "duplicate".
 * 6. A second subscription of the same teacher is marked 'duplicate' by the database (no access, the
 *    legitimate one untouched); this handler then cancels it at AbacatePay (POST /subscriptions/cancel)
 *    and records the result. A failed cancellation answers 502 so AbacatePay redelivers and the
 *    cancellation is retried; charges on a duplicate are flagged for a manual refund, never refunded here.
 * Responses: 2xx = delivered (also duplicates and ignored events), 5xx = AbacatePay retries.
 * The success/return URL of the checkout is never treated as payment confirmation.
 */
import { createClient } from "@supabase/supabase-js";
import {
  EVENTS_NEEDING_PERIOD,
  normalizeAbacatePayEvent,
  parseSubscriptionPeriod,
  readWebhookSecret,
  redactPayload,
  toApplyEventParams,
  verifyWebhookSecret,
  verifyWebhookSignature,
  type SubscriptionPeriod,
} from "./abacatepay-webhook";
import { normalizeSupabaseUrl, readPublicSupabaseEnv } from "../supabase-public-env";

export const ABACATEPAY_API_BASE = "https://api.abacatepay.com/v2";

type Env = Record<string, string | undefined>;

export interface BillingServerConfig {
  webhookSecret: string;
  apiKey: string;
  supabaseUrl: string;
  serviceRoleKey: string;
  allowProduction: boolean;
}

/** Every value is required; a missing one keeps the endpoint off (503). */
export function readBillingServerConfig(env: Env = process.env): BillingServerConfig | null {
  const webhookSecret = env.ABACATEPAY_WEBHOOK_SECRET?.trim();
  const apiKey = env.ABACATEPAY_API_KEY?.trim();
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const supabaseUrl = normalizeSupabaseUrl(readPublicSupabaseEnv(env).url);
  if (!webhookSecret || !apiKey || !serviceRoleKey || !supabaseUrl) return null;
  return {
    webhookSecret,
    apiKey,
    supabaseUrl,
    serviceRoleKey,
    allowProduction: env.ABACATEPAY_ALLOW_PRODUCTION === "true" && env.VERCEL_ENV === "production",
  };
}

/** abc_dev_ keys see only Modo Teste; abc_prod_ keys only production. */
export function apiKeyMatchesEnvironment(apiKey: string, devMode: boolean): boolean {
  return devMode ? apiKey.startsWith("abc_dev_") : apiKey.startsWith("abc_prod_");
}

export interface WebhookDeps {
  config: BillingServerConfig | null;
  fetchSubscription: (
    subscriptionId: string,
    config: BillingServerConfig,
  ) => Promise<SubscriptionPeriod | null>;
  applyEvent: (
    params: ReturnType<typeof toApplyEventParams>,
    config: BillingServerConfig,
  ) => Promise<{ outcome: string }>;
  /** Pending cancellation of a subscription marked 'duplicate' (never the legitimate one). */
  duplicateCancelTarget: (
    subscriptionId: string,
    devMode: boolean,
    config: BillingServerConfig,
  ) => Promise<{ duplicateId: string; providerSubscriptionId: string } | null>;
  cancelDuplicate: (
    providerSubscriptionId: string,
    config: BillingServerConfig,
  ) => Promise<{ ok: boolean; error?: string }>;
  recordDuplicateCancel: (
    input: { duplicateId: string; ok: boolean; error?: string },
    config: BillingServerConfig,
  ) => Promise<void>;
}

/** Outcomes of billing_apply_event that concern a second (duplicate) subscription. */
export const DUPLICATE_SUBSCRIPTION_OUTCOMES: ReadonlySet<string> = new Set([
  "duplicate_subscription",
  "duplicate_charged",
  "duplicate_event_ignored",
]);

export const serviceClient = (config: BillingServerConfig) =>
  createClient(config.supabaseUrl, config.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

export async function duplicateCancelTargetFromDb(
  subscriptionId: string,
  devMode: boolean,
  config: BillingServerConfig,
) {
  const { data, error } = await serviceClient(config).rpc("billing_duplicate_cancel_target", {
    p_provider_subscription_id: subscriptionId,
    p_dev_mode: devMode,
  });
  if (error) throw new Error(`BILLING_DUPLICATE_TARGET_FAILED: ${error.code ?? ""}`);
  const row = (Array.isArray(data) ? data[0] : data) as {
    duplicate_id?: unknown;
    provider_subscription_id?: unknown;
  } | null;
  if (
    !row ||
    typeof row.duplicate_id !== "string" ||
    row.provider_subscription_id !== subscriptionId
  )
    return null;
  return { duplicateId: row.duplicate_id, providerSubscriptionId: subscriptionId };
}

export async function cancelDuplicateAtProvider(
  providerSubscriptionId: string,
  config: BillingServerConfig,
) {
  let response: Response;
  try {
    response = await fetch(`${ABACATEPAY_API_BASE}/subscriptions/cancel`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ id: providerSubscriptionId }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return { ok: false, error: "network" };
  }
  if (response.ok) return { ok: true };
  const json: unknown = await response.json().catch(() => null);
  const providerError =
    typeof json === "object" && json !== null && "error" in json
      ? String((json as { error: unknown }).error)
      : "";
  // already inactive at AbacatePay: nothing will be charged
  if (/not active/i.test(providerError)) return { ok: true };
  return { ok: false, error: `http_${response.status}` };
}

export async function recordDuplicateCancelInDb(
  input: { duplicateId: string; ok: boolean; error?: string },
  config: BillingServerConfig,
) {
  const { error } = await serviceClient(config).rpc("billing_duplicate_record_cancel", {
    p_duplicate_id: input.duplicateId,
    p_ok: input.ok,
    p_error: input.error ?? null,
  });
  if (error) throw new Error(`BILLING_DUPLICATE_RECORD_FAILED: ${error.code ?? ""}`);
}

async function fetchSubscriptionFromApi(subscriptionId: string, config: BillingServerConfig) {
  const response = await fetch(
    `${ABACATEPAY_API_BASE}/subscriptions/get?id=${encodeURIComponent(subscriptionId)}`,
    {
      headers: { Authorization: `Bearer ${config.apiKey}`, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok) throw new Error(`ABACATEPAY_SUBSCRIPTION_READ_FAILED_${response.status}`);
  return parseSubscriptionPeriod(await response.json());
}

export async function applyEventWithServiceRole(
  params: ReturnType<typeof toApplyEventParams>,
  config: BillingServerConfig,
) {
  const admin = createClient(config.supabaseUrl, config.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await admin.rpc("billing_apply_event", { p_event: params });
  if (error) throw new Error(`BILLING_APPLY_EVENT_FAILED: ${error.message}`);
  return { outcome: String((data as { outcome?: unknown } | null)?.outcome ?? "unknown") };
}

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

export async function handleAbacatePayWebhook(
  request: Request,
  overrides: Partial<WebhookDeps> = {},
): Promise<Response> {
  const deps: WebhookDeps = {
    config: "config" in overrides ? (overrides.config ?? null) : readBillingServerConfig(),
    fetchSubscription: overrides.fetchSubscription ?? fetchSubscriptionFromApi,
    applyEvent: overrides.applyEvent ?? applyEventWithServiceRole,
    duplicateCancelTarget: overrides.duplicateCancelTarget ?? duplicateCancelTargetFromDb,
    cancelDuplicate: overrides.cancelDuplicate ?? cancelDuplicateAtProvider,
    recordDuplicateCancel: overrides.recordDuplicateCancel ?? recordDuplicateCancelInDb,
  };
  const { config } = deps;
  if (!config) return json(503, { error: "billing_not_configured" });

  if (!verifyWebhookSecret(readWebhookSecret(request.headers, request.url), config.webhookSecret)) {
    return json(401, { error: "unauthorized" });
  }
  const rawBody = await request.text();
  if (!verifyWebhookSignature(rawBody, request.headers.get("x-webhook-signature"))) {
    return json(401, { error: "unauthorized" });
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return json(400, { error: "invalid_json" });
  }

  const normalized = normalizeAbacatePayEvent(body);
  if (normalized.kind === "invalid") return json(400, { error: normalized.reason });
  if (normalized.kind === "ignored")
    return json(200, { received: true, outcome: "ignored", reason: normalized.reason });
  if (normalized.kind === "unsupported") {
    // nothing applied; 503 makes AbacatePay redeliver (~18 h of retries) while support is added
    console.warn("[billing] unsupported event value", normalized.eventId, normalized.reason);
    return json(503, { error: "unsupported_event_value", reason: normalized.reason });
  }
  const { event } = normalized;

  // 4xx without retry: production stays off, and keys never cross environments.
  if (!event.devMode && !config.allowProduction) return json(403, { error: "production_disabled" });
  if (!apiKeyMatchesEnvironment(config.apiKey, event.devMode))
    return json(403, { error: "environment_mismatch" });

  let period: SubscriptionPeriod | null = null;
  if (event.subscriptionId && EVENTS_NEEDING_PERIOD.has(event.type)) {
    try {
      period = await deps.fetchSubscription(event.subscriptionId, config);
    } catch (error) {
      console.error("[billing] could not read subscription", event.subscriptionId, error);
      return json(502, { error: "subscription_read_failed" }); // AbacatePay retries
    }
    if (!period) return json(502, { error: "subscription_read_failed" });
    if (period.checkoutId && period.checkoutId !== event.checkoutId) {
      console.error("[billing] subscription/checkout mismatch", event.eventId);
      return json(400, { error: "subscription_checkout_mismatch" });
    }
  }

  try {
    const { outcome } = await deps.applyEvent(
      toApplyEventParams(event, period, redactPayload(body)),
      config,
    );
    // second subscription (or a redelivery of an event about it): cancel it at AbacatePay
    const isDuplicate = DUPLICATE_SUBSCRIPTION_OUTCOMES.has(outcome);
    if (event.subscriptionId && (isDuplicate || outcome === "duplicate")) {
      const cancelled = await cancelDuplicateSubscription(
        event.subscriptionId,
        event.devMode,
        deps,
        config,
      );
      // a definite duplicate that could not be cancelled: 5xx so AbacatePay redelivers (retry)
      if (!cancelled && isDuplicate) return json(502, { error: "duplicate_cancel_failed" });
    }
    return json(200, { received: true, outcome });
  } catch (error) {
    console.error("[billing] could not apply event", event.eventId, error);
    return json(500, { error: "apply_failed" }); // AbacatePay retries; the event id keeps it idempotent
  }
}

/** true = nothing left to cancel (done now, earlier, or not a duplicate); false = retry later. */
export async function cancelDuplicateSubscription(
  subscriptionId: string,
  devMode: boolean,
  deps: Pick<WebhookDeps, "duplicateCancelTarget" | "cancelDuplicate" | "recordDuplicateCancel">,
  config: BillingServerConfig,
): Promise<boolean> {
  let target: Awaited<ReturnType<WebhookDeps["duplicateCancelTarget"]>>;
  try {
    target = await deps.duplicateCancelTarget(subscriptionId, devMode, config);
  } catch (error) {
    console.error("[billing] duplicate lookup failed", subscriptionId, error);
    return false;
  }
  if (!target) return true;
  const result = await deps.cancelDuplicate(target.providerSubscriptionId, config);
  try {
    await deps.recordDuplicateCancel(
      { duplicateId: target.duplicateId, ok: result.ok, error: result.error },
      config,
    );
  } catch (error) {
    console.error("[billing] duplicate cancel not recorded", target.duplicateId, error);
  }
  if (!result.ok) console.error("[billing] duplicate cancel failed", subscriptionId, result.error);
  return result.ok;
}
