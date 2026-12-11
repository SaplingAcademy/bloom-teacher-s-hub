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
 * Routes a teacher without a subscription may still open: only the subscription pages (subscribe,
 * checkout return and /assinatura/conta, the restricted account area with password, data export,
 * account deletion and sign-out). Meu Perfil and every module redirect to the subscription page;
 * the database blocks the writes anyway (docs/migrations/20261218120000, 20261221120000).
 */
export function isAllowedWithoutSubscription(pathname: string): boolean {
  return isSubscriptionRoute(pathname);
}

/** Restricted account management for blocked teachers (never the professional profile). */
export const BLOCKED_ACCOUNT_PATH = "/assinatura/conta";

/** Where a blocked teacher lands when opening a protected route directly. */
export function blockedRedirectTarget(pathname: string): "/assinatura" | "/assinatura/conta" {
  return pathname === "/profile" || pathname.startsWith("/profile/") ? BLOCKED_ACCOUNT_PATH : "/assinatura";
}

/**
 * Which shell the authenticated layout renders. Only a confirmed "ok"/"trial" gate (from the
 * database) gets the platform header and menu; a block, a read error or a pending read never do.
 * - "loading": gate still being read (nothing internal is rendered meanwhile).
 * - "isolated": subscription pages with the standalone layout (logo, content, sign-out).
 * - "redirect": protected route while blocked → blockedRedirectTarget.
 * - "error": protected route whose gate could not be read → retry / sign-out screen.
 * - "full": the normal platform layout.
 */
export type AppShellMode = "loading" | "isolated" | "redirect" | "error" | "full";

export function appShellMode(input: {
  pending: boolean;
  error: boolean;
  gate: AccessGate | undefined;
  onSubscriptionRoute: boolean;
}): AppShellMode {
  if (input.error) return input.onSubscriptionRoute ? "isolated" : "error";
  if (input.pending || !input.gate) return "loading";
  if (input.gate === "subscription_required") return input.onSubscriptionRoute ? "isolated" : "redirect";
  return "full";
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

/**
 * Teacher with the onboarding questionnaire still pending (never completed nor skipped). Accounts
 * that must subscribe start the free trial first and answer the questionnaire right after the
 * database confirms it ("subscription"); everyone else (trial, paid, manual Pro, legacy/exempt)
 * goes to the questionnaire as before ("onboarding"). A gate read error keeps the previous route
 * (the questionnaire holds no premium data and its writes stay allowed); "wait" while it loads.
 * _app and /onboarding use the same rule and the same cached gate, so they never bounce.
 */
export type PendingOnboardingStep = "wait" | "onboarding" | "subscription";

export function pendingOnboardingStep(input: {
  pending: boolean;
  error: boolean;
  gate: AccessGate | undefined;
}): PendingOnboardingStep {
  if (input.error) return "onboarding";
  if (input.pending || !input.gate) return "wait";
  return input.gate === "subscription_required" ? "subscription" : "onboarding";
}

/**
 * Where the checkout return page sends a teacher once the trial is confirmed by the webhook AND
 * the app gate already reads it ("trial"/"ok"): the pending questionnaire first, otherwise the
 * app. null = not yet (gate still blocked or unread, or the profile still loading): keep waiting.
 */
export function trialConfirmedDestination(input: {
  gate: AccessGate | undefined;
  onboarding: "loading" | "error" | "completed" | "skipped" | "pending";
}): "/onboarding" | "/" | null {
  if (input.gate !== "ok" && input.gate !== "trial") return null;
  if (input.onboarding === "loading") return null;
  return input.onboarding === "pending" ? "/onboarding" : "/";
}
