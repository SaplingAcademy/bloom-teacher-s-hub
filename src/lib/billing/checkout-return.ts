/**
 * Pure rules of the checkout return page. The page only READS the teacher's own access
 * (my_billing_access, RLS-scoped): it never confirms a payment by itself.
 */
export const RETURN_POLL_INTERVAL_MS = 3_000;
/** About two minutes of polling; after that the page explains that confirmation continues in the background. */
export const RETURN_POLL_MAX_ATTEMPTS = 40;

export interface MyBillingAccess {
  source: string | null;
  has_access: boolean | null;
}

export type CheckoutReturnState = "processing" | "confirmed" | "timeout";

export function resolveCheckoutReturnState(
  access: MyBillingAccess | null,
  attempts: number,
): CheckoutReturnState {
  if (access?.has_access === true && access.source === "paid") return "confirmed";
  return attempts >= RETURN_POLL_MAX_ATTEMPTS ? "timeout" : "processing";
}

const CHECKOUT_ERROR_KEYS: Record<string, string> = {
  CHECKOUT_AUTH_REQUIRED: "billingCheckout.errors.auth",
  CHECKOUT_UNAVAILABLE: "billingCheckout.errors.unavailable",
  CHECKOUT_ALREADY_PRO: "billingCheckout.errors.alreadyPro",
  CHECKOUT_ALREADY_SUBSCRIBED: "billingCheckout.errors.alreadySubscribed",
  CHECKOUT_PRICE_MISMATCH: "billingCheckout.errors.unavailable",
  CHECKOUT_NOT_PENDING: "billingCheckout.errors.retryLater",
};

/** Server errors arrive as stable codes; anything else becomes a generic message. */
export function checkoutErrorKey(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  return CHECKOUT_ERROR_KEYS[message] ?? "billingCheckout.errors.generic";
}

export function formatPriceCents(cents: number, locale: string): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency: "BRL" }).format(cents / 100);
}
