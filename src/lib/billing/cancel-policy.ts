/**
 * AbacatePay `subscription.cancelPolicy`, as documented for API v2 (webhooks/events/subscriptions):
 * NOW = access ends now, NEXT_CYCLE = access until the end of the paid cycle. Pure, shared by the
 * webhook and the reconciliation so both read the provider the same way.
 */
export const CANCEL_POLICIES = ["NOW", "NEXT_CYCLE"] as const;
export type CancelPolicy = (typeof CANCEL_POLICIES)[number];

/**
 * null = absent; "unknown" = a value AbacatePay does not document. An unknown policy is never
 * guessed: whoever reads it must leave the subscription untouched.
 */
export function normalizeCancelPolicy(value: unknown): CancelPolicy | null | "unknown" {
  const text = typeof value === "string" && value.trim() ? value.trim().toUpperCase() : null;
  if (text === null) return null;
  return (CANCEL_POLICIES as readonly string[]).includes(text) ? (text as CancelPolicy) : "unknown";
}
