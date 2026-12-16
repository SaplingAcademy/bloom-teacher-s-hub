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
 * - Secrets are never logged or returned; errors carry stable codes only.
 */
import { createClient } from "@supabase/supabase-js";
import {
  ABACATEPAY_API_BASE,
  applyEventWithServiceRole,
  type BillingServerConfig,
} from "./abacatepay-webhook.server";
import type { GatewaySubscription } from "./reconcile";
import { gatewayReaderFor } from "./reconcile.server";
import {
  decideRegularization,
  hasConfirmedFailure,
  isEndedUnpaidTrial,
  regularizationCancelEvent,
  regularizationPaymentCorrection,
  REGULARIZATION_SYNC_OK,
  type GatewayRead,
  type RegularizationEventParams,
  type RegularizationState,
} from "./regularization";
import { decideRetireAfter, decideRetireBefore } from "./checkout-retirement";
import {
  CORRECTION_OK_OUTCOMES,
  type GatewayCheckout,
  type ReconcileEventParams,
} from "./reconcile";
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

type Env = Record<string, string | undefined>;

export type CheckoutErrorCode =
  | "CHECKOUT_AUTH_REQUIRED"
  | "CHECKOUT_AUTH_UNAVAILABLE"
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
  /** the trial ended unpaid: only the regularization flow may open a new checkout */
  | "CHECKOUT_REGULARIZATION_REQUIRED"
  /** AbacatePay may still be processing the first charge after the trial */
  | "CHECKOUT_PAYMENT_PROCESSING"
  /** AbacatePay shows a paid cycle that could not be recorded yet: never pay again */
  | "CHECKOUT_PAYMENT_CONFIRMED"
  /** AbacatePay proved the payment and the reconciliation restored access in Bloom */
  | "CHECKOUT_ACCESS_RESTORED"
  /** the financial state of the previous subscription is uncertain: nothing cancelled or created */
  | "CHECKOUT_PAYMENT_UNCONFIRMED"
  /** the previous subscription can still charge: the teacher must authorize its cancellation */
  | "CHECKOUT_CANCEL_CONFIRMATION_REQUIRED"
  /** the previous subscription was not confirmed as cancelled at AbacatePay: nothing created */
  | "CHECKOUT_PREVIOUS_NOT_CANCELLED"
  /** an older payment link could not be proven unable to take a payment: nothing created */
  | "CHECKOUT_PREVIOUS_PENDING"
  | "CANCEL_NOT_ALLOWED"
  | "CANCEL_PROVIDER_ERROR";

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
}) {
  const bucket = Math.floor(input.now.getTime() / CHECKOUT_REUSE_WINDOW_MS);
  const kind = `${input.method.toLowerCase()}${input.withTrial ? "-trial" : ""}`;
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
  /** the latest subscription is a trial that ended unpaid and is still live in Bloom */
  | { action: "regularization_required" }
  /** a trial checkout for an account that already had its trial */
  | { action: "trial_used" }
  /** another pending checkout is still payable at AbacatePay: retire it before creating one */
  | { action: "retire_required"; checkoutId: string }
  | { action: "legacy" };

/** Concurrent request creating the checkout: wait up to ~6 s for it, then ask to retry. */
// same ~6 s window as before, polled more often so a concurrent click gets the reused URL sooner
export const CHECKOUT_CLAIM_RETRIES = 24;
export const CHECKOUT_CLAIM_RETRY_MS = 250;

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
  if (d.action === "regularization_required") return { action: "regularization_required" };
  if (d.action === "trial_used") return { action: "trial_used" };
  if (
    d.action === "retire_required" &&
    typeof d.checkout_id === "string" &&
    d.checkout_id.startsWith("bill_")
  )
    return { action: "retire_required", checkoutId: d.checkout_id };
  throw new CheckoutError("CHECKOUT_UNAVAILABLE");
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
  /** First confirmed paid cycle; null = never paid. */
  activatedAt?: string | null;
  lastPaymentFailedAt?: string | null;
  providerCheckoutId?: string | null;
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
  /**
   * Card trial that ended without a confirmed payment (display only): "failed" when a verified
   * webhook reported a declined charge after the trial end, otherwise "pending"; null for any other
   * subscription (including trials the teacher cancelled).
   */
  paymentState: "pending" | "failed" | null;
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
  const unpaidTrialEnded =
    !inTrial &&
    !sub.activatedAt &&
    trialEnd !== null &&
    t >= trialEnd &&
    (sub.status === "trialing" || (sub.status === "cancelled" && sub.cancelRequestedAt === null));
  const paymentState: SubscriptionSummary["paymentState"] = unpaidTrialEnded
    ? hasConfirmedFailure({
        trialEndsAt: sub.trialEndsAt ?? null,
        lastPaymentFailedAt: sub.lastPaymentFailedAt ?? null,
      })
      ? "failed"
      : "pending"
    : null;
  // the date shown for an unpaid ended trial is the trial end
  if (unpaidTrialEnded) accessUntil = trialEnd;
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
    paymentState,
  };
}

export interface CheckoutDeps {
  config: CheckoutConfigResult;
  now: () => Date;
  /** Receives the stage durations of one checkout request (ms; no ids, tokens or payloads). */
  reportTimings?: (timings: CheckoutTimings) => void;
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
  /** POST /subscriptions/cancel. `definite` = the provider refused (4xx), so nothing was cancelled. */
  cancelAtProvider: (
    providerSubscriptionId: string,
    config: CheckoutConfig,
  ) => Promise<{ ok: true } | { ok: false; definite: boolean; alreadyInactive: boolean }>;
  /** GET /v2/subscriptions/get (read only); throws when AbacatePay cannot be read. */
  gatewaySubscription: (
    providerSubscriptionId: string,
    config: CheckoutConfig,
  ) => Promise<GatewaySubscription | "not_found">;
  /**
   * public.billing_apply_event (same path as webhooks): the gateway's cancellation, or the
   * reconciliation's synthetic payment event.
   */
  applyRegularizationEvent: (
    params: RegularizationEventParams | ReconcileEventParams,
    config: CheckoutConfig,
  ) => Promise<{ outcome: string }>;
  /** GET /subscriptions/checkouts/get + /subscriptions/list?checkoutId (read only; throws). */
  gatewayCheckout: (
    checkoutId: string,
    config: CheckoutConfig,
  ) => Promise<{ checkout: GatewayCheckout | null; subscriptions: GatewaySubscription[] }>;
  /** POST /subscriptions/checkouts/delete (the link stops accepting payment). */
  deleteCheckout: (checkoutId: string, config: CheckoutConfig) => Promise<{ ok: boolean }>;
  /** public.billing_retire_pending_checkout: the claim stops offering this pending checkout. */
  retirePendingCheckout: (
    input: { teacherId: string; checkoutId: string },
    config: CheckoutConfig,
  ) => Promise<boolean>;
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

// One service-role client per warm server instance (no per-call client setup; connections reused).
const newAdminClient = (config: CheckoutConfig) =>
  createClient(config.supabaseUrl, config.serviceRoleKey, sessionOptions);
const adminClients = new Map<string, ReturnType<typeof newAdminClient>>();
function adminClient(config: CheckoutConfig) {
  const key = `${config.supabaseUrl}|${config.serviceRoleKey}`;
  let client = adminClients.get(key);
  if (!client) {
    client = newAdminClient(config);
    adminClients.set(key, client);
  }
  return client;
}

/** `sub` of a JWT WITHOUT verifying it: only used to start a request that PostgREST verifies itself. */
export function unverifiedJwtSubject(bearer: string): string | null {
  const payload = bearer.split(".")[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(
      Buffer.from(payload.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"),
    ) as { sub?: unknown };
    return typeof json.sub === "string" && /^[0-9a-f-]{36}$/i.test(json.sub) ? json.sub : null;
  } catch {
    return null;
  }
}

const defaultDeps: Omit<CheckoutDeps, "config"> = {
  now: () => new Date(),
  async identify(bearer, config) {
    const client = createClient(config.supabaseUrl, config.publishableKey, {
      ...sessionOptions,
      global: { headers: { Authorization: `Bearer ${bearer}` } },
    });
    const isSuperAdmin = (userId: string) =>
      client.rpc("has_role", { _user_id: userId, _role: "super_admin" });
    // getUser (Auth) and has_role run together: has_role goes with the same bearer, which
    // PostgREST verifies, and its answer is used only for the user getUser confirms.
    const guess = unverifiedJwtSubject(bearer);
    const [user, guessedRole] = await Promise.all([
      client.auth.getUser(bearer),
      guess ? isSuperAdmin(guess) : Promise.resolve(null),
    ]);
    // A temporary Auth failure (network, 5xx, 429) is not an expired session: the teacher is told
    // to retry (the page retries by itself) instead of being sent back to sign in.
    if (user.error && isTemporaryAuthFailure(user.error))
      throw new CheckoutError("CHECKOUT_AUTH_UNAVAILABLE");
    if (user.error || !user.data.user) return null;
    const userId = user.data.user.id;
    const role = guess === userId && guessedRole ? guessedRole : await isSuperAdmin(userId);
    if (role.error) throw new CheckoutError("CHECKOUT_UNAVAILABLE");
    return { userId, isSuperAdmin: role.data === true };
  },
  async legalAcceptance(teacherId, config) {
    const admin = adminClient(config);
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
    const admin = adminClient(config);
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
    const admin = adminClient(config);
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
    const admin = adminClient(config);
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
    const admin = adminClient(config);
    await admin.rpc("billing_release_checkout_claim", {
      p_teacher_id: teacherId,
      p_dev_mode: config.devMode,
      p_lease: lease,
    });
  },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  async trialEligible(teacherId, config) {
    const admin = adminClient(config);
    const { data, error } = await admin.rpc("billing_trial_eligible", {
      p_teacher_id: teacherId,
      p_dev_mode: config.devMode,
    });
    if (error) throw new CheckoutError("CHECKOUT_UNAVAILABLE");
    return data === true;
  },
  async currentSubscription(teacherId, config) {
    const admin = adminClient(config);
    const { data, error } = await admin
      .from("billing_subscriptions")
      .select(
        "id, provider_subscription_id, provider_checkout_id, status, method, current_period_end, grace_until, cancel_requested_at, trial_ends_at, activated_at, last_payment_failed_at",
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
      activatedAt: text(row.activated_at),
      lastPaymentFailedAt: text(row.last_payment_failed_at),
      providerCheckoutId: text(row.provider_checkout_id),
    };
  },
  async setCancelRequest({ teacherId, subscriptionId, requested }, config) {
    const admin = adminClient(config);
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
  async gatewaySubscription(providerSubscriptionId, config) {
    return gatewayReaderFor(config.apiKey).getSubscription(providerSubscriptionId);
  },
  async gatewayCheckout(checkoutId, config) {
    const reader = gatewayReaderFor(config.apiKey);
    const [checkout, subscriptions] = await Promise.all([
      reader.getCheckout(checkoutId),
      reader.listCheckoutSubscriptions(checkoutId),
    ]);
    return { checkout, subscriptions };
  },
  async deleteCheckout(checkoutId, config) {
    return deleteCheckoutAtProvider(checkoutId, config);
  },
  async retirePendingCheckout({ teacherId, checkoutId }, config) {
    const { data, error } = await adminClient(config).rpc("billing_retire_pending_checkout", {
      p_teacher_id: teacherId,
      p_dev_mode: config.devMode,
      p_checkout_id: checkoutId,
    });
    if (error) {
      console.error("[billing] checkout retire failed", error.code ?? "");
      throw new CheckoutError("CHECKOUT_UNAVAILABLE");
    }
    return data === true;
  },
  async applyRegularizationEvent(params, config) {
    const billing = {
      apiKey: config.apiKey,
      supabaseUrl: config.supabaseUrl,
      serviceRoleKey: config.serviceRoleKey,
    } as BillingServerConfig;
    return applyEventWithServiceRole(
      params as unknown as Parameters<typeof applyEventWithServiceRole>[0],
      billing,
    );
  },
};

/**
 * POST /v2/subscriptions/checkouts/delete (documented): the subscription checkout link stops
 * accepting payment. AbacatePay subscription checkouts never expire on their own (they stay PENDING
 * until paid), so the account deletion uses this, and only for a PENDING checkout of the same teacher
 * from which no subscription was created. Subscriptions already created are NOT affected by it.
 */
export async function deleteCheckoutAtProvider(
  checkoutId: string,
  config: Pick<CheckoutConfig, "apiKey">,
): Promise<{ ok: boolean }> {
  let response: Response;
  try {
    response = await fetch(
      `${ABACATEPAY_API_BASE}/subscriptions/checkouts/delete?id=${encodeURIComponent(checkoutId)}`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${config.apiKey}`, Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      },
    );
  } catch {
    return { ok: false };
  }
  if (response.ok) return { ok: true };
  console.error("[billing] checkout delete failed", response.status);
  return { ok: false };
}

/**
 * The same POST /subscriptions/cancel used by the teacher cancellation, reused by the account
 * deletion (src/lib/account/account-deletion.server.ts); no rule of its own.
 */
/**
 * Whether a Supabase Auth error means "try again" rather than "sign in again": no HTTP answer
 * (network/timeout: status 0 or missing, AuthRetryableFetchError), rate limit (429) or a server
 * error (5xx). Invalid or expired tokens (400/401/403/404/422) stay "sign in again". Pure.
 */
export function isTemporaryAuthFailure(error: { status?: number; name?: string } | null): boolean {
  if (!error) return false;
  if (error.name === "AuthRetryableFetchError") return true;
  const status = typeof error.status === "number" ? error.status : 0;
  return status === 0 || status === 429 || status >= 500;
}

/** Default identification (getUser ∥ has_role); exported for tests. */
export const identifyFromBearer: CheckoutDeps["identify"] = (bearer, config) =>
  defaultDeps.identify(bearer, config);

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

// ── Pre-checkout checks: read in parallel, evaluated in the original order ──────────────────────

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };
function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
}
async function unwrap<T>(settled: Promise<Settled<T>>): Promise<T> {
  const result = await settled;
  if (!result.ok) throw result.error;
  return result.value;
}

/**
 * The four independent database reads that decide whether a teacher may subscribe. They only READ
 * (nothing is claimed or created) and start together, for the teacher already identified from the
 * validated bearer; each result is still checked in the same order and with the same rules as
 * before, so a failure keeps its previous precedence (legal → current access → trial).
 */
interface SubscribeChecks {
  legal: Promise<Settled<Awaited<ReturnType<CheckoutDeps["legalAcceptance"]>>>> | null;
  access: Promise<Settled<TeacherAccess>> | null;
  current: Promise<Settled<CurrentSubscription | null>>;
  trial: Promise<Settled<boolean>>;
}
function startSubscribeChecks(
  teacherId: string,
  config: CheckoutConfig,
  deps: CheckoutDeps,
  current?: Promise<Settled<CurrentSubscription | null>>,
): SubscribeChecks {
  return {
    // drafts are never offered for acceptance
    legal: LEGAL_DOCUMENTS_APPROVED ? settle(deps.legalAcceptance(teacherId, config)) : null,
    // production: the database is the authority (manual Pro is never sold a subscription)
    access: config.devMode ? null : settle(deps.teacherAccess(teacherId, config)),
    current: current ?? settle(deps.currentSubscription(teacherId, config)),
    trial: settle(deps.trialEligible(teacherId, config)),
  };
}

/** Refuses the checkout while the teacher owes the current legal acceptance (decided by the DB). */
async function assertLegalAcceptance(checks: SubscribeChecks) {
  if (!checks.legal) return;
  const status = await unwrap(checks.legal);
  if (status === "not_deployed") return;
  if (status.required && !status.accepted)
    throw new CheckoutError("CHECKOUT_LEGAL_ACCEPTANCE_REQUIRED");
}

async function assertCanSubscribe(
  checks: SubscribeChecks,
  deps: CheckoutDeps,
  options: { allowEndedTrial?: boolean } = {},
) {
  if (checks.access) {
    const access = await unwrap(checks.access);
    if (access.source === "manual") throw new CheckoutError("CHECKOUT_ALREADY_PRO");
    if (access.source === "paid" && access.hasAccess)
      throw new CheckoutError("CHECKOUT_ALREADY_SUBSCRIBED");
  }
  // a running trial or paid period blocks a second subscription (Modo Teste: duplicates only)
  const current = await unwrap(checks.current);
  if (current?.status === "trialing") {
    // a trial that ended unpaid may still be charged by AbacatePay: only the regularization flow
    // (gateway state verified, previous subscription cancelled and synced) goes on from here
    if (!isEndedUnpaidTrial(regularizationRow(current), deps.now()))
      throw new CheckoutError("CHECKOUT_ALREADY_SUBSCRIBED");
    if (!options.allowEndedTrial) throw new CheckoutError("CHECKOUT_REGULARIZATION_REQUIRED");
    return;
  }
  if (current && summarizeSubscription(current, deps.now()).hasAccess)
    throw new CheckoutError("CHECKOUT_ALREADY_SUBSCRIBED");
}

// ── Timing (safe: durations and outcome only) ───────────────────────────────────────────────────

export interface CheckoutTimings {
  /** First request served by this server instance (cold start). */
  cold: boolean;
  outcome: "created" | "reused" | "refused" | "failed";
  total: number;
  auth: number;
  checks: number;
  claim: number;
  provider: number;
  register: number;
  claimRetries: number;
}
let instanceWarm = false;

function defaultReportTimings(timings: CheckoutTimings) {
  console.info("[billing] checkout timings", JSON.stringify(timings));
}

/** Server-Timing header value (durations only). */
export function serverTimingHeader(t: CheckoutTimings): string {
  return [
    `auth;dur=${t.auth}`,
    `checks;dur=${t.checks}`,
    `claim;dur=${t.claim}`,
    `provider;dur=${t.provider}`,
    `register;dur=${t.register}`,
    `total;dur=${t.total}`,
  ].join(", ");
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
      reason:
        | "unavailable"
        | "already_pro"
        | "already_subscribed"
        | "legal_required"
        /** trial ended unpaid: the page offers "Regularizar pagamento" (see `regularization`) */
        | "regularization";
    };

/** Payment regularization after a trial that ended unpaid (card or Pix, never a new trial). */
export interface RegularizationOverview {
  state: RegularizationState;
  options: { method: BloomProPaymentMethod; priceCents: number }[];
}

export interface BillingOverview {
  mode: "sandbox" | "production" | null;
  subscription: SubscriptionSummary | null;
  checkout: CheckoutAvailability;
  regularization?: RegularizationOverview | null;
}

const REGULARIZATION_METHODS: BloomProPaymentMethod[] = ["CARD", "PIX"];

function regularizationRow(current: CurrentSubscription) {
  return {
    status: current.status,
    activatedAt: current.activatedAt ?? null,
    trialEndsAt: current.trialEndsAt ?? null,
    lastPaymentFailedAt: current.lastPaymentFailedAt ?? null,
    providerSubscriptionId: current.providerSubscriptionId,
    providerCheckoutId: current.providerCheckoutId ?? null,
  };
}

async function readGateway(
  providerSubscriptionId: string | null,
  config: CheckoutConfig,
  deps: CheckoutDeps,
): Promise<GatewayRead> {
  if (!providerSubscriptionId) return "error";
  try {
    return await deps.gatewaySubscription(providerSubscriptionId, config);
  } catch {
    return "error";
  }
}

/**
 * A payment AbacatePay proves (a current paid cycle after the trial; ACTIVE alone never counts),
 * recorded through the EXISTING reconciliation: decideReconciliation's synthetic
 * `subscription.renewed` event (deterministic id, idempotent) goes to billing_apply_event, the same
 * database path as the webhook and the cron, which activates the row and restores access. On
 * demand only (the teacher's request); never a direct row update. True = recorded.
 */
async function restoreProvenPayment(
  current: CurrentSubscription,
  teacherId: string,
  gateway: GatewayRead,
  config: CheckoutConfig,
  deps: CheckoutDeps,
): Promise<boolean> {
  if (gateway === "error" || gateway === "not_found") return false;
  const correction = regularizationPaymentCorrection(
    {
      ...regularizationRow(current),
      id: current.id,
      teacherId,
      method: current.method,
      currentPeriodEnd: current.currentPeriodEnd,
      cancelRequestedAt: current.cancelRequestedAt,
    },
    gateway,
    config.devMode,
    deps.now(),
  );
  if (!correction) return false;
  try {
    const { outcome } = await deps.applyRegularizationEvent(correction, config);
    return CORRECTION_OK_OUTCOMES.has(outcome);
  } catch {
    return false;
  }
}

/**
 * Makes sure the previous subscription can no longer charge the teacher, from the REAL AbacatePay
 * state, before any new checkout: refuses while a payment may be processing or already exists,
 * cancels an overdue one only with the teacher's explicit authorization (and reads it back as
 * CANCELLED), then records the cancellation in Bloom through billing_apply_event, so the claim and
 * the webhook never see two live subscriptions. Nothing is deleted.
 */
async function settlePreviousSubscription(
  current: CurrentSubscription,
  teacherId: string,
  config: CheckoutConfig,
  deps: CheckoutDeps,
  confirmCancel: boolean,
) {
  const row = regularizationRow(current);
  let gateway = await readGateway(row.providerSubscriptionId, config, deps);
  const state = decideRegularization(row, gateway, config.devMode, deps.now());
  if (state === "payment_confirmed") {
    // proven paid at AbacatePay: restore access instead of charging again
    const restored = await restoreProvenPayment(current, teacherId, gateway, config, deps);
    throw new CheckoutError(restored ? "CHECKOUT_ACCESS_RESTORED" : "CHECKOUT_PAYMENT_CONFIRMED");
  }
  if (state === "processing") throw new CheckoutError("CHECKOUT_PAYMENT_PROCESSING");
  if (state === "awaiting_result") throw new CheckoutError("CHECKOUT_PAYMENT_UNCONFIRMED");
  if (state === "unavailable") throw new CheckoutError("CHECKOUT_UNAVAILABLE");

  let knownPolicy: "NOW" | null = null;
  if (state === "needs_cancel") {
    if (!confirmCancel) throw new CheckoutError("CHECKOUT_CANCEL_CONFIRMATION_REQUIRED");
    const result = await deps.cancelAtProvider(row.providerSubscriptionId!, config);
    if (!result.ok && !result.alreadyInactive)
      throw new CheckoutError("CHECKOUT_PREVIOUS_NOT_CANCELLED");
    // only AbacatePay's own answer counts: read it back
    gateway = await readGateway(row.providerSubscriptionId, config, deps);
    const after = decideRegularization(row, gateway, config.devMode, deps.now());
    if (after === "payment_confirmed" || after === "awaiting_result")
      // paid (or possibly paid) right before the cancellation: never charged again here
      throw new CheckoutError("CHECKOUT_PAYMENT_UNCONFIRMED");
    if (after !== "ready") throw new CheckoutError("CHECKOUT_PREVIOUS_NOT_CANCELLED");
    // POST /subscriptions/cancel is documented as immediate (cancelPolicy NOW)
    knownPolicy = "NOW";
  }

  if (current.status === "cancelled") return; // already recorded by the webhook
  const params = regularizationCancelEvent(
    row,
    gateway as GatewaySubscription,
    config.devMode,
    deps.now(),
    knownPolicy,
  );
  if (!params) throw new CheckoutError("CHECKOUT_UNAVAILABLE");
  let outcome: string;
  try {
    ({ outcome } = await deps.applyRegularizationEvent(params, config));
  } catch {
    throw new CheckoutError("CHECKOUT_UNAVAILABLE");
  }
  if (!REGULARIZATION_SYNC_OK.has(outcome)) throw new CheckoutError("CHECKOUT_UNAVAILABLE");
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
  };
  let identity: Awaited<ReturnType<typeof identifyTeacher>>;
  try {
    identity = await identifyTeacher(authorization, deps);
  } catch (error) {
    // temporary Auth failure: an error the page retries, never "not available for your account"
    if (
      error instanceof CheckoutError &&
      error.code !== "CHECKOUT_AUTH_REQUIRED" &&
      error.code !== "CHECKOUT_AUTH_UNAVAILABLE"
    )
      return unavailable;
    throw error;
  }
  const { config, teacherId, isSuperAdmin } = identity;
  const mode = config.devMode ? "sandbox" : "production";
  const currentRead = settle(deps.currentSubscription(teacherId, config));
  const allowed = checkoutAllowed(config, teacherId, isSuperAdmin);
  // the remaining checks start together with the subscription read (one round trip, not four)
  const checks = allowed ? startSubscribeChecks(teacherId, config, deps, currentRead) : null;
  const currentResult = await currentRead;
  const current = currentResult.ok ? currentResult.value : null;
  const subscription = current ? summarizeSubscription(current, deps.now()) : null;

  if (!checks) return { mode, subscription, checkout: { available: false, reason: "unavailable" } };
  try {
    await assertLegalAcceptance(checks);
    await assertCanSubscribe(checks, deps, { allowEndedTrial: true });
    if (current && isEndedUnpaidTrial(regularizationRow(current), deps.now())) {
      // read only: the page shows the state AbacatePay reports now; a proven payment is recorded only
      // when the teacher asks (restoreRegularizedAccess / the regularization request)
      const row = regularizationRow(current);
      const gateway = await readGateway(row.providerSubscriptionId, config, deps);
      return {
        mode,
        subscription,
        checkout: { available: false, reason: "regularization" },
        regularization: {
          state: decideRegularization(row, gateway, config.devMode, deps.now()),
          options: REGULARIZATION_METHODS.map((method) => ({
            method,
            priceCents: BLOOM_PRO_MONTHLY_PRICE_CENTS[method],
          })),
        },
      };
    }
    const trial = await unwrap(checks.trial);
    // a first subscription always starts with the trial: without the trial product it stays closed
    if (trial && !config.trialProductId)
      return { mode, subscription, checkout: { available: false, reason: "unavailable" } };
    return {
      mode,
      subscription,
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
    return { mode, subscription, checkout: { available: false, reason } };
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

/** Regularization after a trial that ended unpaid (card or Pix, never a new trial). */
export interface CheckoutRequestOptions {
  regularize?: boolean;
  /** The teacher authorized cancelling the previous (overdue) subscription at AbacatePay. */
  confirmCancel?: boolean;
}

export async function startProCheckout(
  authorization: string | undefined,
  method: unknown,
  requestOrigin: string | null,
  overrides: Partial<CheckoutDeps> = {},
  request: CheckoutRequestOptions = {},
): Promise<{ url: string }> {
  // new subscriptions: card only; a regularization may also pay with Pix Automático
  if (!isPaymentMethod(method) || (method !== NEW_SUBSCRIPTION_METHOD && !request.regularize))
    throw new CheckoutError("CHECKOUT_INVALID_METHOD");
  const deps = resolveDeps(overrides);
  const started = performance.now();
  const timings: CheckoutTimings = {
    cold: !instanceWarm,
    outcome: "failed",
    total: 0,
    auth: 0,
    checks: 0,
    claim: 0,
    provider: 0,
    register: 0,
    claimRetries: 0,
  };
  instanceWarm = true;
  const timed = async <T>(
    stage: "auth" | "checks" | "claim" | "provider" | "register",
    run: () => Promise<T>,
  ) => {
    const t0 = performance.now();
    try {
      return await run();
    } finally {
      timings[stage] += Math.round(performance.now() - t0);
    }
  };
  try {
    const result = await runCheckout(
      deps,
      authorization,
      method,
      requestOrigin,
      timed,
      timings,
      request,
    );
    timings.outcome = result.reused ? "reused" : "created";
    return { url: result.url };
  } catch (error) {
    timings.outcome =
      error instanceof CheckoutError &&
      error.code !== "CHECKOUT_PROVIDER_ERROR" &&
      error.code !== "CHECKOUT_REGISTER_FAILED" &&
      error.code !== "CHECKOUT_UNAVAILABLE"
        ? "refused"
        : "failed";
    throw error;
  } finally {
    timings.total = Math.round(performance.now() - started);
    try {
      (deps.reportTimings ?? defaultReportTimings)(timings);
    } catch {
      // measuring never breaks the checkout
    }
  }
}

/** Pending checkouts retired in one request at most (normally one: older links are retired as found). */
export const CHECKOUT_RETIRE_LIMIT = 3;

/**
 * Retires one older pending checkout only once AbacatePay proves it can no longer take a payment
 * (see checkout-retirement.ts); a payment found or in progress, or any doubt, refuses the request.
 */
async function retirePendingCheckout(
  teacherId: string,
  checkoutId: string,
  config: CheckoutConfig,
  deps: CheckoutDeps,
) {
  let before: Awaited<ReturnType<CheckoutDeps["gatewayCheckout"]>>;
  try {
    before = await deps.gatewayCheckout(checkoutId, config);
  } catch {
    throw new CheckoutError("CHECKOUT_PREVIOUS_PENDING");
  }
  const decision = decideRetireBefore(before.checkout, before.subscriptions, config.devMode);
  if (decision === "paid") throw new CheckoutError("CHECKOUT_PAYMENT_PROCESSING");
  if (decision === "unconfirmed") throw new CheckoutError("CHECKOUT_PREVIOUS_PENDING");
  if (decision === "delete") {
    const deleted = await deps.deleteCheckout(checkoutId, config);
    let after: Awaited<ReturnType<CheckoutDeps["gatewayCheckout"]>> | null = null;
    try {
      after = await deps.gatewayCheckout(checkoutId, config);
    } catch {
      after = null;
    }
    const result = decideRetireAfter(
      deleted,
      after ? after.checkout : "error",
      after ? after.subscriptions : "error",
    );
    if (result === "paid") throw new CheckoutError("CHECKOUT_PAYMENT_PROCESSING");
    if (result !== "retired") throw new CheckoutError("CHECKOUT_PREVIOUS_PENDING");
  }
  await deps.retirePendingCheckout({ teacherId, checkoutId }, config);
}

/**
 * "Já paguei": the teacher asks Bloom to check AbacatePay now. When the payment is proven (a current
 * paid cycle after the trial), the existing reconciliation event restores access; otherwise nothing
 * changes and the current regularization state is returned.
 */
export async function restoreRegularizedAccess(
  authorization: string | undefined,
  overrides: Partial<CheckoutDeps> = {},
): Promise<{ restored: boolean; state: RegularizationState }> {
  const deps = resolveDeps(overrides);
  const { config, teacherId } = await identifyTeacher(authorization, deps);
  const current = await deps.currentSubscription(teacherId, config);
  if (!current || !isEndedUnpaidTrial(regularizationRow(current), deps.now()))
    return { restored: false, state: "unavailable" };
  const row = regularizationRow(current);
  const gateway = await readGateway(row.providerSubscriptionId, config, deps);
  const state = decideRegularization(row, gateway, config.devMode, deps.now());
  if (state !== "payment_confirmed") return { restored: false, state };
  const restored = await restoreProvenPayment(current, teacherId, gateway, config, deps);
  return { restored, state };
}

type Timed = <T>(
  stage: "auth" | "checks" | "claim" | "provider" | "register",
  run: () => Promise<T>,
) => Promise<T>;

async function runCheckout(
  deps: CheckoutDeps,
  authorization: string | undefined,
  method: BloomProPaymentMethod,
  requestOrigin: string | null,
  timed: Timed,
  timings: CheckoutTimings,
  request: CheckoutRequestOptions = {},
): Promise<{ url: string; reused: boolean }> {
  const { config, teacherId, isSuperAdmin } = await timed("auth", () =>
    identifyTeacher(authorization, deps),
  );
  if (!checkoutAllowed(config, teacherId, isSuperAdmin))
    throw new CheckoutError("CHECKOUT_UNAVAILABLE");

  // before anything is claimed or created at AbacatePay: the four reads run together, the rules
  // are applied in the same order as before
  const withTrial = await timed("checks", async () => {
    const checks = startSubscribeChecks(teacherId, config, deps);
    await assertLegalAcceptance(checks);
    await assertCanSubscribe(checks, deps, { allowEndedTrial: request.regularize === true });
    if (!(config.appUrl ?? requestOrigin)) throw new CheckoutError("CHECKOUT_UNAVAILABLE");
    if (request.regularize) {
      const current = await unwrap(checks.current);
      if (!current || !isEndedUnpaidTrial(regularizationRow(current), deps.now()))
        throw new CheckoutError("CHECKOUT_UNAVAILABLE");
      await settlePreviousSubscription(
        current,
        teacherId,
        config,
        deps,
        request.confirmCancel === true,
      );
      return false; // never a second trial
    }
    if (method !== NEW_SUBSCRIPTION_METHOD) throw new CheckoutError("CHECKOUT_INVALID_METHOD");
    const trial = await unwrap(checks.trial);
    if (trial && !config.trialProductId) throw new CheckoutError("CHECKOUT_UNAVAILABLE");
    return trial;
  });
  const appUrl = (config.appUrl ?? requestOrigin) as string;

  // one checkout per teacher: decided in the database under a per-teacher lock
  const claim = await timed("claim", async () => {
    const claimOnce = async () => {
      let result = await deps.claimCheckout({ teacherId, method, withTrial }, config);
      for (let i = 0; result.action === "busy" && i < CHECKOUT_CLAIM_RETRIES; i++) {
        await deps.sleep(CHECKOUT_CLAIM_RETRY_MS);
        timings.claimRetries++;
        result = await deps.claimCheckout({ teacherId, method, withTrial }, config);
      }
      return result;
    };
    let result = await claimOnce();
    // older payable links are retired (proven unpayable at AbacatePay) before anything is created
    for (let i = 0; result.action === "retire_required" && i < CHECKOUT_RETIRE_LIMIT; i++) {
      await retirePendingCheckout(teacherId, result.checkoutId, config, deps);
      result = await claimOnce();
    }
    return result;
  });
  if (claim.action === "busy") throw new CheckoutError("CHECKOUT_IN_PROGRESS");
  if (claim.action === "already_subscribed") throw new CheckoutError("CHECKOUT_ALREADY_SUBSCRIBED");
  if (claim.action === "regularization_required")
    throw new CheckoutError("CHECKOUT_REGULARIZATION_REQUIRED");
  if (claim.action === "retire_required") throw new CheckoutError("CHECKOUT_PREVIOUS_PENDING");
  if (claim.action === "trial_used") throw new CheckoutError("CHECKOUT_UNAVAILABLE");
  if (claim.action === "reuse") return { url: claim.url, reused: true };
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
      await timed("provider", () => deps.createCheckout(body, config)),
      method,
      config.devMode,
    );
    // registered before redirecting: the webhook resolves the teacher from this row
    await timed("register", () =>
      deps.registerCheckout({ teacherId, checkout, method, withTrial, lease }, config),
    );
  } catch (error) {
    await release();
    throw error;
  }
  return { url: checkout.url, reused: false };
}
