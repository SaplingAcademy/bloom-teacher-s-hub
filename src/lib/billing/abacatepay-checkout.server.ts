/**
 * Bloom Pro recurring checkout (AbacatePay API v2) — SANDBOX ONLY. SERVER ONLY.
 *
 * - The teacher comes from the authenticated Supabase session (bearer revalidated with getUser),
 *   never from the request body.
 * - Only an `abc_dev_` key is accepted: production keys are refused, and the checkout must come back
 *   with devMode true.
 * - Not public: BILLING_CHECKOUT_ENABLED=true plus super_admin or an id listed in
 *   BILLING_CHECKOUT_TESTER_IDS.
 * - The checkout is registered in Supabase (service role) BEFORE the teacher is redirected, so the
 *   webhook can tie the payment to this teacher. The success URL grants nothing: access only changes
 *   when the verified webhook confirms the payment.
 * - Secrets are never logged or returned; errors carry stable codes only.
 */
import { createClient } from "@supabase/supabase-js";
import { ABACATEPAY_API_BASE } from "./abacatepay-webhook.server";
import { BLOOM_PRO_MONTHLY_PRICE_CENTS, type BloomProPaymentMethod } from "./pro-plan";
import { normalizeSupabaseUrl, readPublicSupabaseEnv } from "../supabase-public-env";

type Env = Record<string, string | undefined>;

export type CheckoutErrorCode =
  | "CHECKOUT_AUTH_REQUIRED"
  | "CHECKOUT_UNAVAILABLE"
  | "CHECKOUT_INVALID_METHOD"
  | "CHECKOUT_ALREADY_PRO"
  | "CHECKOUT_ALREADY_SUBSCRIBED"
  | "CHECKOUT_PROVIDER_ERROR"
  | "CHECKOUT_PRICE_MISMATCH"
  | "CHECKOUT_NOT_PENDING"
  | "CHECKOUT_REGISTER_FAILED";

export class CheckoutError extends Error {
  constructor(public readonly code: CheckoutErrorCode) {
    super(code);
  }
}

export interface CheckoutConfig {
  apiKey: string;
  productIds: Record<BloomProPaymentMethod, string>;
  supabaseUrl: string;
  publishableKey: string;
  serviceRoleKey: string;
  testerIds: ReadonlySet<string>;
  appUrl: string | null;
}

export type CheckoutConfigResult =
  | { ok: true; config: CheckoutConfig }
  /** Names of what is missing or invalid — never values. */
  | { ok: false; problems: string[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readCheckoutConfig(env: Env = process.env): CheckoutConfigResult {
  const problems: string[] = [];
  if (env.BILLING_CHECKOUT_ENABLED !== "true") problems.push("BILLING_CHECKOUT_ENABLED");

  const apiKey = env.ABACATEPAY_API_KEY?.trim() ?? "";
  if (!apiKey) problems.push("ABACATEPAY_API_KEY");
  else if (!apiKey.startsWith("abc_dev_"))
    problems.push("ABACATEPAY_API_KEY (precisa ser de Modo Teste: abc_dev_)");

  const pix = env.ABACATEPAY_PIX_PRODUCT_ID?.trim() ?? "";
  const card = env.ABACATEPAY_CARD_PRODUCT_ID?.trim() ?? "";
  if (!pix.startsWith("prod_")) problems.push("ABACATEPAY_PIX_PRODUCT_ID");
  if (!card.startsWith("prod_")) problems.push("ABACATEPAY_CARD_PRODUCT_ID");
  if (pix && pix === card)
    problems.push(
      "ABACATEPAY_PIX_PRODUCT_ID/ABACATEPAY_CARD_PRODUCT_ID (devem ser produtos diferentes)",
    );

  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  if (!serviceRoleKey) problems.push("SUPABASE_SERVICE_ROLE_KEY");
  const publicEnv = readPublicSupabaseEnv(env);
  const supabaseUrl = normalizeSupabaseUrl(publicEnv.url);
  if (!supabaseUrl || !publicEnv.publishableKey)
    problems.push("Supabase público (URL e chave publicável)");

  const appUrl = env.BLOOM_APP_URL?.trim().replace(/\/+$/, "") || null;
  if (appUrl && !/^https:\/\//.test(appUrl)) problems.push("BLOOM_APP_URL (https)");

  const testerIds = new Set(
    (env.BILLING_CHECKOUT_TESTER_IDS ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter((id) => UUID.test(id)),
  );

  if (problems.length) return { ok: false, problems };
  return {
    ok: true,
    config: {
      apiKey,
      productIds: { PIX: pix, CARD: card },
      supabaseUrl: supabaseUrl!,
      publishableKey: publicEnv.publishableKey!,
      serviceRoleKey,
      testerIds,
      appUrl,
    },
  };
}

export function isPaymentMethod(value: unknown): value is BloomProPaymentMethod {
  return value === "PIX" || value === "CARD";
}

/** 30-minute window: repeated clicks reuse the same AbacatePay checkout (same externalId). */
export const CHECKOUT_REUSE_WINDOW_MS = 30 * 60_000;

export function buildSubscriptionCheckoutRequest(input: {
  method: BloomProPaymentMethod;
  teacherId: string;
  productId: string;
  appUrl: string;
  now: Date;
}) {
  const bucket = Math.floor(input.now.getTime() / CHECKOUT_REUSE_WINDOW_MS);
  return {
    items: [{ id: input.productId, quantity: 1 }],
    methods: [input.method],
    externalId: `bloom-pro-${input.teacherId}-${input.method.toLowerCase()}-${bucket}`,
    // the return page only shows "processing" until the webhook confirms the payment
    completionUrl: `${input.appUrl}/assinatura/retorno`,
    returnUrl: `${input.appUrl}/assinatura`,
    metadata: { bloom_plan: "pro", bloom_method: input.method },
    // retries apply to card only (Pix Automático ignores retryPolicy)
    ...(input.method === "CARD" ? { retryPolicy: { maxRetry: 3, retryEvery: 1 } } : {}),
  };
}

export interface CreatedCheckout {
  checkoutId: string;
  url: string;
  amountCents: number;
  customerId: string | null;
}

/** Strict checks on the provider response before anything is registered or returned. */
export function parseCreatedCheckout(
  response: unknown,
  method: BloomProPaymentMethod,
): CreatedCheckout {
  const data =
    typeof response === "object" && response !== null && "data" in response
      ? (response as { data: unknown }).data
      : null;
  if (typeof data !== "object" || data === null) throw new CheckoutError("CHECKOUT_PROVIDER_ERROR");
  const d = data as Record<string, unknown>;

  const checkoutId = typeof d.id === "string" ? d.id : "";
  const url = typeof d.url === "string" ? d.url : "";
  let host = "";
  try {
    const parsed = new URL(url);
    host = parsed.protocol === "https:" ? parsed.hostname : "";
  } catch {
    host = "";
  }
  if (
    !checkoutId.startsWith("bill_") ||
    !(host === "abacatepay.com" || host.endsWith(".abacatepay.com"))
  ) {
    throw new CheckoutError("CHECKOUT_PROVIDER_ERROR");
  }
  // sandbox only: a production checkout is never registered nor shown
  if (d.devMode !== true) throw new CheckoutError("CHECKOUT_UNAVAILABLE");
  if (d.amount !== BLOOM_PRO_MONTHLY_PRICE_CENTS[method])
    throw new CheckoutError("CHECKOUT_PRICE_MISMATCH");
  if (typeof d.status === "string" && d.status !== "PENDING")
    throw new CheckoutError("CHECKOUT_NOT_PENDING");

  return {
    checkoutId,
    url,
    amountCents: BLOOM_PRO_MONTHLY_PRICE_CENTS[method],
    customerId: typeof d.customerId === "string" && d.customerId ? d.customerId : null,
  };
}

export interface TeacherAccess {
  source: "manual" | "paid" | "none";
  hasAccess: boolean;
}

export interface CheckoutDeps {
  config: CheckoutConfigResult;
  now: () => Date;
  identify: (
    bearer: string,
    config: CheckoutConfig,
  ) => Promise<{ userId: string; isSuperAdmin: boolean } | null>;
  teacherAccess: (teacherId: string, config: CheckoutConfig) => Promise<TeacherAccess>;
  createCheckout: (
    body: ReturnType<typeof buildSubscriptionCheckoutRequest>,
    config: CheckoutConfig,
  ) => Promise<unknown>;
  registerCheckout: (
    input: { teacherId: string; checkout: CreatedCheckout; method: BloomProPaymentMethod },
    config: CheckoutConfig,
  ) => Promise<void>;
}

const sessionOptions = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
};

const defaultDeps: Omit<CheckoutDeps, "config"> = {
  now: () => new Date(),
  async identify(bearer, config) {
    const client = createClient(config.supabaseUrl, config.publishableKey, {
      ...sessionOptions,
      global: { headers: { Authorization: `Bearer ${bearer}` } },
    });
    const { data, error } = await client.auth.getUser(bearer);
    if (error || !data.user) return null;
    const { data: isSuperAdmin, error: roleError } = await client.rpc("has_role", {
      _user_id: data.user.id,
      _role: "super_admin",
    });
    if (roleError) throw new CheckoutError("CHECKOUT_UNAVAILABLE");
    return { userId: data.user.id, isSuperAdmin: isSuperAdmin === true };
  },
  async teacherAccess(teacherId, config) {
    const admin = createClient(config.supabaseUrl, config.serviceRoleKey, sessionOptions);
    const { data, error } = await admin.rpc("billing_teacher_access", { p_teacher_id: teacherId });
    if (error) throw new CheckoutError("CHECKOUT_UNAVAILABLE");
    const row = (Array.isArray(data) ? data[0] : data) as {
      source?: string;
      has_access?: boolean;
    } | null;
    const source = row?.source === "manual" || row?.source === "paid" ? row.source : "none";
    return { source, hasAccess: row?.has_access === true };
  },
  async createCheckout(body, config) {
    const response = await fetch(`${ABACATEPAY_API_BASE}/subscriptions/create`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const providerError =
        typeof json === "object" && json !== null && "error" in json
          ? String((json as { error: unknown }).error)
          : "";
      console.error(
        "[billing] checkout creation failed",
        response.status,
        providerError.slice(0, 200),
      );
      throw new CheckoutError("CHECKOUT_PROVIDER_ERROR");
    }
    return json;
  },
  async registerCheckout({ teacherId, checkout, method }, config) {
    const admin = createClient(config.supabaseUrl, config.serviceRoleKey, sessionOptions);
    const { error } = await admin.rpc("billing_register_checkout", {
      p_teacher_id: teacherId,
      p_checkout_id: checkout.checkoutId,
      p_customer_id: checkout.customerId,
      p_method: method,
      p_amount_cents: checkout.amountCents,
      p_dev_mode: true,
    });
    if (error) {
      console.error("[billing] checkout registration failed", error.code ?? "");
      throw new CheckoutError("CHECKOUT_REGISTER_FAILED");
    }
  },
};

function resolveDeps(overrides: Partial<CheckoutDeps>): CheckoutDeps {
  return {
    ...defaultDeps,
    config: overrides.config ?? readCheckoutConfig(),
    ...overrides,
  } as CheckoutDeps;
}

function bearerOf(authorization: string | undefined): string {
  const bearer = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!bearer) throw new CheckoutError("CHECKOUT_AUTH_REQUIRED");
  return bearer;
}

async function authorizeTester(authorization: string | undefined, deps: CheckoutDeps) {
  const bearer = bearerOf(authorization);
  if (!deps.config.ok) throw new CheckoutError("CHECKOUT_UNAVAILABLE");
  const config = deps.config.config;
  const identity = await deps.identify(bearer, config);
  if (!identity) throw new CheckoutError("CHECKOUT_AUTH_REQUIRED");
  // sandbox phase: not public
  if (!identity.isSuperAdmin && !config.testerIds.has(identity.userId))
    throw new CheckoutError("CHECKOUT_UNAVAILABLE");
  return { config, teacherId: identity.userId };
}

async function assertCanSubscribe(teacherId: string, config: CheckoutConfig, deps: CheckoutDeps) {
  const access = await deps.teacherAccess(teacherId, config);
  if (access.source === "manual") throw new CheckoutError("CHECKOUT_ALREADY_PRO");
  if (access.source === "paid" && access.hasAccess)
    throw new CheckoutError("CHECKOUT_ALREADY_SUBSCRIBED");
}

export type CheckoutAvailability =
  | { available: true; prices: typeof BLOOM_PRO_MONTHLY_PRICE_CENTS }
  | { available: false; reason: "unavailable" | "already_pro" | "already_subscribed" };

export async function getCheckoutAvailability(
  authorization: string | undefined,
  overrides: Partial<CheckoutDeps> = {},
): Promise<CheckoutAvailability> {
  const deps = resolveDeps(overrides);
  try {
    const { config, teacherId } = await authorizeTester(authorization, deps);
    await assertCanSubscribe(teacherId, config, deps);
    return { available: true, prices: BLOOM_PRO_MONTHLY_PRICE_CENTS };
  } catch (error) {
    if (error instanceof CheckoutError) {
      if (error.code === "CHECKOUT_AUTH_REQUIRED") throw error;
      if (error.code === "CHECKOUT_ALREADY_PRO") return { available: false, reason: "already_pro" };
      if (error.code === "CHECKOUT_ALREADY_SUBSCRIBED")
        return { available: false, reason: "already_subscribed" };
      return { available: false, reason: "unavailable" };
    }
    throw error;
  }
}

export async function startProCheckout(
  authorization: string | undefined,
  method: unknown,
  requestOrigin: string | null,
  overrides: Partial<CheckoutDeps> = {},
): Promise<{ url: string }> {
  if (!isPaymentMethod(method)) throw new CheckoutError("CHECKOUT_INVALID_METHOD");
  const deps = resolveDeps(overrides);
  const { config, teacherId } = await authorizeTester(authorization, deps);
  await assertCanSubscribe(teacherId, config, deps);

  const appUrl = config.appUrl ?? requestOrigin;
  if (!appUrl) throw new CheckoutError("CHECKOUT_UNAVAILABLE");

  const body = buildSubscriptionCheckoutRequest({
    method,
    teacherId,
    productId: config.productIds[method],
    appUrl,
    now: deps.now(),
  });
  const checkout = parseCreatedCheckout(await deps.createCheckout(body, config), method);
  // registered before redirecting: the webhook resolves the teacher from this row
  await deps.registerCheckout({ teacherId, checkout, method }, config);
  return { url: checkout.url };
}
