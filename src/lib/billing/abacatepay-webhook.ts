/**
 * AbacatePay webhooks (API v2): authenticity checks and normalization of subscription events.
 * SERVER ONLY (node:crypto). Pure functions: no network, no database, no environment reads.
 *
 * Every delivery carries two proofs (docs.abacatepay.com → Segurança dos webhooks):
 * - the webhook secret, in `X-Webhook-Secret` and `?webhookSecret=`, compared in constant time;
 * - `X-Webhook-Signature`: base64 HMAC-SHA256 of the RAW body with AbacatePay's public signing key.
 * Payloads are read tolerantly (new fields may appear), never with a rigid schema.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { normalizeCancelPolicy, type CancelPolicy } from "./cancel-policy";

export { CANCEL_POLICIES, normalizeCancelPolicy, type CancelPolicy } from "./cancel-policy";

/** AbacatePay's public HMAC key, the same for every account (published in the official docs). */
export const ABACATEPAY_WEBHOOK_SIGNING_KEY =
  "t9dXRhHHo3yDEj5pVDYz0frf7q6bMKyMRmxxCPIPp3RCplBfXRxqlC6ZpiWmOqj4L63qEaeUOtrCI8P0VMUgo6iIga2ri9ogaHFs0WIIywSMg0q7RmBfybe1E5XJcfC4IW3alNqym0tXoAKkzvfEjZxV6bE0oG2zJrNNYmUCKZyV0KZ3JS8Votf9EAWWYdiDkMkpbMdPggfh1EqHlVkMiTady6jOR3hyzGEHrIz2Ret0xHKMbiqkr9HS1JhNHDX9";

/** The docs require a webhook secret of 32 characters or more. */
export const MIN_WEBHOOK_SECRET_LENGTH = 32;

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Header first (it does not show up in URL logs), query string as the documented fallback. */
export function readWebhookSecret(headers: Headers, url: string): string {
  const fromHeader = headers.get("x-webhook-secret");
  if (fromHeader) return fromHeader;
  try {
    return new URL(url).searchParams.get("webhookSecret") ?? "";
  } catch {
    return "";
  }
}

export function verifyWebhookSecret(
  received: string,
  expected: string | null | undefined,
): boolean {
  if (!expected || expected.length < MIN_WEBHOOK_SECRET_LENGTH || !received) return false;
  return safeEqual(received, expected);
}

/** HMAC over the exact bytes received, before any JSON parsing. */
export function verifyWebhookSignature(
  rawBody: string | Uint8Array,
  signature: string | null | undefined,
): boolean {
  if (!signature) return false;
  const expected = createHmac("sha256", ABACATEPAY_WEBHOOK_SIGNING_KEY)
    .update(rawBody)
    .digest("base64");
  return safeEqual(expected, signature.trim());
}

export const SUBSCRIPTION_EVENT_TYPES = [
  "subscription.completed",
  "subscription.trial_started",
  "subscription.renewed",
  "subscription.payment_failed",
  "subscription.plan_changed",
  "subscription.cancelled",
] as const;
export type SubscriptionEventType = (typeof SUBSCRIPTION_EVENT_TYPES)[number];

/**
 * Events whose processing needs the cycle, read back from GET /subscriptions/get.
 * trial_started needs trialEndsAt (the card free trial; the database grants Bloom Pro until then).
 */
export const EVENTS_NEEDING_PERIOD: ReadonlySet<SubscriptionEventType> = new Set([
  "subscription.completed",
  "subscription.trial_started",
  "subscription.renewed",
  "subscription.cancelled",
]);

export interface NormalizedSubscriptionEvent {
  eventId: string;
  type: SubscriptionEventType;
  devMode: boolean;
  /** Latest timestamp the payload carries; orders out-of-order deliveries. */
  occurredAt: string;
  checkoutId: string;
  subscriptionId: string | null;
  customerId: string | null;
  method: "PIX" | "CARD" | null;
  amountCents: number | null;
  /**
   * Value of the latest payment (paidAmount, else amount). A card trial validates the card with
   * amount 0: the database never activates Pro on a zero payment.
   */
  paymentAmountCents: number | null;
  cancelPolicy: CancelPolicy | null;
  cancelledDueTo: string | null;
  canceledAt: string | null;
  /** plan_changed only: PENDING while requested, absent once applied. */
  planChangeStatus: string | null;
  /** Pix refusals carry a reject code; card failures carry the retry number. */
  rejectCode: string | null;
}

export type NormalizeResult =
  | { kind: "event"; event: NormalizedSubscriptionEvent }
  | { kind: "ignored"; reason: string; eventId: string | null }
  /** Known event carrying a value Bloom cannot interpret safely: nothing is applied, retried later. */
  | { kind: "unsupported"; reason: string; eventId: string }
  | { kind: "invalid"; reason: string };

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;
const int = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
/** Money in cents where 0 is meaningful (a card validation in the free trial charges R$ 0). */
const cents = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
const iso = (value: unknown): string | null => {
  const text = str(value);
  return text && !Number.isNaN(Date.parse(text)) ? new Date(text).toISOString() : null;
};

function latest(...values: (string | null)[]): string | null {
  const times = values.filter((v): v is string => v !== null).map((v) => Date.parse(v));
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}

/**
 * Reads only the fields Bloom needs. `checkout.completed` also fires for subscription payments
 * (frequency SUBSCRIPTION) and is ignored so a payment is never processed twice.
 * The teacher is NEVER read from the payload (metadata/externalId are not trusted): the database
 * resolves it from the checkout the Bloom server registered.
 */
export function normalizeAbacatePayEvent(body: unknown, now: Date = new Date()): NormalizeResult {
  if (!isObj(body)) return { kind: "invalid", reason: "body_not_object" };
  const eventId = str(body.id);
  const type = str(body.event);
  if (!eventId || !type) return { kind: "invalid", reason: "missing_id_or_event" };
  if (!(SUBSCRIPTION_EVENT_TYPES as readonly string[]).includes(type)) {
    return {
      kind: "ignored",
      reason:
        type === "checkout.completed" ? "handled_by_subscription_events" : "unsupported_event",
      eventId,
    };
  }
  if (typeof body.devMode !== "boolean") return { kind: "invalid", reason: "missing_dev_mode" };

  const data = isObj(body.data) ? body.data : {};
  const subscription = isObj(data.subscription) ? data.subscription : {};
  const checkout = isObj(data.checkout) ? data.checkout : {};
  const payment = isObj(data.payment) ? data.payment : {};
  const customer = isObj(data.customer) ? data.customer : {};

  const checkoutId = str(checkout.id);
  if (!checkoutId || !checkoutId.startsWith("bill_"))
    return { kind: "invalid", reason: "missing_checkout" };
  const subscriptionId = str(subscription.id);
  if (subscriptionId && !subscriptionId.startsWith("subs_"))
    return { kind: "invalid", reason: "bad_subscription_id" };

  const method = str(subscription.method)?.toUpperCase();
  const policy = normalizeCancelPolicy(subscription.cancelPolicy);
  // a cancellation is applied only with a documented policy (it decides when access ends)
  if (type === "subscription.cancelled" && policy === "unknown")
    return { kind: "unsupported", reason: "unknown_cancel_policy", eventId };
  const canceledAt = iso(subscription.canceledAt);
  const occurredAt =
    latest(iso(subscription.updatedAt), iso(payment.updatedAt), canceledAt) ?? now.toISOString();

  return {
    kind: "event",
    event: {
      eventId,
      type: type as SubscriptionEventType,
      devMode: body.devMode,
      occurredAt,
      checkoutId,
      subscriptionId,
      customerId: str(customer.id) ?? str(checkout.customerId),
      method: method === "PIX" || method === "CARD" ? method : null,
      amountCents: int(subscription.amount),
      paymentAmountCents: cents(payment.paidAmount) ?? cents(payment.amount),
      // other events never use the policy: an undocumented value there is dropped, not stored
      cancelPolicy: policy === "unknown" ? null : policy,
      cancelledDueTo: str(subscription.cancelledDueTo),
      canceledAt,
      planChangeStatus: type === "subscription.plan_changed" ? str(data.status) : null,
      rejectCode: str(data.rejectCode),
    },
  };
}

export interface SubscriptionPeriod {
  checkoutId: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  nextChargeAt: string | null;
  /** End of the free trial; null without trial. */
  trialEndsAt: string | null;
}

/** Tolerant read of GET /v2/subscriptions/get (`{ data: {...} }` envelope). */
export function parseSubscriptionPeriod(response: unknown): SubscriptionPeriod | null {
  const data = isObj(response) && isObj(response.data) ? response.data : null;
  if (!data) return null;
  return {
    checkoutId: str(data.checkoutId),
    periodStart: iso(data.currentPeriodStart),
    periodEnd: iso(data.currentPeriodEnd),
    nextChargeAt: iso(data.nextChargeAt),
    trialEndsAt: iso(data.trialEndsAt),
  };
}

/** Parameters of `public.billing_apply_event(p_event jsonb)`. */
export function toApplyEventParams(
  event: NormalizedSubscriptionEvent,
  period: SubscriptionPeriod | null,
  payload: unknown,
) {
  return {
    event_id: event.eventId,
    event_type: event.type,
    dev_mode: event.devMode,
    occurred_at: event.occurredAt,
    checkout_id: event.checkoutId,
    subscription_id: event.subscriptionId,
    customer_id: event.customerId,
    method: event.method,
    amount_cents: event.amountCents,
    payment_amount_cents: event.paymentAmountCents,
    cancel_policy: event.cancelPolicy,
    cancelled_due_to: event.cancelledDueTo,
    canceled_at: event.canceledAt,
    plan_change_status: event.planChangeStatus,
    period_start: period?.periodStart ?? null,
    period_end: period?.periodEnd ?? null,
    next_charge_at: period?.nextChargeAt ?? null,
    trial_ends_at: period?.trialEndsAt ?? null,
    payload,
  };
}

/** Audit copy without personal data (customer and payer details stay only at AbacatePay). */
export function redactPayload(body: unknown): unknown {
  if (!isObj(body) || !isObj(body.data)) return body;
  const { customer: _customer, payerInformation: _payer, ...data } = body.data;
  return { ...body, data };
}
