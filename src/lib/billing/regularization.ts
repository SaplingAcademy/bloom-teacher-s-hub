/**
 * Payment regularization after a card free trial that ended without a confirmed payment. PURE:
 * no I/O; the server (abacatepay-checkout.server.ts) reads the gateway and applies the decision.
 *
 * What the AbacatePay API can and cannot prove (GET /v2/subscriptions/get, documented):
 * - It has NO payment data: no charge status, attempts or decline reason, and no endpoint lists a
 *   subscription's charges. While AbacatePay retries a declined cycle the subscription stays ACTIVE,
 *   so a decline and a charge not yet made look the same. Only a signed webhook carries the payment
 *   (`payment.status`), including a delivery re-sent from the AbacatePay dashboard.
 * - CANCELLED is final ("não volta a ficar ativa"): no new charge can happen.
 * - currentPeriodStart/currentPeriodEnd/nextChargeAt are dates outside the response schema: they are
 *   NEVER taken as proof of payment (nor ACTIVE). A cycle date after the trial is only a sign that a
 *   payment MAY exist, so it blocks cancelling and charging again — it never grants access.
 *
 * Decision (nothing is ever guessed):
 * - CANCELLED and no sign of a paid cycle → ready (a new checkout, never another trial, after the
 *   cancellation is recorded through billing_apply_event — also when its webhook never arrived).
 *   A cycle date after the trial is accepted only when AbacatePay reports the documented
 *   `max_payment_retries_exceeded` within the first cycle: the attempts of the only cycle that could
 *   have been charged all failed.
 * - ACTIVE with a failure confirmed by a verified webhook after the trial end AND the next attempt
 *   known and more than CHARGE_SAFETY_MARGIN_MS away → needs_cancel (only with the teacher's
 *   authorization; read back as CANCELLED).
 * - Any other ACTIVE (no confirmed failure, retry due/unknown/imminent, a cycle date after the
 *   trial) → awaiting_confirmation: nothing cancelled or created. AbacatePay cancels the
 *   subscription itself when its retries run out, which makes it ready.
 * - Unreadable, unknown, other environment or another checkout → unavailable (fail closed).
 */
import { normalizeCancelPolicy, type CancelPolicy } from "./cancel-policy";
import type { GatewaySubscription } from "./reconcile";

/**
 * Tolerance for clocks and rounding, and the minimum distance to the next charge attempt for a
 * cancellation: closer than this a charge may be starting.
 */
export const CHARGE_SAFETY_MARGIN_MS = 60 * 60_000;
/** Retries of the first cycle end long before a second one (monthly plan, retryEvery 1 day). */
export const FIRST_CYCLE_WINDOW_MS = 25 * 24 * 60 * 60_000;
/** Documented `cancelledDueTo` when every charge attempt failed. */
export const RETRIES_EXHAUSTED = "max_payment_retries_exceeded";

export type RegularizationState =
  /** previous subscription cancelled at AbacatePay: a new checkout may be created */
  | "ready"
  /** confirmed failure, next attempt far away: cancelling it needs the teacher's authorization */
  | "needs_cancel"
  /** ACTIVE without enough confirmation (or a sign of payment): nothing cancelled or created */
  | "awaiting_confirmation"
  /** gateway unreadable or inconsistent: nothing is created (fail closed) */
  | "unavailable";

export interface RegularizationRow {
  status: string;
  activatedAt: string | null;
  trialEndsAt: string | null;
  lastPaymentFailedAt: string | null;
  providerSubscriptionId: string | null;
  providerCheckoutId: string | null;
}

const ms = (value: string | null | undefined) => {
  const t = value ? Date.parse(value) : Number.NaN;
  return Number.isNaN(t) ? null : t;
};

/**
 * The teacher's latest subscription is a card free trial that ended (or was cancelled) without any
 * confirmed payment. Rows that were ever paid (activated_at) follow the paid-period rules instead.
 */
export function isEndedUnpaidTrial(
  row: Pick<RegularizationRow, "status" | "activatedAt" | "trialEndsAt">,
  now: Date,
): boolean {
  const trialEnd = ms(row.trialEndsAt);
  return (
    trialEnd !== null &&
    trialEnd <= now.getTime() &&
    !row.activatedAt &&
    (row.status === "trialing" || row.status === "cancelled")
  );
}

/** A failure reported by a verified webhook after the trial ended (the charge was declined). */
export function hasConfirmedFailure(
  row: Pick<RegularizationRow, "trialEndsAt" | "lastPaymentFailedAt">,
): boolean {
  const trialEnd = ms(row.trialEndsAt);
  const failedAt = ms(row.lastPaymentFailedAt);
  return trialEnd !== null && failedAt !== null && failedAt >= trialEnd;
}

/**
 * A cycle date after the trial: a payment MAY exist. Never a proof of payment (dates only); used
 * only to refuse cancelling or charging again.
 */
export function paymentMayExist(trialEndsAt: string | null, gateway: GatewaySubscription): boolean {
  const trialEnd = ms(trialEndsAt);
  if (trialEnd === null) return true;
  const start = ms(gateway.periodStart);
  const end = ms(gateway.periodEnd);
  return (
    (end !== null && end > trialEnd + CHARGE_SAFETY_MARGIN_MS) ||
    (start !== null && start > trialEnd + CHARGE_SAFETY_MARGIN_MS)
  );
}

/** AbacatePay itself ended the first cycle after every attempt failed (documented cause). */
function retriesExhaustedInFirstCycle(trialEnd: number, gateway: GatewaySubscription): boolean {
  if (gateway.cancelledDueTo !== RETRIES_EXHAUSTED) return false;
  const at = ms(gateway.canceledAt) ?? ms(gateway.updatedAt);
  return at !== null && at >= trialEnd && at < trialEnd + FIRST_CYCLE_WINDOW_MS;
}

export type GatewayRead = GatewaySubscription | "not_found" | "error";

export function decideRegularization(
  row: RegularizationRow,
  gateway: GatewayRead,
  devMode: boolean,
  now: Date,
): RegularizationState {
  if (!isEndedUnpaidTrial(row, now) || !row.providerSubscriptionId) return "unavailable";
  if (gateway === "error" || gateway === "not_found") return "unavailable";
  if (gateway.id !== row.providerSubscriptionId) return "unavailable";
  if (gateway.devMode !== null && gateway.devMode !== devMode) return "unavailable";
  if (gateway.checkoutId && row.providerCheckoutId && gateway.checkoutId !== row.providerCheckoutId)
    return "unavailable";

  const trialEnd = ms(row.trialEndsAt)!;
  if (gateway.status === "CANCELLED")
    return !paymentMayExist(row.trialEndsAt, gateway) ||
      retriesExhaustedInFirstCycle(trialEnd, gateway)
      ? "ready"
      : "awaiting_confirmation";
  if (gateway.status !== "ACTIVE") return "unavailable";

  if (paymentMayExist(row.trialEndsAt, gateway)) return "awaiting_confirmation";
  const nextCharge = ms(gateway.nextChargeAt);
  if (
    hasConfirmedFailure(row) &&
    nextCharge !== null &&
    nextCharge > now.getTime() + CHARGE_SAFETY_MARGIN_MS
  )
    return "needs_cancel";
  return "awaiting_confirmation";
}

/** Outcomes of billing_apply_event meaning the previous trial row is cancelled in Bloom. */
export const REGULARIZATION_SYNC_OK: ReadonlySet<string> = new Set([
  "cancelled",
  "already_cancelled",
  "duplicate", // same gateway fact applied before (another tab or retry): idempotent
]);

/** Parameters of public.billing_apply_event (same shape as the webhook and the reconciliation). */
export interface RegularizationEventParams {
  event_id: string;
  event_type: "subscription.cancelled";
  dev_mode: boolean;
  occurred_at: string;
  checkout_id: string;
  subscription_id: string;
  customer_id: null;
  method: "PIX" | "CARD" | null;
  amount_cents: null;
  payment_amount_cents: null;
  cancel_policy: CancelPolicy | null;
  cancelled_due_to: string | null;
  canceled_at: string;
  plan_change_status: null;
  // no cycle: a never-paid trial must never gain a paid period from this event
  period_start: null;
  period_end: null;
  next_charge_at: null;
  trial_ends_at: null;
  source: "regularization";
  payload: Record<string, unknown>;
}

/**
 * The gateway's cancellation, recorded in Bloom through the same database path as a webhook.
 * Deterministic id (same fact = same event), never a direct row update. `knownPolicy` is NOW when
 * Bloom itself just cancelled through POST /subscriptions/cancel (documented as immediate); an
 * undocumented policy is otherwise never guessed (null result = do not sync, fail closed).
 */
export function regularizationCancelEvent(
  row: RegularizationRow,
  gateway: GatewaySubscription,
  devMode: boolean,
  now: Date,
  knownPolicy: "NOW" | null = null,
): RegularizationEventParams | null {
  if (!row.providerCheckoutId || gateway.status !== "CANCELLED") return null;
  const normalized = normalizeCancelPolicy(gateway.cancelPolicy);
  // an undocumented value is never guessed; an absent one is stored as absent (like the webhook) —
  // harmless here, since the event carries no cycle and the trial was never paid
  if (normalized === "unknown" && !knownPolicy) return null;
  const policy = normalized === "unknown" ? knownPolicy : (normalized ?? knownPolicy);
  const canceledAt = gateway.canceledAt ?? gateway.updatedAt ?? now.toISOString();
  return {
    event_id: `regularize:cancelled:${gateway.id}:${canceledAt}`,
    event_type: "subscription.cancelled",
    dev_mode: devMode,
    occurred_at: canceledAt,
    checkout_id: row.providerCheckoutId,
    subscription_id: gateway.id,
    customer_id: null,
    method: gateway.method,
    amount_cents: null,
    payment_amount_cents: null,
    cancel_policy: policy,
    cancelled_due_to: gateway.cancelledDueTo,
    canceled_at: canceledAt,
    plan_change_status: null,
    period_start: null,
    period_end: null,
    next_charge_at: null,
    trial_ends_at: null,
    source: "regularization",
    payload: {
      source: "regularization",
      gateway: {
        id: gateway.id,
        status: gateway.status,
        devMode: gateway.devMode,
        checkoutId: gateway.checkoutId,
        cancelPolicy: gateway.cancelPolicy,
        cancelledDueTo: gateway.cancelledDueTo,
        canceledAt: gateway.canceledAt,
      },
    },
  };
}
