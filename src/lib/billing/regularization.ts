/**
 * Payment regularization after a card free trial that ended without a confirmed payment. PURE:
 * no I/O; the server (abacatepay-checkout.server.ts) reads the gateway and applies the decision.
 *
 * A new subscription (card or Pix, never a new trial) may only be created once the previous one can
 * no longer charge the teacher, which is decided from the REAL AbacatePay state (GET
 * /v2/subscriptions/get), never from the age of the Bloom row. ACTIVE alone never proves a payment
 * (the subscription is ACTIVE during the trial and while retries are pending); only a paid cycle
 * after the trial does (`currentPeriodStart`/`currentPeriodEnd`, documented as "o ciclo pago"):
 * - CANCELLED at AbacatePay, no sign of a paid cycle: ready (the Bloom row is synced through
 *   billing_apply_event first).
 * - ACTIVE with a current paid cycle that starts after the trial: payment_confirmed — the existing
 *   reconciliation decision (decideReconciliation) turns it into the same synthetic event the cron
 *   would apply, so access is restored without waiting for the webhook.
 * - ACTIVE, no paid cycle, a FAILURE CONFIRMED by a verified webhook after the trial end AND the next
 *   attempt known and more than CHARGE_SAFETY_MARGIN_MS away: needs_cancel (the teacher may authorize
 *   cancelling it; no charge can be running at that moment).
 * - ACTIVE, no paid cycle, within PAYMENT_PROCESSING_WINDOW_MS of the trial end: processing.
 * - Any other doubt about the financial state (no confirmed failure, next attempt unknown, past or
 *   imminent, a cycle that looks paid but cannot be proven): awaiting_result — nothing is cancelled
 *   and nothing is created; AbacatePay finishes its retries and, if they fail, cancels the
 *   subscription itself (max_payment_retries_exceeded), which makes it ready.
 * - Anything unreadable, unknown, from the other environment or another checkout: unavailable
 *   (fail closed).
 */
import { normalizeCancelPolicy, type CancelPolicy } from "./cancel-policy";
import {
  decideReconciliation,
  type GatewaySubscription,
  type ReconcileCandidate,
  type ReconcileEventParams,
} from "./reconcile";

/** AbacatePay charges at the end of the trial; `retryPolicy.retryEvery` is 1 day. */
export const PAYMENT_PROCESSING_WINDOW_MS = 24 * 60 * 60_000;
/**
 * Tolerance for clocks and rounding (a paid cycle lasts a month), and the minimum distance to the
 * next charge attempt for a cancellation: closer than this a charge may be starting.
 */
export const CHARGE_SAFETY_MARGIN_MS = 60 * 60_000;

export type RegularizationState =
  /** previous subscription cancelled at AbacatePay: a new checkout may be created */
  | "ready"
  /** confirmed failure, next attempt far away: cancelling it needs the teacher's authorization */
  | "needs_cancel"
  /** the first charge after the trial may still be processing */
  | "processing"
  /** the financial state is not certain: nothing is cancelled or created until it is */
  | "awaiting_result"
  /** AbacatePay shows a paid cycle after the trial: access is restored by the reconciliation */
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

/** A failure reported by a verified webhook after the trial ended (the charge was declined). */
export function hasConfirmedFailure(
  row: Pick<RegularizationRow, "trialEndsAt" | "lastPaymentFailedAt">,
): boolean {
  const trialEnd = ms(row.trialEndsAt);
  const failedAt = ms(row.lastPaymentFailedAt);
  return trialEnd !== null && failedAt !== null && failedAt >= trialEnd;
}

/**
 * Proof of payment: a CURRENT paid cycle that starts after the trial (documented: currentPeriodStart
 * and currentPeriodEnd are the paid cycle). ACTIVE alone, nextChargeAt or the amount never count.
 */
export function hasPaidCycleAfterTrial(
  trialEndsAt: string | null,
  gateway: GatewaySubscription,
  now: Date,
): boolean {
  const trialEnd = ms(trialEndsAt);
  const start = ms(gateway.periodStart);
  const end = ms(gateway.periodEnd);
  return (
    gateway.status === "ACTIVE" &&
    trialEnd !== null &&
    start !== null &&
    end !== null &&
    start >= trialEnd - CHARGE_SAFETY_MARGIN_MS &&
    end > now.getTime() &&
    end > trialEnd + CHARGE_SAFETY_MARGIN_MS
  );
}

/** Any hint of a cycle after the trial (proven or not): never cancel or charge again on it. */
function cycleAfterTrialHint(trialEnd: number, gateway: GatewaySubscription): boolean {
  const start = ms(gateway.periodStart);
  const end = ms(gateway.periodEnd);
  return (
    (end !== null && end > trialEnd + CHARGE_SAFETY_MARGIN_MS) ||
    (start !== null && start > trialEnd + CHARGE_SAFETY_MARGIN_MS)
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

  const t = now.getTime();
  const trialEnd = ms(row.trialEndsAt)!;
  if (gateway.status === "CANCELLED")
    // cancelled after a cycle that looks paid: a new charge could bill the same month twice
    return cycleAfterTrialHint(trialEnd, gateway) ? "unavailable" : "ready";
  if (gateway.status !== "ACTIVE") return "unavailable";

  if (hasPaidCycleAfterTrial(row.trialEndsAt, gateway, now)) return "payment_confirmed";
  if (cycleAfterTrialHint(trialEnd, gateway)) return "awaiting_result";
  const nextCharge = ms(gateway.nextChargeAt);
  if (hasConfirmedFailure(row) && nextCharge !== null && nextCharge > t + CHARGE_SAFETY_MARGIN_MS)
    return "needs_cancel";
  if (t < trialEnd + PAYMENT_PROCESSING_WINDOW_MS) return "processing";
  return "awaiting_result";
}

/** Fields of public.billing_subscriptions the payment recovery needs (the current trial row). */
export interface RecoveryRow extends RegularizationRow {
  id: string;
  teacherId: string;
  method: "PIX" | "CARD";
  currentPeriodEnd: string | null;
  cancelRequestedAt: string | null;
}

/**
 * The payment proven at AbacatePay, as the EXISTING reconciliation decides it: the same
 * ReconcileCandidate → decideReconciliation → synthetic `subscription.renewed` event (deterministic
 * id `reconcile:renewed:<subs>:<periodEnd>`) the cron would apply through billing_apply_event. It is
 * returned only when the reconciliation recovers the payment AND the cycle is proven paid after the
 * trial (hasPaidCycleAfterTrial); anything else is null (nothing applied).
 */
export function regularizationPaymentCorrection(
  row: RecoveryRow,
  gateway: GatewaySubscription,
  devMode: boolean,
  now: Date,
): ReconcileEventParams | null {
  if (row.status !== "trialing" || !isEndedUnpaidTrial(row, now)) return null;
  if (!hasPaidCycleAfterTrial(row.trialEndsAt, gateway, now)) return null;
  const candidate: ReconcileCandidate = {
    id: row.id,
    teacher_id: row.teacherId,
    dev_mode: devMode,
    status: "trialing",
    method: row.method,
    with_trial: true,
    provider_checkout_id: row.providerCheckoutId,
    provider_subscription_id: row.providerSubscriptionId,
    current_period_end: row.currentPeriodEnd,
    trial_ends_at: row.trialEndsAt,
    cancel_requested_at: row.cancelRequestedAt,
    cancelled_at: null,
    last_event_at: null,
    created_at: row.trialEndsAt!,
    duplicate_id: null,
    duplicate_cancel_status: null,
    duplicate_refund_status: null,
  };
  const decision = decideReconciliation(
    candidate,
    { kind: "subscription", subscription: gateway },
    now,
  );
  const correction = decision.correction;
  if (
    decision.result !== "payment_recovered" ||
    !correction ||
    correction.event_type !== "subscription.renewed" ||
    correction.subscription_id !== row.providerSubscriptionId
  )
    return null;
  return correction;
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
