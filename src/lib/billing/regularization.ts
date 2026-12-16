/**
 * Payment regularization after a card free trial that ended without a confirmed payment. PURE:
 * no I/O; the server (abacatepay-checkout.server.ts) reads the gateway and applies the decision.
 *
 * A new subscription (card or Pix, never a new trial) may only be created once the previous one can
 * no longer charge the teacher, which is decided from the REAL AbacatePay state (GET
 * /v2/subscriptions/get), never from the age of the Bloom row:
 * - CANCELLED at AbacatePay: ready (the Bloom row is synced through billing_apply_event first).
 * - ACTIVE with a paid cycle after the trial: the payment exists (the webhook will grant access):
 *   no new subscription.
 * - ACTIVE, no paid cycle, within PAYMENT_PROCESSING_WINDOW_MS of the trial end and no failure seen:
 *   the first charge may still be processing: no new subscription.
 * - ACTIVE, no paid cycle, a failure seen, a retry scheduled or the window passed: overdue, and
 *   AbacatePay may still retry; the teacher must authorize cancelling it first (POST
 *   /subscriptions/cancel, then read back as CANCELLED).
 * - Anything unreadable, unknown, from the other environment or another checkout: unavailable
 *   (fail closed).
 */
import { normalizeCancelPolicy, type CancelPolicy } from "./cancel-policy";
import type { GatewaySubscription } from "./reconcile";

/** AbacatePay charges at the end of the trial; `retryPolicy.retryEvery` is 1 day. */
export const PAYMENT_PROCESSING_WINDOW_MS = 24 * 60 * 60_000;
/** A paid cycle ends well after the trial (a month); tolerance for clock and rounding. */
const PAID_CYCLE_MARGIN_MS = 60 * 60_000;

export type RegularizationState =
  /** previous subscription cancelled at AbacatePay: a new checkout may be created */
  | "ready"
  /** overdue and still able to charge: needs the teacher's authorization to cancel it first */
  | "needs_cancel"
  /** the first charge after the trial may still be processing */
  | "processing"
  /** AbacatePay already shows a paid cycle: access arrives with the webhook */
  | "payment_confirmed"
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

  if (gateway.status === "CANCELLED") return "ready";
  if (gateway.status !== "ACTIVE") return "unavailable";

  const t = now.getTime();
  const trialEnd = ms(row.trialEndsAt)!;
  const periodEnd = ms(gateway.periodEnd);
  if (periodEnd !== null && periodEnd > t && periodEnd > trialEnd + PAID_CYCLE_MARGIN_MS)
    return "payment_confirmed";
  const failedAt = ms(row.lastPaymentFailedAt);
  if (failedAt !== null && failedAt >= trialEnd) return "needs_cancel";
  const nextCharge = ms(gateway.nextChargeAt);
  if (nextCharge !== null && nextCharge > t && nextCharge > trialEnd + PAID_CYCLE_MARGIN_MS)
    return "needs_cancel"; // a later attempt is scheduled: the charge at the trial end did not pay
  if (t < trialEnd + PAYMENT_PROCESSING_WINDOW_MS) return "processing";
  return "needs_cancel";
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
