/**
 * Bloom Pro commercial terms (AbacatePay recurring billing). Pure constants, no side effects.
 * Prices live on two monthly AbacatePay products (the price belongs to the product), one per method.
 * The database applies the same grace rule (public.billing_effective_status).
 */
export const BLOOM_PRO_MONTHLY_PRICE_CENTS = {
  /** Pix Automático */
  PIX: 7880,
  /** Recurring credit card */
  CARD: 8900,
} as const;

export type BloomProPaymentMethod = keyof typeof BLOOM_PRO_MONTHLY_PRICE_CENTS;

/** Days of access kept after an unpaid due date before paid features are suspended. */
export const BILLING_GRACE_DAYS = 5;
