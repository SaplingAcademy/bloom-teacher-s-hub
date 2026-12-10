import { describe, expect, it } from "vitest";
import {
  PIX_AUTOMATICO_AVAILABLE,
  PLAN_OPTIONS,
  chosenPlan,
  planOption,
  planSignupSearch,
} from "@/lib/billing/plan-choice";
import { parseReturnTo } from "@/lib/post-auth-redirect";

describe("plan choice before sign-up", () => {
  it("keeps the commercial terms: card R$ 89 with 4 days, Pix R$ 78,80 without trial", () => {
    expect(planOption("CARD")).toEqual({ method: "CARD", priceCents: 8900, trialDays: 4, available: true });
    expect(planOption("PIX")).toMatchObject({ method: "PIX", priceCents: 7880, trialDays: 0 });
    expect(PLAN_OPTIONS).toHaveLength(2);
  });

  it("Pix Automático stays off until its real integration ships (PR #235)", () => {
    expect(PIX_AUTOMATICO_AVAILABLE).toBe(false);
    expect(planOption("PIX").available).toBe(false);
    expect(planSignupSearch("PIX")).toBeNull();
    expect(chosenPlan(parseReturnTo("/assinatura?metodo=pix"))).toBeNull();
  });

  it("the card choice opens sign-up with an allowlisted destination only", () => {
    const search = planSignupSearch("CARD")!;
    expect(search).toEqual({ mode: "signup", next: "/assinatura?metodo=cartao" });
    expect(parseReturnTo(search.next)).toEqual({ to: "/assinatura", metodo: "cartao" });
  });

  it("shows the card plan for /assinatura (new subscriptions are card only) and nothing without a destination", () => {
    expect(chosenPlan(parseReturnTo("/assinatura"))?.method).toBe("CARD");
    expect(chosenPlan(parseReturnTo("/assinatura?metodo=cartao"))?.method).toBe("CARD");
    expect(chosenPlan(null)).toBeNull();
    expect(chosenPlan(parseReturnTo("/finance"))).toBeNull();
  });
});
