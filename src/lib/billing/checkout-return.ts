/**
 * Pure rules of the checkout return page. The page only READS the teacher's own access
 * (my_billing_access) and own subscription row, both RLS-scoped: it never confirms a payment by itself.
 */
export const RETURN_POLL_INTERVAL_MS = 3_000;
/** About two minutes of polling; after that the page explains that confirmation continues in the background. */
export const RETURN_POLL_MAX_ATTEMPTS = 40;

export interface MyBillingAccess {
  source: string | null;
  has_access: boolean | null;
}

/** The teacher's latest own billing_subscriptions row (RLS select-own), read-only. */
export interface LatestOwnSubscription {
  status: string | null;
  dev_mode: boolean | null;
}

export type CheckoutReturnState =
  "processing" | "confirmed" | "trial_confirmed" | "sandbox_confirmed" | "timeout";

/**
 * Production payments are confirmed only by commercial access (source paid). Sandbox (Modo Teste)
 * payments never grant commercial access, so their result is read from the teacher's own
 * subscription row and shown as a test confirmation: no plan or permission changes.
 */
export function resolveCheckoutReturnState(
  access: MyBillingAccess | null,
  attempts: number,
  latest: LatestOwnSubscription | null = null,
): CheckoutReturnState {
  // free trial started (card saved, nothing charged): Bloom Pro is unlocked during the trial.
  // Checked first because the trial also grants paid access (my_billing_access).
  if (latest?.dev_mode === false && latest.status === "trialing") return "trial_confirmed";
  if (access?.has_access === true && access.source === "paid") return "confirmed";
  if (latest?.dev_mode === true && (latest.status === "active" || latest.status === "trialing"))
    return "sandbox_confirmed";
  return attempts >= RETURN_POLL_MAX_ATTEMPTS ? "timeout" : "processing";
}

const CHECKOUT_ERROR_KEYS: Record<string, string> = {
  CHECKOUT_AUTH_REQUIRED: "billingCheckout.errors.auth",
  CHECKOUT_AUTH_UNAVAILABLE: "billingCheckout.errors.authUnavailable",
  CHECKOUT_UNAVAILABLE: "billingCheckout.errors.unavailable",
  CHECKOUT_ALREADY_PRO: "billingCheckout.errors.alreadyPro",
  CHECKOUT_ALREADY_SUBSCRIBED: "billingCheckout.errors.alreadySubscribed",
  CHECKOUT_IN_PROGRESS: "billingCheckout.errors.inProgress",
  CHECKOUT_PRICE_MISMATCH: "billingCheckout.errors.unavailable",
  CHECKOUT_NOT_PENDING: "billingCheckout.errors.retryLater",
  CHECKOUT_LEGAL_ACCEPTANCE_REQUIRED: "billingCheckout.errors.legalRequired",
  CANCEL_NOT_ALLOWED: "billingCheckout.errors.cancelNotAllowed",
  CANCEL_PROVIDER_ERROR: "billingCheckout.errors.cancelFailed",
  CHECKOUT_TIMEOUT: "billingCheckout.errors.timeout",
  CHECKOUT_REGULARIZATION_REQUIRED: "billingCheckout.errors.regularizationRequired",
  CHECKOUT_PAYMENT_PROCESSING: "billingCheckout.errors.paymentProcessing",
  CHECKOUT_PAYMENT_CONFIRMED: "billingCheckout.errors.paymentConfirmed",
  CHECKOUT_CANCEL_CONFIRMATION_REQUIRED: "billingCheckout.errors.cancelConfirmationRequired",
  CHECKOUT_PREVIOUS_NOT_CANCELLED: "billingCheckout.errors.previousNotCancelled",
  CHECKOUT_PREVIOUS_PENDING: "billingCheckout.errors.previousPending",
  CHECKOUT_PAYMENT_UNCONFIRMED: "billingCheckout.errors.paymentUnconfirmed",
  CHECKOUT_ACCESS_RESTORED: "billingCheckout.errors.accessRestored",
};

/**
 * Browser-side limit for preparing the checkout (above the server's 15 s AbacatePay timeout). A
 * late answer is ignored; trying again is safe because the server reuses the pending checkout.
 */
export const CHECKOUT_CLIENT_TIMEOUT_MS = 25_000;

/**
 * CHECKOUT_IN_PROGRESS = another attempt of the same teacher holds the database reservation (up to
 * 45 s, e.g. an attempt interrupted by a server restart). The page tries again by itself after the
 * click: safe, because the database only ever reuses the registered checkout or creates ONE.
 */
export const CHECKOUT_BUSY_RETRY_MS = 5_000;
export const CHECKOUT_BUSY_MAX_WAIT_MS = 60_000;

/**
 * Errors the page retries by itself after the click, every CHECKOUT_BUSY_RETRY_MS up to
 * CHECKOUT_BUSY_MAX_WAIT_MS. Both are safe to repeat: CHECKOUT_IN_PROGRESS only ever reuses the
 * registered checkout or creates one, and CHECKOUT_AUTH_UNAVAILABLE (temporary Supabase Auth
 * failure or 429) happens before anything is claimed or created. Value = the status message key.
 */
const AUTO_RETRY_WAITING_KEYS: Record<string, string> = {
  CHECKOUT_IN_PROGRESS: "billingCheckout.errors.inProgressWaiting",
  CHECKOUT_AUTH_UNAVAILABLE: "billingCheckout.errors.authUnavailableWaiting",
};

/** Status message key while an automatic retry is pending, or null when it must not be retried. */
export function autoRetryWaitingKey(error: unknown, elapsedMs: number): string | null {
  if (!(error instanceof Error)) return null;
  const key = AUTO_RETRY_WAITING_KEYS[error.message];
  return key && elapsedMs + CHECKOUT_BUSY_RETRY_MS <= CHECKOUT_BUSY_MAX_WAIT_MS ? key : null;
}

/** Whether a failed attempt should be retried automatically (busy or Auth temporarily down). */
export function shouldRetryBusyCheckout(error: unknown, elapsedMs: number): boolean {
  return autoRetryWaitingKey(error, elapsedMs) !== null;
}

export function withCheckoutTimeout<T>(
  promise: Promise<T>,
  ms: number = CHECKOUT_CLIENT_TIMEOUT_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("CHECKOUT_TIMEOUT")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Server errors arrive as stable codes; anything else becomes a generic message. */
export function checkoutErrorKey(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  return CHECKOUT_ERROR_KEYS[message] ?? "billingCheckout.errors.generic";
}

export function formatPriceCents(cents: number, locale: string): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency: "BRL" }).format(cents / 100);
}
