/**
 * Card → Pix Automático switch during the card free trial, and the "first charge" notice. Pure
 * rules (no I/O) shared by the server (getBillingOverview/startPixSwitch) and the /assinatura page.
 * They never grant access nor decide anything final: the database re-checks every request
 * (public.billing_claim_method_switch) and only the verified webhook confirms a switch.
 *
 * What AbacatePay supports (official v2 docs, checked 2026-12):
 * - There is no API to change a subscription's payment method (/subscriptions/change-plan only
 *   swaps products; the customer portal only replaces the card). Card → Pix means a NEW Pix
 *   Automático subscription and cancelling the card one.
 * - Pix Automático has no free trial: authorizing it in the bank app pays the first cycle, so the
 *   remaining trial days are not kept. Cancelling the card subscription during its trial charges
 *   nothing.
 * Safe order (enforced in the database): the card trial stays untouched until AbacatePay confirms
 * the first Pix payment; only then is the card cancelled. Doing nothing keeps the card charge
 * scheduled, so the teacher never has to open the app to avoid anything.
 */
import type { BloomProPaymentMethod } from "./pro-plan";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** Same value as public.billing_pix_switch_min_hours(). */
export const PIX_SWITCH_MIN_HOURS_BEFORE_CHARGE = 24;
/** The first-charge notice appears from this trial day on (day 1 = first 24 hours). */
export const TRIAL_CHARGE_NOTICE_FROM_DAY = 3;

export interface SwitchSubscriptionSource {
  status: "trialing" | "active" | "grace" | "cancelled";
  method: BloomProPaymentMethod;
  providerSubscriptionId: string | null;
  trialEndsAt?: string | null;
  nextChargeAt?: string | null;
  activatedAt?: string | null;
  cancelRequestedAt: string | null;
}

export type PixSwitchStatus =
  /** Not a running, unpaid card trial: nothing to show. */
  | "none"
  /** The switch can be requested (server flag on, more than 24 h before the first charge). */
  | "available"
  /** Too close to the first card charge: the switch is not offered. */
  | "too_late"
  /** Card trial, but the switch is not enabled on this server (Pix Automático not released). */
  | "unavailable";

export interface PixSwitchView {
  status: PixSwitchStatus;
  /** Real date/time of the first card charge (AbacatePay nextChargeAt, else the trial end). */
  firstChargeAt: string | null;
  /** Last moment a switch can be requested. */
  switchDeadline: string | null;
  /** Current trial day (1-based) when the trial length is known. */
  trialDay: number | null;
  /** Show the first-charge notice (trial day ≥ 3, card trial, no cancellation requested). */
  showChargeNotice: boolean;
}

const parse = (iso: string | null | undefined) => {
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? ms : null;
};

/** The card trial still running with nothing charged and no cancellation requested. */
export function isOpenCardTrial(sub: SwitchSubscriptionSource | null, now: Date): boolean {
  if (!sub) return false;
  const end = parse(sub.trialEndsAt);
  return (
    sub.status === "trialing" &&
    sub.method === "CARD" &&
    !sub.activatedAt &&
    !sub.cancelRequestedAt &&
    sub.providerSubscriptionId !== null &&
    end !== null &&
    now.getTime() < end
  );
}

export function firstChargeAt(sub: SwitchSubscriptionSource): string | null {
  const next = parse(sub.nextChargeAt);
  const end = parse(sub.trialEndsAt);
  const at = next ?? end;
  return at === null ? null : new Date(at).toISOString();
}

export function pixSwitchView(
  sub: SwitchSubscriptionSource | null,
  now: Date,
  options: { enabled: boolean; trialDays: number },
): PixSwitchView {
  const none: PixSwitchView = {
    status: "none",
    firstChargeAt: null,
    switchDeadline: null,
    trialDay: null,
    showChargeNotice: false,
  };
  if (!sub || !isOpenCardTrial(sub, now)) return none;
  const charge = firstChargeAt(sub)!;
  const end = parse(sub.trialEndsAt)!;
  // the earliest of both: the database uses the same rule
  const limitBase = Math.min(Date.parse(charge), end);
  const deadline = limitBase - PIX_SWITCH_MIN_HOURS_BEFORE_CHARGE * HOUR_MS;
  const t = now.getTime();
  let trialDay: number | null = null;
  if (Number.isInteger(options.trialDays) && options.trialDays > 0) {
    const start = end - options.trialDays * DAY_MS;
    if (t >= start) trialDay = Math.min(Math.floor((t - start) / DAY_MS) + 1, options.trialDays);
  }
  return {
    status: !options.enabled ? "unavailable" : t < deadline ? "available" : "too_late",
    firstChargeAt: charge,
    switchDeadline: new Date(deadline).toISOString(),
    trialDay,
    showChargeNotice: trialDay !== null && trialDay >= TRIAL_CHARGE_NOTICE_FROM_DAY,
  };
}

/** Per-subscription key for "Continuar no cartão" (device-level, user-scoped, presentation only). */
export const CHARGE_NOTICE_DISMISS_KEY = "bloom.billing.chargeNoticeDismissed";
