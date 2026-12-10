/**
 * Bloom Pro recurring checkout and teacher cancellation (AbacatePay API v2). SERVER ONLY.
 *
 * - The teacher comes from the authenticated Supabase session (bearer revalidated with getUser),
 *   never from the request body.
 * - The API key decides the environment and nothing mixes: `abc_dev_` = Modo Teste with sandbox
 *   products from env vars (never the production ids); `abc_prod_` = production with the fixed
 *   production products, only with ABACATEPAY_ALLOW_PRODUCTION=true on Vercel's Production
 *   environment. Checkouts must come back in the same environment and are registered with it.
 * - Not public by default: BILLING_CHECKOUT_ENABLED=true plus super_admin or an id listed in
 *   BILLING_CHECKOUT_TESTER_IDS; BILLING_CHECKOUT_PUBLIC=true opens it to every teacher.
 * - The checkout is registered in Supabase (service role) BEFORE the teacher is redirected, so the
 *   webhook can tie the payment to this teacher. The success URL grants nothing: access only changes
 *   when the verified webhook confirms the payment.
 * - New subscriptions are card only. A teacher's first subscription uses the trial product
 *   (ABACATEPAY_CARD_TRIAL_PRODUCT_ID, trialDays = 4): R$ 0 at checkout, the card is saved and
 *   AbacatePay charges after the trial. One trial per account (checked here and in the database).
 *   Pix Automático stays only for existing subscribers (their renewals keep coming by webhook).
 * - One subscription per teacher: billing_claim_checkout (database, per-teacher lock) refuses a new
 *   checkout while a subscription is live, reuses a recent pending checkout (same page for repeated
 *   clicks and other tabs) and reserves the creation so concurrent requests create ONE checkout.
 *   A second subscription that still reaches the webhook is marked 'duplicate' and cancelled there.
 * - Cancellation: AbacatePay only cancels immediately (no future charges). The request is marked in
 *   the database first, so the webhook keeps access until the end of the paid period.
 * - Legal acceptance: no checkout is created for a teacher who still owes the acceptance of the
 *   current Terms of Use and Privacy Policy. The server asks the database (service role, teacher id
 *   from the validated bearer) — legal_acceptance_required + legal_has_current_acceptance — and never
 *   trusts the browser. Accounts the database exempts (created before legal_settings.required_since,
 *   students) pass; without the legal migration nothing is required (same rule as the app); any
 *   other read failure refuses the checkout (fail closed).
 * - Card → Pix Automático switch during the card trial (startPixSwitch), off unless
 *   BILLING_PIX_SWITCH_ENABLED=true (and the checkout gate above): AbacatePay has no API to change
 *   the method, so a NEW Pix subscription is created (no trial: authorizing pays the first cycle)
 *   while the card trial stays untouched. public.billing_claim_method_switch only allows it for an
 *   unpaid card trial more than 24 h before the first charge; the card is cancelled only after the
 *   verified webhook confirms the first Pix payment (see payment-switch.ts and the migration).
 * - Secrets are never logged or returned; errors carry stable codes only.
 */
import { createClient } from "@supabase/supabase-js";
import { ABACATEPAY_API_BASE } from "./abacatepay-webhook.server";
import {
  BILLING_GRACE_DAYS,
  BLOOM_PRO_MONTHLY_PRICE_CENTS,
  BLOOM_PRO_PRODUCTION_PRODUCT_IDS,
  BLOOM_PRO_TRIAL_DAYS,
  NEW_SUBSCRIPTION_METHOD,
  type BloomProPaymentMethod,
} from "./pro-plan";
import { normalizeSupabaseUrl, readPublicSupabaseEnv } from "../supabase-public-env";
import { LEGAL_DOCUMENTS_APPROVED } from "../legal/status";
import { pixSwitchView, type PixSwitchView } from "./payment-switch";

type Env = Record<string, string | undefined>;

export type CheckoutErrorCode =
  | "CHECKOUT_AUTH_REQUIRED"
  | "CHECKOUT_UNAVAILABLE"
  | "CHECKOUT_INVALID_METHOD"
  | "CHECKOUT_ALREADY_PRO"
  | "CHECKOUT_ALREADY_SUBSCRIBED"
  | "CHECKOUT_IN_PROGRESS"
  | "CHECKOUT_PROVIDER_ERROR"
  | "CHECKOUT_PRICE_MISMATCH"
  | "CHECKOUT_NOT_PENDING"
  | "CHECKOUT_REGISTER_FAILED"
  | "CHECKOUT_LEGAL_ACCEPTANCE_REQUIRED"
  | "CANCEL_NOT_ALLOWED"
  | "CANCEL_PROVIDER_ERROR"
  | "SWITCH_UNAVAILABLE"
  | "SWITCH_NOT_ELIGIBLE"
  | "SWITCH_TOO_LATE";

export class CheckoutError extends Error {
  constructor(public readonly code: CheckoutErrorCode) {
    super(code);
  }
}

export interface CheckoutConfig {
  apiKey: string;
  /** true = Modo Teste (abc_dev_), false = production (abc_prod_). */
  devMode: boolean;
  checkoutEnabled: boolean;
  publicCheckout: boolean;
  productIds: Record<BloomProPaymentMethod, string>;
  /** Card product with trialDays = 4; null keeps the trial (and first subscriptions) off. */
  trialProductId: string | null;
  supabaseUrl: string;
  publishableKey: string;
  serviceRoleKey: string;
  testerIds: ReadonlySet<string>;
  appUrl: string | null;
  /** BILLING_PIX_SWITCH_ENABLED=true: card → Pix Automático switch during the trial. */
  pixSwitchEnabled?: boolean;
}

export type CheckoutConfigResult =
  | { ok: true; config: CheckoutConfig }
  /** Names of what is missing or invalid — never values. */
  | { ok: false; problems: string[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readCheckoutConfig(env: Env = process.env): CheckoutConfigResult {
  const problems: string[] = [];

  const apiKey = env.ABACATEPAY_API_KEY?.trim() ?? "";
  const devMode = apiKey.startsWith("abc_dev_");
  if (!apiKey) problems.push("ABACATEPAY_API_KEY");
  else if (!devMode && !apiKey.startsWith("abc_prod_"))
    problems.push("ABACATEPAY_API_KEY (abc_dev_ ou abc_prod_)");

  const productionIds = Object.values(BLOOM_PRO_PRODUCTION_PRODUCT_IDS);
  let pix = env.ABACATEPAY_PIX_PRODUCT_ID?.trim() ?? "";
  let card = env.ABACATEPAY_CARD_PRODUCT_ID?.trim() ?? "";
  if (apiKey && !devMode) {
    // production: only Vercel Production, explicitly allowed, with the fixed production products
    if (env.ABACATEPAY_ALLOW_PRODUCTION !== "true") problems.push("ABACATEPAY_ALLOW_PRODUCTION");
    if (env.VERCEL_ENV !== "production")
      problems.push("VERCEL_ENV (chave de produção só no ambiente Production)");
    if (pix && pix !== BLOOM_PRO_PRODUCTION_PRODUCT_IDS.PIX)
      problems.push("ABACATEPAY_PIX_PRODUCT_ID (difere do produto de produção)");
    if (card && card !== BLOOM_PRO_PRODUCTION_PRODUCT_IDS.CARD)
      problems.push("ABACATEPAY_CARD_PRODUCT_ID (difere do produto de produção)");
    pix = BLOOM_PRO_PRODUCTION_PRODUCT_IDS.PIX;
    card = BLOOM_PRO_PRODUCTION_PRODUCT_IDS.CARD;
  } else {
    if (!pix.startsWith("prod_")) problems.push("ABACATEPAY_PIX_PRODUCT_ID");
    if (!card.startsWith("prod_")) problems.push("ABACATEPAY_CARD_PRODUCT_ID");
    if (productionIds.includes(pix) || productionIds.includes(card))
      problems.push("ABACATEPAY_*_PRODUCT_ID (produto de produção com chave de Modo Teste)");
  }
  if (pix && pix === card)
    problems.push(
      "ABACATEPAY_PIX_PRODUCT_ID/ABACATEPAY_CARD_PRODUCT_ID (devem ser produtos diferentes)",
    );
  const trialProductId = env.ABACATEPAY_CARD_TRIAL_PRODUCT_ID?.trim() || null;
  if (trialProductId) {
    if (!trialProductId.startsWith("prod_")) problems.push("ABACATEPAY_CARD_TRIAL_PRODUCT_ID");
    else if (trialProductId === pix || trialProductId === card)
      problems.push(
        "ABACATEPAY_CARD_TRIAL_PRODUCT_ID (precisa ser um produto próprio, com trialDays)",
      );
    else if (devMode && productionIds.includes(trialProductId))
      problems.push(
        "ABACATEPAY_CARD_TRIAL_PRODUCT_ID (produto de produção com chave de Modo Teste)",
      );
  }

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
      devMode,
      checkoutEnabled: env.BILLING_CHECKOUT_ENABLED === "true",
      publicCheckout: env.BILLING_CHECKOUT_PUBLIC === "true",
      productIds: { PIX: pix, CARD: card },
      trialProductId,
      supabaseUrl: supabaseUrl!,
      publishableKey: publicEnv.publishableKey!,
      serviceRoleKey,
      testerIds,
      appUrl,
      pixSwitchEnabled: env.BILLING_PIX_SWITCH_ENABLED === "true",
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
  withTrial?: boolean;
  /** Pix checkout that replaces the card trial (never with a trial). */
  methodSwitch?: boolean;
}) {
  const bucket = Math.floor(input.now.getTime() / CHECKOUT_REUSE_WINDOW_MS);
  const kind = `${input.method.toLowerCase()}${input.withTrial ? "-trial" : ""}${input.methodSwitch ? "-switch" : ""}`;
  return {
    items: [{ id: input.productId, quantity: 1 }],
    methods: [input.method],
    externalId: `bloom-pro-${input.teacherId}-${kind}-${bucket}`,
    // the return page only shows "processing" until the webhook confirms the payment
    completionUrl: `${input.appUrl}/assinatura/retorno`,
    returnUrl: `${input.appUrl}/assinatura`,
    metadata: {
      bloom_plan: "pro",
      bloom_method: input.method,
      bloom_trial: Boolean(input.withTrial),
      ...(input.methodSwitch ? { bloom_switch: true } : {}),
    },
    // retries apply to card only (Pix Automático ignores retryPolicy)
    ...(input.method === "CARD" ? { retryPolicy: { maxRetry: 3, retryEvery: 1 } } : {}),
  };
}

/** Same host rule for created and reused checkout pages. */
export function isAbacatePayCheckoutUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.protocol === "https:" ? parsed.hostname : "";
    return host === "abacatepay.com" || host.endsWith(".abacatepay.com");
  } catch {
    return false;
  }
}

/** Decision of public.billing_claim_checkout ("legacy" = function not deployed yet). */
export type CheckoutClaim =
  | { action: "create"; lease: string }
  | { action: "reuse"; checkoutId: string; url: string }
  | { action: "busy" }
  | { action: "already_subscribed" }
  | { action: "legacy" };

/** Concurrent request creating the checkout: wait up to ~6 s for it, then ask to retry. */
export const CHECKOUT_CLAIM_RETRIES = 12;
export const CHECKOUT_CLAIM_RETRY_MS = 500;

export function parseCheckoutClaim(data: unknown): CheckoutClaim {
  const d = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>;
  if (d.action === "create" && typeof d.lease === "string" && UUID.test(d.lease))
    return { action: "create", lease: d.lease };
  if (
    d.action === "reuse" &&
    typeof d.checkout_id === "string" &&
    d.checkout_id.startsWith("bill_") &&
    typeof d.url === "string" &&
    isAbacatePayCheckoutUrl(d.url)
  )
    return { action: "reuse", checkoutId: d.checkout_id, url: d.url };
  if (d.action === "busy") return { action: "busy" };
  if (d.action === "already_subscribed") return { action: "already_subscribed" };
  throw new CheckoutError("CHECKOUT_UNAVAILABLE");
}

/** Decision of public.billing_claim_method_switch. */
export type SwitchClaim =
  | { action: "create"; lease: string; fromSubscriptionId: string }
  | { action: "reuse"; checkoutId: string; url: string }
  | { action: "busy" }
  | { action: "not_eligible"; reason: "too_late" | "no_card_trial" | "other_subscription" }
  | { action: "legacy" };

export function parseSwitchClaim(data: unknown): SwitchClaim {
  const d = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>;
  if (
    d.action === "create" &&
    typeof d.lease === "string" &&
    UUID.test(d.lease) &&
    typeof d.from_subscription_id === "string" &&
    UUID.test(d.from_subscription_id)
  )
    return { action: "create", lease: d.lease, fromSubscriptionId: d.from_subscription_id };
  if (
    d.action === "reuse" &&
    typeof d.checkout_id === "string" &&
    d.checkout_id.startsWith("bill_") &&
    typeof d.url === "string" &&
    isAbacatePayCheckoutUrl(d.url)
  )
    return { action: "reuse", checkoutId: d.checkout_id, url: d.url };
  if (d.action === "busy") return { action: "busy" };
  if (d.action === "not_eligible")
    return {
      action: "not_eligible",
      reason:
        d.reason === "too_late" || d.reason === "other_subscription" ? d.reason : "no_card_trial",
    };
  throw new CheckoutError("SWITCH_UNAVAILABLE");
}

const isMissingFunction = (error: { code?: string; message?: string } | null) =>
  error?.code === "PGRST202" ||
  error?.code === "42883" ||
  /could not find the function/i.test(error?.message ?? "");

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
  devMode: boolean,
): CreatedCheckout {
  const data =
    typeof response === "object" && response !== null && "data" in response
      ? (response as { data: unknown }).data
      : null;
  if (typeof data !== "object" || data === null) throw new CheckoutError("CHECKOUT_PROVIDER_ERROR");
  const d = data as Record<string, unknown>;

  const checkoutId = typeof d.id === "string" ? d.id : "";
  const url = typeof d.url === "string" ? d.url : "";
  if (!checkoutId.startsWith("bill_") || !isAbacatePayCheckoutUrl(url)) {
    throw new CheckoutError("CHECKOUT_PROVIDER_ERROR");
  }
  // same environment as the key: a checkout from the other environment is never registered nor shown
  if (d.devMode !== devMode) throw new CheckoutError("CHECKOUT_UNAVAILABLE");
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

/** The teacher's latest subscription in the configured environment (never the other one). */
export interface CurrentSubscription {
  id: string;
  providerSubscriptionId: string | null;
  status: "trialing" | "active" | "grace" | "cancelled";
  method: BloomProPaymentMethod;
  currentPeriodEnd: string | null;
  graceUntil: string | null;
  cancelRequestedAt: string | null;
  trialEndsAt?: string | null;
  nextChargeAt?: string | null;
  activatedAt?: string | null;
}

export interface SubscriptionSummary {
  /** Mirrors public.billing_effective_status ("trialing" = card free trial, with Pro access). */
  status: "trialing" | "active" | "grace" | "suspended" | "cancelled";
  /** Free trial still running (also after a cancellation requested during the trial). */
  inTrial: boolean;
  method: BloomProPaymentMethod;
  hasAccess: boolean;
  accessUntil: string | null;
  cancelRequested: boolean;
  canCancel: boolean;
}

const DAY_MS = 86_400_000;

/** Display-only mirror of billing_effective_status/billing_has_access; the database decides access. */
export function summarizeSubscription(sub: CurrentSubscription, now: Date): SubscriptionSummary {
  const t = now.getTime();
  const end = sub.currentPeriodEnd ? Date.parse(sub.currentPeriodEnd) : null;
  const graceMs = (sub.method === "PIX" ? BILLING_GRACE_DAYS : 0) * DAY_MS;
  let status: SubscriptionSummary["status"] = sub.status;
  let accessUntil: number | null = end;
  if (sub.status === "grace") {
    const until = sub.graceUntil ? Date.parse(sub.graceUntil) : 0;
    status = sub.method === "PIX" && t < until ? "grace" : "suspended";
    accessUntil = until || null;
  } else if (sub.status === "active" && end !== null && t >= end) {
    status = t < end + graceMs ? "grace" : "suspended";
    accessUntil = end + graceMs;
  }
  const trialEnd = sub.trialEndsAt ? Date.parse(sub.trialEndsAt) : null;
  // Same rule as public.billing_trial_access: the running trial grants Bloom Pro
  // (also after a cancellation the teacher requested during the trial).
  const inTrial =
    trialEnd !== null &&
    t < trialEnd &&
    (sub.status === "trialing" || (sub.status === "cancelled" && sub.cancelRequestedAt !== null));
  if (sub.status === "trialing") accessUntil = trialEnd;
  const hasAccess =
    inTrial ||
    status === "active" ||
    status === "grace" ||
    (status === "cancelled" && end !== null && t < end);
  const cancelRequested = sub.cancelRequestedAt !== null || sub.status === "cancelled";
  return {
    status,
    inTrial,
    method: sub.method,
    hasAccess,
    accessUntil:
      inTrial && trialEnd !== null
        ? new Date(trialEnd).toISOString()
        : accessUntil === null
          ? null
          : new Date(accessUntil).toISOString(),
    cancelRequested,
    canCancel:
      sub.providerSubscriptionId !== null &&
      (((sub.status === "active" || sub.status === "grace") && hasAccess) ||
        (sub.status === "trialing" && inTrial)),
  };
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
    input: {
      teacherId: string;
      checkout: CreatedCheckout;
      method: BloomProPaymentMethod;
      withTrial: boolean;
      /** Reservation from claimCheckout; null = legacy registration (claim not deployed). */
      lease: string | null;
    },
    config: CheckoutConfig,
  ) => Promise<void>;
  /** public.billing_claim_checkout: refuse, reuse a pending checkout, wait, or reserve creation. */
  claimCheckout: (
    input: { teacherId: string; method: BloomProPaymentMethod; withTrial: boolean },
    config: CheckoutConfig,
  ) => Promise<CheckoutClaim>;
  releaseClaim: (
    input: { teacherId: string; lease: string },
    config: CheckoutConfig,
  ) => Promise<void>;
  sleep: (ms: number) => Promise<void>;
  /**
   * The teacher's legal-acceptance state read by the server from the database; "not_deployed" when
   * the legal migration is not applied (nothing is required, as in the app).
   */
  legalAcceptance: (
    teacherId: string,
    config: CheckoutConfig,
  ) => Promise<{ required: boolean; accepted: boolean } | "not_deployed">;
  /** public.billing_trial_eligible: no previous subscription or trial in this environment. */
  trialEligible: (teacherId: string, config: CheckoutConfig) => Promise<boolean>;
  currentSubscription: (
    teacherId: string,
    config: CheckoutConfig,
  ) => Promise<CurrentSubscription | null>;
  setCancelRequest: (
    input: { teacherId: string; subscriptionId: string; requested: boolean },
    config: CheckoutConfig,
  ) => Promise<boolean>;
  /** public.billing_claim_method_switch ("legacy" = migration 20261222120000 not applied). */
  claimMethodSwitch: (teacherId: string, config: CheckoutConfig) => Promise<SwitchClaim>;
  registerSwitchCheckout: (
    input: { teacherId: string; fromSubscriptionId: string; checkout: CreatedCheckout; lease: string },
    config: CheckoutConfig,
  ) => Promise<void>;
  /** POST /subscriptions/cancel. `definite` = the provider refused (4xx), so nothing was cancelled. */
  cancelAtProvider: (
    providerSubscriptionId: string,
    config: CheckoutConfig,
  ) => Promise<{ ok: true } | { ok: false; definite: boolean; alreadyInactive: boolean }>;
}

/** Same "migration not applied" signals the app uses for the legal schema (legal-documents.ts). */
function isLegalSchemaMissing(error: { code?: string; message?: string }): boolean {
  return (
    error.code === "PGRST202" ||
    error.code === "PGRST205" ||
    error.code === "42883" ||
    error.code === "42P01" ||
    /could not find the (function|table)/i.test(error.message ?? "")
  );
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
  async legalAcceptance(teacherId, config) {
    const admin = createClient(config.supabaseUrl, config.serviceRoleKey, sessionOptions);
    const [required, accepted] = await Promise.all([
      admin.rpc("legal_acceptance_required", { p_user_id: teacherId }),
      admin.rpc("legal_has_current_acceptance", { p_user_id: teacherId }),
    ]);
    const error = required.error ?? accepted.error;
    if (error) {
      if (isLegalSchemaMissing(error)) return "not_deployed";
      throw new CheckoutError("CHECKOUT_UNAVAILABLE");
    }
    return { required: required.data === true, accepted: accepted.data === true };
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
  async registerCheckout({ teacherId, checkout, method, withTrial, lease }, config) {
    const admin = createClient(config.supabaseUrl, config.serviceRoleKey, sessionOptions);
    const base = {
      p_teacher_id: teacherId,
      p_checkout_id: checkout.checkoutId,
      p_customer_id: checkout.customerId,
      p_method: method,
      p_amount_cents: checkout.amountCents,
      p_dev_mode: config.devMode,
      p_with_trial: withTrial,
    };
    const { error } = lease
      ? await admin.rpc("billing_register_claimed_checkout", {
          ...base,
          p_lease: lease,
          p_checkout_url: checkout.url,
        })
      : await admin.rpc("billing_register_checkout", base);
    if (error) {
      console.error("[billing] checkout registration failed", error.code ?? "");
      throw new CheckoutError("CHECKOUT_REGISTER_FAILED");
    }
  },
  async claimCheckout({ teacherId, method, withTrial }, config) {
    const admin = createClient(config.supabaseUrl, config.serviceRoleKey, sessionOptions);
    const { data, error } = await admin.rpc("billing_claim_checkout", {
      p_teacher_id: teacherId,
      p_dev_mode: config.devMode,
      p_method: method,
      p_with_trial: withTrial,
    });
    if (error) {
      // migration 20261214120000 not applied yet: previous behaviour (externalId window only)
      if (isMissingFunction(error)) return { action: "legacy" };
      console.error("[billing] checkout claim failed", error.code ?? "");
      throw new CheckoutError("CHECKOUT_UNAVAILABLE");
    }
    return parseCheckoutClaim(data);
  },
  async releaseClaim({ teacherId, lease }, config) {
    const admin = createClient(config.supabaseUrl, config.serviceRoleKey, sessionOptions);
    await admin.rpc("billing_release_checkout_claim", {
      p_teacher_id: teacherId,
      p_dev_mode: config.devMode,
      p_lease: lease,
    });
  },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  async trialEligible(teacherId, config) {
    const admin = createClient(config.supabaseUrl, config.serviceRoleKey, sessionOptions);
    const { data, error } = await admin.rpc("billing_trial_eligible", {
      p_teacher_id: teacherId,
      p_dev_mode: config.devMode,
    });
    if (error) throw new CheckoutError("CHECKOUT_UNAVAILABLE");
    return data === true;
  },
  async currentSubscription(teacherId, config) {
    const admin = createClient(config.supabaseUrl, config.serviceRoleKey, sessionOptions);
    const { data, error } = await admin
      .from("billing_subscriptions")
      .select(
        "id, provider_subscription_id, status, method, current_period_end, grace_until, cancel_requested_at, trial_ends_at, next_charge_at, activated_at",
      )
      .eq("teacher_id", teacherId)
      .eq("dev_mode", config.devMode)
      // pending checkouts and second subscriptions marked 'duplicate' are never "the" subscription
      .not("status", "in", "(pending,duplicate)")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new CheckoutError("CHECKOUT_UNAVAILABLE");
    if (!data) return null;
    const row = data as Record<string, unknown>;
    const status = row.status;
    const method = row.method;
    if (
      status !== "trialing" &&
      status !== "active" &&
      status !== "grace" &&
      status !== "cancelled"
    )
      return null;
    if (!isPaymentMethod(method)) return null;
    const text = (value: unknown) => (typeof value === "string" ? value : null);
    return {
      id: String(row.id),
      providerSubscriptionId: text(row.provider_subscription_id),
      status,
      method,
      currentPeriodEnd: text(row.current_period_end),
      graceUntil: text(row.grace_until),
      cancelRequestedAt: text(row.cancel_requested_at),
      trialEndsAt: text(row.trial_ends_at),
      nextChargeAt: text(row.next_charge_at),
      activatedAt: text(row.activated_at),
    };
  },
  async claimMethodSwitch(teacherId, config) {
    const admin = createClient(config.supabaseUrl, config.serviceRoleKey, sessionOptions);
    const { data, error } = await admin.rpc("billing_claim_method_switch", {
      p_teacher_id: teacherId,
      p_dev_mode: config.devMode,
    });
    if (error) {
      if (isMissingFunction(error)) return { action: "legacy" };
      console.error("[billing] switch claim failed", error.code ?? "");
      throw new CheckoutError("SWITCH_UNAVAILABLE");
    }
    return parseSwitchClaim(data);
  },
  async registerSwitchCheckout({ teacherId, fromSubscriptionId, checkout, lease }, config) {
    const admin = createClient(config.supabaseUrl, config.serviceRoleKey, sessionOptions);
    const { error } = await admin.rpc("billing_register_switch_checkout", {
      p_lease: lease,
      p_teacher_id: teacherId,
      p_from_subscription_id: fromSubscriptionId,
      p_checkout_id: checkout.checkoutId,
      p_customer_id: checkout.customerId,
      p_amount_cents: checkout.amountCents,
      p_dev_mode: config.devMode,
      p_checkout_url: checkout.url,
    });
    if (error) {
      console.error("[billing] switch checkout registration failed", error.code ?? "");
      throw new CheckoutError("CHECKOUT_REGISTER_FAILED");
    }
  },
  async setCancelRequest({ teacherId, subscriptionId, requested }, config) {
    const admin = createClient(config.supabaseUrl, config.serviceRoleKey, sessionOptions);
    const { data, error } = await admin.rpc("billing_set_cancel_request", {
      p_teacher_id: teacherId,
      p_subscription_id: subscriptionId,
      p_requested: requested,
    });
    if (error) {
      console.error("[billing] cancel request update failed", error.code ?? "");
      throw new CheckoutError("CHECKOUT_UNAVAILABLE");
    }
    return data === true;
  },
  async cancelAtProvider(providerSubscriptionId, config) {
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
      return { ok: false, definite: false, alreadyInactive: false };
    }
    if (response.ok) return { ok: true };
    const json: unknown = await response.json().catch(() => null);
    const providerError =
      typeof json === "object" && json !== null && "error" in json
        ? String((json as { error: unknown }).error)
        : "";
    console.error("[billing] cancel failed", response.status, providerError.slice(0, 200));
    return {
      ok: false,
      definite: response.status >= 400 && response.status < 500,
      alreadyInactive: /not active/i.test(providerError),
    };
  },
};

/**
 * The same POST /subscriptions/cancel used by the teacher cancellation, reused by the account
 * deletion (src/lib/account/account-deletion.server.ts); no rule of its own.
 */
export const cancelSubscriptionAtProvider: CheckoutDeps["cancelAtProvider"] = (id, config) =>
  defaultDeps.cancelAtProvider(id, config);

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

async function identifyTeacher(authorization: string | undefined, deps: CheckoutDeps) {
  const bearer = bearerOf(authorization);
  if (!deps.config.ok) throw new CheckoutError("CHECKOUT_UNAVAILABLE");
  const config = deps.config.config;
  const identity = await deps.identify(bearer, config);
  if (!identity) throw new CheckoutError("CHECKOUT_AUTH_REQUIRED");
  return { config, teacherId: identity.userId, isSuperAdmin: identity.isSuperAdmin };
}

function checkoutAllowed(config: CheckoutConfig, teacherId: string, isSuperAdmin: boolean) {
  if (!config.checkoutEnabled) return false;
  return config.publicCheckout || isSuperAdmin || config.testerIds.has(teacherId);
}

/** Refuses the checkout while the teacher owes the current legal acceptance (decided by the DB). */
async function assertLegalAcceptance(
  teacherId: string,
  config: CheckoutConfig,
  deps: CheckoutDeps,
) {
  if (!LEGAL_DOCUMENTS_APPROVED) return; // drafts are never offered for acceptance
  const status = await deps.legalAcceptance(teacherId, config);
  if (status === "not_deployed") return;
  if (status.required && !status.accepted)
    throw new CheckoutError("CHECKOUT_LEGAL_ACCEPTANCE_REQUIRED");
}

async function assertCanSubscribe(teacherId: string, config: CheckoutConfig, deps: CheckoutDeps) {
  if (!config.devMode) {
    // production: the database is the authority (manual Pro is never sold a subscription)
    const access = await deps.teacherAccess(teacherId, config);
    if (access.source === "manual") throw new CheckoutError("CHECKOUT_ALREADY_PRO");
    if (access.source === "paid" && access.hasAccess)
      throw new CheckoutError("CHECKOUT_ALREADY_SUBSCRIBED");
  }
  // a running trial or paid period blocks a second subscription (Modo Teste: duplicates only)
  const current = await deps.currentSubscription(teacherId, config);
  if (current?.status === "trialing") throw new CheckoutError("CHECKOUT_ALREADY_SUBSCRIBED");
  if (current && summarizeSubscription(current, deps.now()).hasAccess)
    throw new CheckoutError("CHECKOUT_ALREADY_SUBSCRIBED");
}

export type CheckoutAvailability =
  | {
      available: true;
      method: BloomProPaymentMethod;
      priceCents: number;
      /** 4 for a first subscription (free trial), 0 when the account already used its trial. */
      trialDays: number;
    }
  | {
      available: false;
      reason: "unavailable" | "already_pro" | "already_subscribed" | "legal_required";
    };

export interface BillingOverview {
  mode: "sandbox" | "production" | null;
  subscription: SubscriptionSummary | null;
  checkout: CheckoutAvailability;
  /** Card trial: real first-charge date and whether the switch to Pix Automático is offered. */
  paymentSwitch: PixSwitchView & { pixPriceCents: number; cardPriceCents: number };
}

const NO_SWITCH: BillingOverview["paymentSwitch"] = {
  status: "none",
  firstChargeAt: null,
  switchDeadline: null,
  trialDay: null,
  trialDays: null,
  pixPriceCents: BLOOM_PRO_MONTHLY_PRICE_CENTS.PIX,
  cardPriceCents: BLOOM_PRO_MONTHLY_PRICE_CENTS.CARD,
};

function switchOverview(
  current: CurrentSubscription | null,
  now: Date,
  enabled: boolean,
): BillingOverview["paymentSwitch"] {
  return {
    ...NO_SWITCH,
    ...pixSwitchView(current, now, { enabled, trialDays: BLOOM_PRO_TRIAL_DAYS }),
  };
}

/** What the subscription page shows: the current subscription (any teacher) and the checkout gate. */
export async function getBillingOverview(
  authorization: string | undefined,
  overrides: Partial<CheckoutDeps> = {},
): Promise<BillingOverview> {
  const deps = resolveDeps(overrides);
  const unavailable: BillingOverview = {
    mode: null,
    subscription: null,
    checkout: { available: false, reason: "unavailable" },
    paymentSwitch: NO_SWITCH,
  };
  let identity: Awaited<ReturnType<typeof identifyTeacher>>;
  try {
    identity = await identifyTeacher(authorization, deps);
  } catch (error) {
    if (error instanceof CheckoutError && error.code !== "CHECKOUT_AUTH_REQUIRED")
      return unavailable;
    throw error;
  }
  const { config, teacherId, isSuperAdmin } = identity;
  const mode = config.devMode ? "sandbox" : "production";
  const current = await deps.currentSubscription(teacherId, config).catch(() => null);
  const subscription = current ? summarizeSubscription(current, deps.now()) : null;
  const allowed = checkoutAllowed(config, teacherId, isSuperAdmin);
  let paymentSwitch = switchOverview(current, deps.now(), allowed && config.pixSwitchEnabled === true);
  // manual Pro (or super_admin) never sees the payment preference/switch flow; unreadable → hidden
  if (paymentSwitch.status !== "none") {
    const manual =
      isSuperAdmin ||
      (await deps
        .teacherAccess(teacherId, config)
        .then((a) => a.source === "manual")
        .catch(() => true));
    if (manual) paymentSwitch = NO_SWITCH;
  }

  if (!allowed)
    return {
      mode,
      subscription,
      checkout: { available: false, reason: "unavailable" },
      paymentSwitch,
    };
  try {
    await assertLegalAcceptance(teacherId, config, deps);
    await assertCanSubscribe(teacherId, config, deps);
    const trial = await deps.trialEligible(teacherId, config);
    // a first subscription always starts with the trial: without the trial product it stays closed
    if (trial && !config.trialProductId)
      return {
        mode,
        subscription,
        checkout: { available: false, reason: "unavailable" },
        paymentSwitch,
      };
    return {
      mode,
      subscription,
      paymentSwitch,
      checkout: {
        available: true,
        method: NEW_SUBSCRIPTION_METHOD,
        priceCents: BLOOM_PRO_MONTHLY_PRICE_CENTS[NEW_SUBSCRIPTION_METHOD],
        trialDays: trial ? BLOOM_PRO_TRIAL_DAYS : 0,
      },
    };
  } catch (error) {
    if (!(error instanceof CheckoutError)) throw error;
    const reason =
      error.code === "CHECKOUT_ALREADY_PRO"
        ? "already_pro"
        : error.code === "CHECKOUT_ALREADY_SUBSCRIBED"
          ? "already_subscribed"
          : error.code === "CHECKOUT_LEGAL_ACCEPTANCE_REQUIRED"
            ? "legal_required"
            : "unavailable";
    // a legal acceptance still owed also closes the switch (no checkout of any kind)
    return {
      mode,
      subscription,
      checkout: { available: false, reason },
      paymentSwitch:
        reason === "legal_required" && paymentSwitch.status === "available"
          ? { ...paymentSwitch, status: "unavailable" }
          : paymentSwitch,
    };
  }
}

/**
 * Teacher cancellation, effective at the end of the paid period. Available to every paying teacher
 * (even while the checkout is closed). The database is marked first; the webhook records the
 * cancellation and keeps access until current_period_end.
 */
export async function cancelProSubscription(
  authorization: string | undefined,
  overrides: Partial<CheckoutDeps> = {},
): Promise<{ accessUntil: string | null }> {
  const deps = resolveDeps(overrides);
  const { config, teacherId } = await identifyTeacher(authorization, deps);
  const current = await deps.currentSubscription(teacherId, config);
  if (!current || !current.providerSubscriptionId) throw new CheckoutError("CANCEL_NOT_ALLOWED");
  const summary = summarizeSubscription(current, deps.now());
  if (current.status === "cancelled") return { accessUntil: summary.accessUntil };
  if (!summary.canCancel) throw new CheckoutError("CANCEL_NOT_ALLOWED");

  const marked = await deps.setCancelRequest(
    { teacherId, subscriptionId: current.id, requested: true },
    config,
  );
  if (!marked) throw new CheckoutError("CANCEL_NOT_ALLOWED");

  const result = await deps.cancelAtProvider(current.providerSubscriptionId, config);
  if (!result.ok && !result.alreadyInactive) {
    // undo only when AbacatePay certainly refused; on timeouts the mark stays (safe to retry)
    if (result.definite)
      await deps.setCancelRequest(
        { teacherId, subscriptionId: current.id, requested: false },
        config,
      );
    throw new CheckoutError("CANCEL_PROVIDER_ERROR");
  }
  // cancelled during the trial: never charged; the trial still runs until its end
  return { accessUntil: summary.inTrial ? summary.accessUntil : current.currentPeriodEnd };
}

export async function startProCheckout(
  authorization: string | undefined,
  method: unknown,
  requestOrigin: string | null,
  overrides: Partial<CheckoutDeps> = {},
): Promise<{ url: string }> {
  // new subscriptions: card only (Pix Automático only for existing subscribers)
  if (!isPaymentMethod(method) || method !== NEW_SUBSCRIPTION_METHOD)
    throw new CheckoutError("CHECKOUT_INVALID_METHOD");
  const deps = resolveDeps(overrides);
  const { config, teacherId, isSuperAdmin } = await identifyTeacher(authorization, deps);
  if (!checkoutAllowed(config, teacherId, isSuperAdmin))
    throw new CheckoutError("CHECKOUT_UNAVAILABLE");
  // before anything is claimed or created at AbacatePay
  await assertLegalAcceptance(teacherId, config, deps);
  await assertCanSubscribe(teacherId, config, deps);

  const appUrl = config.appUrl ?? requestOrigin;
  if (!appUrl) throw new CheckoutError("CHECKOUT_UNAVAILABLE");

  const withTrial = await deps.trialEligible(teacherId, config);
  if (withTrial && !config.trialProductId) throw new CheckoutError("CHECKOUT_UNAVAILABLE");

  // one checkout per teacher: decided in the database under a per-teacher lock
  let claim = await deps.claimCheckout({ teacherId, method, withTrial }, config);
  for (let i = 0; claim.action === "busy" && i < CHECKOUT_CLAIM_RETRIES; i++) {
    await deps.sleep(CHECKOUT_CLAIM_RETRY_MS);
    claim = await deps.claimCheckout({ teacherId, method, withTrial }, config);
  }
  if (claim.action === "busy") throw new CheckoutError("CHECKOUT_IN_PROGRESS");
  if (claim.action === "already_subscribed") throw new CheckoutError("CHECKOUT_ALREADY_SUBSCRIBED");
  if (claim.action === "reuse") return { url: claim.url };
  const lease = claim.action === "create" ? claim.lease : null;
  const release = async () => {
    if (lease) await deps.releaseClaim({ teacherId, lease }, config).catch(() => undefined);
  };

  const body = buildSubscriptionCheckoutRequest({
    method,
    teacherId,
    productId: withTrial ? config.trialProductId! : config.productIds[method],
    appUrl,
    now: deps.now(),
    withTrial,
  });
  let checkout: CreatedCheckout;
  try {
    checkout = parseCreatedCheckout(
      await deps.createCheckout(body, config),
      method,
      config.devMode,
    );
    // registered before redirecting: the webhook resolves the teacher from this row
    await deps.registerCheckout({ teacherId, checkout, method, withTrial, lease }, config);
  } catch (error) {
    await release();
    throw error;
  }
  return { url: checkout.url };
}

/**
 * Card → Pix Automático during the card trial. Creates (or reuses) ONE Pix checkout without a
 * trial; the card trial is not touched here. The verified webhook confirms the switch only after
 * the first Pix payment and only then is the card cancelled (database + webhook handler). If the
 * teacher never authorizes, nothing changes and the card charge stays scheduled.
 */
export async function startPixSwitch(
  authorization: string | undefined,
  requestOrigin: string | null,
  overrides: Partial<CheckoutDeps> = {},
): Promise<{ url: string }> {
  const deps = resolveDeps(overrides);
  const { config, teacherId, isSuperAdmin } = await identifyTeacher(authorization, deps);
  if (!config.pixSwitchEnabled || !checkoutAllowed(config, teacherId, isSuperAdmin))
    throw new CheckoutError("SWITCH_UNAVAILABLE");
  await assertLegalAcceptance(teacherId, config, deps);

  const current = await deps.currentSubscription(teacherId, config);
  const view = pixSwitchView(current, deps.now(), {
    enabled: true,
    trialDays: BLOOM_PRO_TRIAL_DAYS,
  });
  if (view.status === "too_late") throw new CheckoutError("SWITCH_TOO_LATE");
  if (view.status !== "available") throw new CheckoutError("SWITCH_NOT_ELIGIBLE");

  const appUrl = config.appUrl ?? requestOrigin;
  if (!appUrl) throw new CheckoutError("SWITCH_UNAVAILABLE");

  // decided again in the database, under the same per-teacher lock as checkouts and webhooks
  let claim = await deps.claimMethodSwitch(teacherId, config);
  for (let i = 0; claim.action === "busy" && i < CHECKOUT_CLAIM_RETRIES; i++) {
    await deps.sleep(CHECKOUT_CLAIM_RETRY_MS);
    claim = await deps.claimMethodSwitch(teacherId, config);
  }
  if (claim.action === "legacy") throw new CheckoutError("SWITCH_UNAVAILABLE");
  if (claim.action === "busy") throw new CheckoutError("CHECKOUT_IN_PROGRESS");
  if (claim.action === "not_eligible")
    throw new CheckoutError(claim.reason === "too_late" ? "SWITCH_TOO_LATE" : "SWITCH_NOT_ELIGIBLE");
  if (claim.action === "reuse") return { url: claim.url };

  const { lease, fromSubscriptionId } = claim;
  const body = buildSubscriptionCheckoutRequest({
    method: "PIX",
    teacherId,
    productId: config.productIds.PIX,
    appUrl,
    now: deps.now(),
    methodSwitch: true,
  });
  let checkout: CreatedCheckout;
  try {
    checkout = parseCreatedCheckout(await deps.createCheckout(body, config), "PIX", config.devMode);
    await deps.registerSwitchCheckout({ teacherId, fromSubscriptionId, checkout, lease }, config);
  } catch (error) {
    await deps.releaseClaim({ teacherId, lease }, config).catch(() => undefined);
    throw error;
  }
  return { url: checkout.url };
}
