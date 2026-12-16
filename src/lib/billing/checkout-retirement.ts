/**
 * Retiring an older pending AbacatePay checkout before a new one is created. PURE: the server
 * (abacatepay-checkout.server.ts) reads AbacatePay and applies the decision.
 *
 * billing_claim_checkout only reuses the same-type pending checkout of the last 30 minutes. Any
 * other pending checkout of the teacher (older, or of another method/type) is still payable at
 * AbacatePay — subscription checkouts never expire there — so the claim answers `retire_required`
 * and nothing is created until that link is proven unable to take a payment:
 * - read at AbacatePay: PENDING and no subscription created from it → deleted (documented POST
 *   /v2/subscriptions/checkouts/delete: the link stops accepting payment), then read again;
 * - already EXPIRED/CANCELLED with no subscription → retired without a call;
 * - PAID, or any subscription created from it → a payment exists or is in progress: refused (the
 *   webhook or the reconciliation records it; never two payable checkouts, never a second charge);
 * - unreadable, other environment or unknown status → refused (fail closed).
 * The same rule the account deletion uses for pending checkouts (account-deletion.server.ts).
 */
import type { GatewayCheckout, GatewaySubscription } from "./reconcile";

export const CLOSED_CHECKOUT_STATUSES: readonly string[] = ["EXPIRED", "CANCELLED", "CANCELED"];

export type RetireBefore = "delete" | "closed" | "paid" | "unconfirmed";

const isCancelled = (sub: GatewaySubscription) => sub.status === "CANCELLED";

export function decideRetireBefore(
  checkout: GatewayCheckout | null,
  subscriptions: GatewaySubscription[],
  devMode: boolean,
): RetireBefore {
  if (!checkout) return "unconfirmed";
  if (checkout.devMode !== null && checkout.devMode !== devMode) return "unconfirmed";
  // a subscription exists (paid, in trial or being charged): never retired here
  if (subscriptions.length > 0) return subscriptions.every(isCancelled) ? "unconfirmed" : "paid";
  if (checkout.status === "PAID") return "paid";
  if (CLOSED_CHECKOUT_STATUSES.includes(checkout.status)) return "closed";
  if (checkout.status === "PENDING") return "delete";
  return "unconfirmed";
}

export type RetireAfter = "retired" | "paid" | "unconfirmed";

/** After the delete call: paid in the meantime wins; otherwise the deletion must be confirmed. */
export function decideRetireAfter(
  deleted: { ok: boolean },
  checkoutAfter: GatewayCheckout | null | "error",
  subscriptionsAfter: GatewaySubscription[] | "error",
): RetireAfter {
  if (subscriptionsAfter === "error") return "unconfirmed";
  if (subscriptionsAfter.length > 0) return "paid";
  if (checkoutAfter !== "error" && checkoutAfter?.status === "PAID") return "paid";
  if (deleted.ok) return "retired";
  if (
    checkoutAfter !== "error" &&
    checkoutAfter !== null &&
    CLOSED_CHECKOUT_STATUSES.includes(checkoutAfter.status)
  )
    return "retired";
  return "unconfirmed";
}
