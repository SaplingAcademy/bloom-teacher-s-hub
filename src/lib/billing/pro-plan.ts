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

/**
 * Bloom Pro products in AbacatePay PRODUCTION (already created in the dashboard; never recreated).
 * Product ids are not secrets. Sandbox (Modo Teste) products come from environment variables and
 * can never be one of these, so the two environments are never mixed.
 */
export const BLOOM_PRO_PRODUCTION_PRODUCT_IDS: Record<BloomProPaymentMethod, string> = {
  PIX: "prod_erFbrxwRQZGZSuAS1hFWFCuE",
  CARD: "prod_q3fKhHufFURQ1STWTgbGsq0G",
};

/** Monthly difference between card and Pix Automático, derived from the two prices above. */
export const PIX_MONTHLY_SAVINGS_CENTS =
  BLOOM_PRO_MONTHLY_PRICE_CENTS.CARD - BLOOM_PRO_MONTHLY_PRICE_CENTS.PIX;

/**
 * `?metodo=` on /assinatura: a display preference only (it highlights a payment option). It never
 * creates a checkout; the teacher still clicks to subscribe and the server decides availability.
 */
const METHOD_PARAMS = { pix: "PIX", cartao: "CARD" } as const;
export type PaymentMethodParam = keyof typeof METHOD_PARAMS;

export function paymentMethodFromParam(value: unknown): BloomProPaymentMethod | null {
  if (value === "pix") return METHOD_PARAMS.pix;
  if (value === "cartao") return METHOD_PARAMS.cartao;
  return null;
}

export function paymentMethodToParam(method: BloomProPaymentMethod): PaymentMethodParam {
  return method === "PIX" ? "pix" : "cartao";
}

/**
 * New subscriptions: card only, with a 4-day free trial on a dedicated AbacatePay product
 * (trialDays = 4; the price after the trial is the card price). Pix Automático is kept only for
 * teachers who already subscribe with it. Same value as public.billing_trial_days().
 */
export const BLOOM_PRO_TRIAL_DAYS = 4;
export const NEW_SUBSCRIPTION_METHOD: BloomProPaymentMethod = "CARD";
