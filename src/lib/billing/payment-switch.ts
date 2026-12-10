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
  /** Trial length in days (4). */
  trialDays: number | null;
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
    trialDays: null,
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
    trialDays: options.trialDays,
  };
}

/**
 * Preference asked early in the trial (public.teacher_payment_preferences). ONLY a preference: it
 * never creates a checkout, cancels the card or charges anything; the card stays the method in
 * force until a switch is confirmed by the webhook.
 */
export type PaymentPreference = "CARD" | "PIX";

export function parsePaymentPreference(value: unknown): PaymentPreference | null {
  return value === "CARD" || value === "PIX" ? value : null;
}

/** Ask "card or Pix?" once, on trial days 1..(last − 1), while no answer is saved. */
export function shouldAskPreference(
  view: Pick<PixSwitchView, "status" | "trialDay" | "trialDays">,
  preference: PaymentPreference | null,
): boolean {
  return (
    view.status !== "none" &&
    preference === null &&
    view.trialDay !== null &&
    view.trialDays !== null &&
    view.trialDay < view.trialDays
  );
}

export type TrialEndReminderKind =
  /** Preference card: the subscription continues on the saved card. */
  | "card"
  /** Preference Pix and the switch can still be done safely: offer it. */
  | "pix_switch"
  /** Preference Pix, but too close to the charge (or switch unavailable): card, no action offered. */
  | "pix_too_late"
  /** No answer: the charge follows on the saved card unless a switch is actually completed. */
  | "none_chosen";

/**
 * Reminder on the LAST trial day only (day 4 of 4). With the 24-hour safety window and a 4-day
 * trial the switch is normally already closed on that day, so a Pix preference usually gets
 * "pix_too_late" (an explanation, never an impossible action); "pix_switch" only when the server
 * still reports the switch as available.
 */
export function trialEndReminder(input: {
  trialDay: number | null;
  trialDays: number | null;
  preference: PaymentPreference | null;
  switchStatus: PixSwitchStatus | null;
}): TrialEndReminderKind | null {
  const { trialDay, trialDays, preference, switchStatus } = input;
  if (trialDay === null || trialDays === null || trialDay !== trialDays) return null;
  if (preference === "CARD") return "card";
  if (preference === "PIX") return switchStatus === "available" ? "pix_switch" : "pix_too_late";
  return "none_chosen";
}

/**
 * "At most once per session": the reminder is shown once per sign-in (keyed by the auth session's
 * last sign-in instant, so a new login shows it again) and per trial; dismissing never writes to
 * the database. Values live in sessionStorage, user-scoped.
 */
export const TRIAL_REMINDER_SEEN_KEY = "bloom.billing.trialEndReminderSeen";
export function trialReminderMarker(signInAt: string | null | undefined, trialEndsAt: string) {
  return `${signInAt ?? "session"}|${trialEndsAt}`;
}
