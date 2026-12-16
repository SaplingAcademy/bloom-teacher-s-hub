/**
 * AbacatePay ↔ Bloom reconciliation: pure decisions (no network, no database, no environment).
 *
 * The gateway is read with Bloom's own API key (GET /v2/subscriptions/get, /subscriptions/list,
 * /subscriptions/checkouts/get), so its answer is trusted like the subscription read the webhook
 * already does. Corrections are expressed as synthetic, deterministic events that go through the
 * SAME database path as webhooks (public.billing_apply_event), so every existing rule still applies:
 * a cancelled subscription is never reactivated, stale events are ignored, a second subscription of
 * the same teacher becomes 'duplicate' (no access, legitimate row untouched), zero payments never
 * grant Pro. The deterministic event id makes two runs (or a run and a late webhook) idempotent.
 *
 * Access is granted only on unambiguous evidence:
 * - renewal: NEVER from gateway dates (no payment data in the API): only an alert (payment_unconfirmed);
 * - first payment of a pending checkout: subscription ACTIVE + subscription checkout PAID with a
 *   positive paidAmount + cycle in the future (no trial);
 * - trial of a pending checkout registered with trial: subscription ACTIVE + checkout PAID (card
 *   validated) + trialEndsAt in the future (database still enforces one trial per account).
 * Without those fields (the docs do not guarantee the cycle fields) nothing is granted: the case
 * becomes an alert for the administrator. Access-reducing facts (gateway CANCELLED) are applied.
 * Refunds are never decided here; cancellations only for rows already marked 'duplicate' (the
 * approved rule), never for the legitimate subscription.
 */

import { normalizeCancelPolicy, type CancelPolicy } from "./cancel-policy";

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;
const iso = (value: unknown): string | null => {
  const text = str(value);
  return text && !Number.isNaN(Date.parse(text)) ? new Date(text).toISOString() : null;
};
const cents = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;

export type GatewayStatus = "PENDING" | "ACTIVE" | "CANCELLED" | "UNKNOWN";

export interface GatewaySubscription {
  id: string;
  status: GatewayStatus;
  devMode: boolean | null;
  checkoutId: string | null;
  method: "PIX" | "CARD" | null;
  amountCents: number | null;
  trialEndsAt: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  nextChargeAt: string | null;
  canceledAt: string | null;
  cancelPolicy: string | null;
  cancelledDueTo: string | null;
  updatedAt: string | null;
}

export interface GatewayCheckout {
  id: string;
  status: string;
  paidAmountCents: number | null;
  devMode: boolean | null;
}

/** Tolerant read of one subscription object (documented: id, status, devMode, checkoutId, …). */
export function parseGatewaySubscription(value: unknown): GatewaySubscription | null {
  if (!isObj(value)) return null;
  const id = str(value.id);
  if (!id || !id.startsWith("subs_")) return null;
  const rawStatus = str(value.status)?.toUpperCase();
  const status: GatewayStatus =
    rawStatus === "ACTIVE" || rawStatus === "CANCELLED" || rawStatus === "PENDING"
      ? rawStatus
      : rawStatus === "CANCELED"
        ? "CANCELLED"
        : "UNKNOWN";
  const method = str(value.method)?.toUpperCase();
  const checkoutId = str(value.checkoutId);
  return {
    id,
    status,
    devMode: typeof value.devMode === "boolean" ? value.devMode : null,
    checkoutId: checkoutId?.startsWith("bill_") ? checkoutId : null,
    method: method === "PIX" || method === "CARD" ? method : null,
    amountCents: cents(value.amount),
    trialEndsAt: iso(value.trialEndsAt),
    periodStart: iso(value.currentPeriodStart),
    periodEnd: iso(value.currentPeriodEnd),
    nextChargeAt: iso(value.nextChargeAt),
    canceledAt: iso(value.canceledAt) ?? iso(value.cancelledAt),
    cancelPolicy: str(value.cancelPolicy),
    cancelledDueTo: str(value.cancelledDueTo),
    updatedAt: iso(value.updatedAt),
  };
}

/** `{ data: {...} }` of GET /subscriptions/get. */
export function parseGatewaySubscriptionResponse(response: unknown): GatewaySubscription | null {
  return isObj(response) ? parseGatewaySubscription(response.data) : null;
}

/** `{ data: [...] }` of GET /subscriptions/list; null when the envelope is not understood. */
export function parseGatewaySubscriptionList(response: unknown): GatewaySubscription[] | null {
  if (!isObj(response) || !Array.isArray(response.data)) return null;
  return response.data
    .map(parseGatewaySubscription)
    .filter((s): s is GatewaySubscription => s !== null);
}

/** `{ data: {...} }` of GET /subscriptions/checkouts/get. */
export function parseGatewayCheckout(response: unknown): GatewayCheckout | null {
  const data = isObj(response) && isObj(response.data) ? response.data : null;
  const id = data ? str(data.id) : null;
  if (!data || !id) return null;
  return {
    id,
    status: str(data.status)?.toUpperCase() ?? "UNKNOWN",
    paidAmountCents: cents(data.paidAmount),
    devMode: typeof data.devMode === "boolean" ? data.devMode : null,
  };
}

/** Row of public.billing_reconcile_candidates. */
export interface ReconcileCandidate {
  id: string;
  teacher_id: string;
  dev_mode: boolean;
  status: "pending" | "trialing" | "active" | "grace" | "cancelled" | "duplicate";
  method: string | null;
  with_trial: boolean;
  provider_checkout_id: string | null;
  provider_subscription_id: string | null;
  current_period_end: string | null;
  trial_ends_at: string | null;
  cancel_requested_at: string | null;
  cancelled_at: string | null;
  last_event_at: string | null;
  created_at: string;
  duplicate_id: string | null;
  duplicate_cancel_status: string | null;
  duplicate_refund_status: string | null;
}

export type GatewayLookup =
  | { kind: "subscription"; subscription: GatewaySubscription }
  | { kind: "not_found" }
  | { kind: "checkout"; subscriptions: GatewaySubscription[]; checkout: GatewayCheckout | null };

export type ReconcileEventType =
  | "subscription.completed"
  | "subscription.renewed"
  | "subscription.trial_started"
  | "subscription.cancelled";

/** Parameters of public.billing_apply_event, same shape as the webhook's. */
export interface ReconcileEventParams {
  event_id: string;
  event_type: ReconcileEventType;
  dev_mode: boolean;
  occurred_at: string;
  checkout_id: string;
  subscription_id: string;
  customer_id: null;
  method: "PIX" | "CARD" | null;
  amount_cents: number | null;
  payment_amount_cents: number | null;
  cancel_policy: CancelPolicy | null;
  cancelled_due_to: string | null;
  canceled_at: string | null;
  plan_change_status: null;
  period_start: string | null;
  period_end: string | null;
  next_charge_at: string | null;
  trial_ends_at: string | null;
  source: "reconciliation";
  payload: Record<string, unknown>;
}

export type AlertSeverity = "warning" | "critical";

export interface DivergenceAlert {
  key: string;
  reason: string;
  severity: AlertSeverity;
  details: Record<string, unknown>;
}

export interface ReconcileDecision {
  /** Short label stored in billing_reconcile_checks.last_result. */
  result: string;
  /** Missed webhook fact to apply (apply mode) or report (report mode). */
  correction: ReconcileEventParams | null;
  /** Cancel the row already marked 'duplicate' at AbacatePay (approved rule). */
  cancelDuplicate: boolean;
  divergences: DivergenceAlert[];
}

/** Outcomes of billing_apply_event that mean the correction is in place. */
export const CORRECTION_OK_OUTCOMES: ReadonlySet<string> = new Set([
  "activated",
  "renewed",
  "trial_started",
  "cancelled",
  "already_cancelled",
  "duplicate_cancelled",
  "duplicate_subscription",
  "duplicate", // same synthetic id applied earlier (another run): idempotent
]);

const DAY_MS = 86_400_000;
const LIVE = new Set(["trialing", "active", "grace"]);

const time = (value: string | null) => (value ? Date.parse(value) : null);

function divergence(
  candidate: ReconcileCandidate,
  reason: string,
  severity: AlertSeverity,
  details: Record<string, unknown> = {},
): DivergenceAlert {
  return { key: `divergence:${candidate.id}:${reason}`, reason, severity, details };
}

/** Gateway snapshot without personal data (no customer details are kept). */
function snapshot(sub: GatewaySubscription) {
  return {
    id: sub.id,
    status: sub.status,
    devMode: sub.devMode,
    checkoutId: sub.checkoutId,
    method: sub.method,
    amount: sub.amountCents,
    trialEndsAt: sub.trialEndsAt,
    currentPeriodStart: sub.periodStart,
    currentPeriodEnd: sub.periodEnd,
    nextChargeAt: sub.nextChargeAt,
    canceledAt: sub.canceledAt,
    cancelPolicy: sub.cancelPolicy,
    cancelledDueTo: sub.cancelledDueTo,
    updatedAt: sub.updatedAt,
  };
}

/** Deterministic id: the same gateway fact always maps to the same event (idempotent). */
export function reconcileEventId(type: ReconcileEventType, subscriptionId: string, anchor: string) {
  return `reconcile:${type.replace("subscription.", "")}:${subscriptionId}:${anchor}`;
}

function event(
  candidate: ReconcileCandidate,
  sub: GatewaySubscription,
  type: ReconcileEventType,
  anchor: string,
  now: Date,
  extra: Partial<ReconcileEventParams> = {},
): ReconcileEventParams {
  return {
    event_id: reconcileEventId(type, sub.id, anchor),
    event_type: type,
    dev_mode: candidate.dev_mode,
    occurred_at: sub.updatedAt ?? now.toISOString(),
    checkout_id: candidate.provider_checkout_id!,
    subscription_id: sub.id,
    customer_id: null,
    method: sub.method,
    amount_cents: sub.amountCents && sub.amountCents > 0 ? sub.amountCents : null,
    payment_amount_cents: null,
    cancel_policy: null,
    cancelled_due_to: null,
    canceled_at: null,
    plan_change_status: null,
    period_start: sub.periodStart,
    period_end: sub.periodEnd,
    next_charge_at: sub.nextChargeAt,
    trial_ends_at: null,
    source: "reconciliation",
    payload: { source: "reconciliation", gateway: snapshot(sub) },
    ...extra,
  };
}

function cancellation(candidate: ReconcileCandidate, sub: GatewaySubscription, now: Date) {
  const policy = normalizeCancelPolicy(sub.cancelPolicy);
  const canceledAt = sub.canceledAt ?? sub.updatedAt ?? now.toISOString();
  return event(candidate, sub, "subscription.cancelled", canceledAt, now, {
    canceled_at: canceledAt,
    cancel_policy: policy === "unknown" ? null : policy,
    cancelled_due_to: sub.cancelledDueTo,
  });
}

/** Cancellation with an undocumented policy: alert only, the row is never changed by a guess. */
function cancellationOrAlert(
  result: string,
  candidate: ReconcileCandidate,
  sub: GatewaySubscription,
  now: Date,
): ReconcileDecision {
  if (normalizeCancelPolicy(sub.cancelPolicy) === "unknown")
    return none("unknown_cancel_policy", [
      divergence(candidate, "unknown_cancel_policy", "critical", { gateway: snapshot(sub) }),
    ]);
  return { ...none(result), correction: cancellation(candidate, sub, now) };
}

/** Same subscription, same checkout, same environment; otherwise nothing is touched. */
function identityMismatch(
  candidate: ReconcileCandidate,
  sub: GatewaySubscription,
): DivergenceAlert | null {
  if (sub.devMode !== null && sub.devMode !== candidate.dev_mode)
    return divergence(candidate, "environment_mismatch", "critical", {
      gateway_dev_mode: sub.devMode,
    });
  if (candidate.provider_subscription_id && sub.id !== candidate.provider_subscription_id)
    return divergence(candidate, "subscription_mismatch", "critical", { gateway_id: sub.id });
  if (
    sub.checkoutId &&
    candidate.provider_checkout_id &&
    sub.checkoutId !== candidate.provider_checkout_id
  )
    return divergence(candidate, "checkout_mismatch", "critical", {
      gateway_checkout: sub.checkoutId,
    });
  return null;
}

const none = (result: string, divergences: DivergenceAlert[] = []): ReconcileDecision => ({
  result,
  correction: null,
  cancelDuplicate: false,
  divergences,
});

export function decideReconciliation(
  candidate: ReconcileCandidate,
  lookup: GatewayLookup,
  now: Date = new Date(),
): ReconcileDecision {
  const nowMs = now.getTime();
  // the database resolves the teacher from the registered checkout: without it nothing is applied
  if (!candidate.provider_checkout_id) return none("no_checkout");

  if (lookup.kind === "not_found") {
    return none("not_found_at_gateway", [
      divergence(
        candidate,
        "not_found_at_gateway",
        candidate.status === "cancelled" ? "warning" : "critical",
      ),
    ]);
  }

  if (lookup.kind === "checkout") return decidePending(candidate, lookup, now);

  const sub = lookup.subscription;
  const mismatch = identityMismatch(candidate, sub);
  if (mismatch) return none(mismatch.reason, [mismatch]);

  if (candidate.status === "duplicate") {
    if (sub.status === "CANCELLED") {
      return candidate.duplicate_cancel_status === "cancelled"
        ? none("duplicate_cancelled")
        : cancellationOrAlert("duplicate_cancel_confirmed", candidate, sub, now);
    }
    if (
      candidate.duplicate_cancel_status === "pending" ||
      candidate.duplicate_cancel_status === "failed"
    )
      return { ...none("duplicate_cancel_retry"), cancelDuplicate: true };
    // cancellation requested earlier but still active at the gateway: may be charged again
    return none("duplicate_still_active", [
      divergence(candidate, "duplicate_still_active", "critical", {
        cancel_status: candidate.duplicate_cancel_status,
      }),
    ]);
  }

  if (candidate.status === "cancelled") {
    if (sub.status === "ACTIVE")
      // never reactivated here: a live subscription at AbacatePay may charge a teacher without access
      return none("active_at_gateway", [
        divergence(candidate, "active_at_gateway_cancelled_in_bloom", "critical", {
          gateway: snapshot(sub),
        }),
      ]);
    return none("consistent");
  }

  if (!LIVE.has(candidate.status)) return none("skipped");

  if (sub.status === "CANCELLED") {
    return cancellationOrAlert("cancellation_recovered", candidate, sub, now);
  }
  if (sub.status !== "ACTIVE") {
    return none("gateway_not_active", [
      divergence(candidate, `gateway_${sub.status.toLowerCase()}`, "warning", {
        gateway: snapshot(sub),
      }),
    ]);
  }

  const gatewayEnd = time(sub.periodEnd);
  const bloomEnd = time(candidate.current_period_end);
  const trialEnd = time(candidate.trial_ends_at);

  if (candidate.status === "trialing") {
    // A cycle date after the trial is NOT a proof of payment: GET /subscriptions/get has no payment
    // data (currentPeriod* are dates outside its schema, and ACTIVE covers retries). Only a signed
    // webhook (also re-sent from the AbacatePay dashboard) grants access: alert, never a correction.
    if (
      trialEnd !== null &&
      trialEnd <= nowMs &&
      gatewayEnd !== null &&
      gatewayEnd > nowMs &&
      gatewayEnd > trialEnd
    ) {
      return none("payment_unconfirmed", [
        divergence(candidate, "gateway_period_without_payment_proof", "warning", {
          gateway: snapshot(sub),
        }),
      ]);
    }
    if (trialEnd !== null && trialEnd < nowMs - DAY_MS)
      return none("trial_ended_without_charge", [
        divergence(candidate, "trial_ended_without_charge", "warning", { gateway: snapshot(sub) }),
      ]);
    return none("consistent");
  }

  // active / grace: a later gateway period is not a proof of the renewal payment (dates only)
  if (
    gatewayEnd !== null &&
    gatewayEnd > nowMs &&
    (bloomEnd === null || gatewayEnd > bloomEnd + 60_000)
  ) {
    return none("payment_unconfirmed", [
      divergence(candidate, "gateway_period_without_payment_proof", "warning", {
        gateway: snapshot(sub),
      }),
    ]);
  }
  if (bloomEnd !== null && bloomEnd < nowMs - DAY_MS && candidate.status === "active")
    return none("overdue", [
      divergence(
        candidate,
        gatewayEnd === null ? "overdue_no_gateway_period" : "overdue_payment",
        "warning",
        {
          gateway: snapshot(sub),
        },
      ),
    ]);
  return none("consistent");
}

function decidePending(
  candidate: ReconcileCandidate,
  lookup: Extract<GatewayLookup, { kind: "checkout" }>,
  now: Date,
): ReconcileDecision {
  const subs = lookup.subscriptions;
  if (subs.length === 0) return none("still_pending");
  if (subs.length > 1)
    return none("multiple_subscriptions", [
      divergence(candidate, "multiple_subscriptions_for_checkout", "critical", {
        subscriptions: subs.map((s) => s.id),
      }),
    ]);
  const sub = subs[0];
  const mismatch = identityMismatch(candidate, sub);
  if (mismatch) return none(mismatch.reason, [mismatch]);
  if (sub.status !== "ACTIVE") return none(`pending_gateway_${sub.status.toLowerCase()}`);

  const checkout = lookup.checkout;
  const checkoutPaid =
    checkout !== null &&
    checkout.status === "PAID" &&
    (checkout.devMode === null || checkout.devMode === candidate.dev_mode);
  const nowMs = now.getTime();
  const trialEnd = time(sub.trialEndsAt);
  const periodEnd = time(sub.periodEnd);

  if (checkoutPaid && candidate.with_trial && trialEnd !== null && trialEnd > nowMs) {
    return {
      ...none("trial_recovered"),
      correction: event(candidate, sub, "subscription.trial_started", sub.trialEndsAt!, now, {
        trial_ends_at: sub.trialEndsAt,
      }),
    };
  }
  if (
    checkoutPaid &&
    (checkout.paidAmountCents ?? 0) > 0 &&
    periodEnd !== null &&
    periodEnd > nowMs &&
    (trialEnd === null || trialEnd <= nowMs)
  ) {
    return {
      ...none("payment_recovered"),
      correction: event(candidate, sub, "subscription.completed", sub.periodEnd!, now, {
        payment_amount_cents: checkout.paidAmountCents,
      }),
    };
  }
  return none("unconfirmed_subscription", [
    divergence(candidate, "unconfirmed_subscription", "warning", {
      gateway: snapshot(sub),
      checkout_status: checkout?.status ?? null,
    }),
  ]);
}

export interface ReconcileSummary {
  status: "ok" | "partial" | "failed" | "busy" | "disabled";
  mode: "report" | "apply";
  devMode: boolean | null;
  checked: number;
  corrected: number;
  proposed: number;
  alerts: number;
  errors: number;
  runId: string | null;
}

/** Final status of a run: every read failed → failed; some → partial. */
export function runStatus(checked: number, errors: number): "ok" | "partial" | "failed" {
  if (errors === 0) return "ok";
  return errors >= checked ? "failed" : "partial";
}
