/**
 * Plan choice before sign-up (landing "Começar" → plans → sign-up → terms → onboarding →
 * /assinatura). Pure. The choice is only a NAVIGATION preference: it travels as the allowlisted
 * `next=/assinatura?metodo=…` of /auth (post-auth-redirect.ts), never grants anything, never starts
 * a checkout and is never written to the database. The server still decides availability, the
 * price and the trial when the teacher clicks on /assinatura, and accounts that must subscribe are
 * sent to /assinatura by the paywall even if the device lost the choice.
 */
import {
  BLOOM_PRO_MONTHLY_PRICE_CENTS,
  BLOOM_PRO_TRIAL_DAYS,
  paymentMethodToParam,
  type BloomProPaymentMethod,
} from "./pro-plan";
import { formatReturnTo, type ReturnTarget } from "../post-auth-redirect";

/**
 * Pix Automático (R$ 78,80, first payment right away, no trial) stays OFF for new subscriptions
 * until its real integration ships (PR #235). While false it is not offered anywhere (the landing
 * stays card-only, as tests/landing-pricing.test.tsx checks) and a `metodo=pix` choice resolves to
 * nothing.
 */
export const PIX_AUTOMATICO_AVAILABLE = false;

export interface PlanOption {
  method: BloomProPaymentMethod;
  priceCents: number;
  /** 0 = charged right away */
  trialDays: number;
  available: boolean;
}

export const PLAN_OPTIONS: readonly PlanOption[] = [
  {
    method: "CARD",
    priceCents: BLOOM_PRO_MONTHLY_PRICE_CENTS.CARD,
    trialDays: BLOOM_PRO_TRIAL_DAYS,
    available: true,
  },
  {
    method: "PIX",
    priceCents: BLOOM_PRO_MONTHLY_PRICE_CENTS.PIX,
    trialDays: 0,
    available: PIX_AUTOMATICO_AVAILABLE,
  },
];

export function planOption(method: BloomProPaymentMethod): PlanOption {
  return PLAN_OPTIONS.find((o) => o.method === method)!;
}

/** /auth search for "I chose this plan": opens sign-up and remembers the subscription page. */
export function planSignupSearch(method: BloomProPaymentMethod): { mode: "signup"; next: string } | null {
  if (!planOption(method).available) return null;
  return {
    mode: "signup",
    next: formatReturnTo({ to: "/assinatura", metodo: paymentMethodToParam(method) }),
  };
}

/** The plan to show as "chosen" for a pending destination; unavailable methods show nothing. */
export function chosenPlan(target: ReturnTarget | null): PlanOption | null {
  if (!target) return null;
  if (target.metodo === "pix") return PIX_AUTOMATICO_AVAILABLE ? planOption("PIX") : null;
  // "/assinatura" alone or "cartao": new subscriptions are card only
  return planOption("CARD");
}
