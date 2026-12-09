/**
 * App access gate for the card free trial model (public.my_access_gate, docs/migrations
 * 20261206120000). Pure rules only: the database decides, the app blocks the screens.
 * - "ok": existing accounts, manual Pro, paid Pro, super_admin, or accounts created while the
 *   paywall setting (billing_settings) is off.
 * - "trial": 4-day trial running (Bloom Pro unlocked by the database until trial_ends_at).
 * - "subscription_required": new account without a trial or an expired trial without payment.
 *   Data is never deleted; the teacher can only open the subscription page.
 */
export type AccessGate = "ok" | "trial" | "subscription_required";

export interface AccessGateState {
  gate: AccessGate;
  trialEndsAt: string | null;
}

export const ACCESS_GATE_QUERY_KEY = (teacherId: string | undefined) =>
  ["access-gate", teacherId] as const;

/** Routes still reachable without a subscription (subscribe, checkout return). */
export function isSubscriptionRoute(pathname: string): boolean {
  return pathname === "/assinatura" || pathname.startsWith("/assinatura/");
}

/**
 * Routes a teacher without a subscription may still open: the subscription pages and Meu Perfil
 * (password, data export, account deletion). Everything else shows the subscription gate; the
 * database blocks the writes anyway (docs/migrations/20261218120000).
 */
export function isAllowedWithoutSubscription(pathname: string): boolean {
  return (
    isSubscriptionRoute(pathname) || pathname === "/profile" || pathname.startsWith("/profile/")
  );
}

/** Migration not applied yet: nothing to enforce (same rule as the other manual migrations). */
export function isGateNotDeployed(error: { code?: string; message?: string } | null): boolean {
  return (
    error?.code === "PGRST202" ||
    error?.code === "42883" ||
    /could not find the function/i.test(error?.message ?? "")
  );
}

/** Any unexpected value fails closed (blocks), never open. */
export function parseAccessGate(data: unknown): AccessGateState {
  const row = (Array.isArray(data) ? data[0] : data) as
    | { gate?: unknown; trial_ends_at?: unknown }
    | null
    | undefined;
  const gate = row?.gate;
  const trialEndsAt = typeof row?.trial_ends_at === "string" ? row.trial_ends_at : null;
  if (gate === "ok" || gate === "trial") return { gate, trialEndsAt };
  return { gate: "subscription_required", trialEndsAt: null };
}

/** Whole days left in the trial, rounded up (0 once it ended). */
export function trialDaysLeft(trialEndsAt: string | null, now: Date): number {
  if (!trialEndsAt) return 0;
  const ms = Date.parse(trialEndsAt) - now.getTime();
  return Number.isFinite(ms) && ms > 0 ? Math.ceil(ms / 86_400_000) : 0;
}
