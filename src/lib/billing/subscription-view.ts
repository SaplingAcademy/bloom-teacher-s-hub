import type { getBillingOverview } from "./checkout.functions";

type BillingOverview = Awaited<ReturnType<typeof getBillingOverview>>;

/**
 * Presentation-only reading of the billing overview for the /assinatura page. It never decides
 * access: the server (getBillingOverview) and the database do. It only picks which real state the
 * page shows: no subscription, free trial, paid, payment pending (grace), expired or cancelled.
 */
export type SubscriptionViewKind =
  "none" | "trial" | "active" | "pending" | "expired" | "cancelled";

type Summary = NonNullable<BillingOverview["subscription"]>;

export function subscriptionViewKind(subscription: Summary | null): SubscriptionViewKind {
  if (!subscription) return "none";
  if (subscription.inTrial) return "trial";
  if (subscription.status === "grace") return "pending";
  if (subscription.cancelRequested || subscription.status === "cancelled") return "cancelled";
  if (subscription.status === "active" && subscription.hasAccess) return "active";
  return "expired";
}

/** Status label key (existing billingCheckout.subscription.status.* dictionary). */
export function subscriptionStatusKey(subscription: Summary): string {
  // a trial that ended without a confirmed payment is never shown as "Teste grátis": "Pagamento
  // não aprovado" after a declined charge confirmed by a verified webhook, else "Pagamento pendente"
  if (subscription.paymentState === "failed")
    return "billingCheckout.subscription.status.paymentDeclined";
  if (
    subscription.paymentState === "pending" ||
    (!subscription.inTrial && subscription.status === "trialing")
  )
    return "billingCheckout.subscription.status.trialEnded";
  return `billingCheckout.subscription.status.${subscription.inTrial ? "trialing" : subscription.status}`;
}

/** The sentence about access dates, same keys and rules the page has always used. */
export function subscriptionLineKey(subscription: Summary): string {
  if (subscription.inTrial)
    return subscription.cancelRequested
      ? "billingCheckout.subscription.trialCancelled"
      : "billingCheckout.subscription.trialUntil";
  if (subscription.paymentState === "failed") return "billingCheckout.subscription.paymentDeclined";
  if (
    subscription.paymentState === "pending" ||
    (!subscription.hasAccess && subscription.status === "trialing")
  )
    return "billingCheckout.subscription.trialEnded";
  if (!subscription.hasAccess) return "billingCheckout.subscription.ended";
  return subscription.cancelRequested
    ? "billingCheckout.subscription.cancelRequested"
    : "billingCheckout.subscription.accessUntil";
}
