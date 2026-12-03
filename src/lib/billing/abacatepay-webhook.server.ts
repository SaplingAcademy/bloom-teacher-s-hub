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

async function applyEventWithServiceRole(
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
    return json(200, { received: true, outcome });
  } catch (error) {
    console.error("[billing] could not apply event", event.eventId, error);
    return json(500, { error: "apply_failed" }); // AbacatePay retries; the event id keeps it idempotent
  }
}
