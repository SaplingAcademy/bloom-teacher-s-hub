import { describe, expect, it } from "vitest";
import {
  isAllowedWithoutSubscription,
  isGateNotDeployed,
  isSubscriptionRoute,
  parseAccessGate,
  trialDaysLeft,
} from "@/lib/billing/access-gate";
import { resolveCheckoutReturnState } from "@/lib/billing/checkout-return";

describe("app access gate (card free trial)", () => {
  it("accepts only known gates and fails closed otherwise", () => {
    expect(parseAccessGate([{ gate: "ok", trial_ends_at: null }])).toEqual({
      gate: "ok",
      trialEndsAt: null,
    });
    expect(parseAccessGate({ gate: "trial", trial_ends_at: "2027-01-05T00:00:00Z" })).toEqual({
      gate: "trial",
      trialEndsAt: "2027-01-05T00:00:00Z",
    });
    expect(parseAccessGate([{ gate: "subscription_required" }]).gate).toBe("subscription_required");
    expect(parseAccessGate(null).gate).toBe("subscription_required");
    expect(parseAccessGate([{ gate: "pro" }]).gate).toBe("subscription_required");
  });

  it("treats only a missing function as not deployed", () => {
    expect(isGateNotDeployed({ code: "PGRST202" })).toBe(true);
    expect(isGateNotDeployed({ code: "42883" })).toBe(true);
    expect(isGateNotDeployed({ code: "42501", message: "permission denied" })).toBe(false);
    expect(isGateNotDeployed(null)).toBe(false);
  });

  it("keeps only the subscription pages reachable while blocked", () => {
    expect(isSubscriptionRoute("/assinatura")).toBe(true);
    expect(isSubscriptionRoute("/assinatura/retorno")).toBe(true);
    expect(isSubscriptionRoute("/assinaturas-falsas")).toBe(false);
    expect(isSubscriptionRoute("/")).toBe(false);
  });

  it("lets a blocked teacher open only the subscription pages and Meu Perfil", () => {
    expect(isAllowedWithoutSubscription("/assinatura")).toBe(true);
    expect(isAllowedWithoutSubscription("/assinatura/retorno")).toBe(true);
    expect(isAllowedWithoutSubscription("/profile")).toBe(true);
    for (const path of ["/", "/students", "/calendar", "/finance", "/profiles", "/profile-x"])
      expect(isAllowedWithoutSubscription(path)).toBe(false);
  });

  it("counts the trial days left", () => {
    const now = new Date("2027-01-01T12:00:00Z");
    expect(trialDaysLeft("2027-01-05T12:00:00Z", now)).toBe(4);
    expect(trialDaysLeft("2027-01-01T13:00:00Z", now)).toBe(1);
    expect(trialDaysLeft("2027-01-01T11:00:00Z", now)).toBe(0);
    expect(trialDaysLeft(null, now)).toBe(0);
  });

  it("shows a started trial on the return page without claiming a payment", () => {
    // the trial also grants paid access (my_billing_access): still shown as the trial start
    expect(
      resolveCheckoutReturnState({ source: "paid", has_access: true }, 0, {
        status: "trialing",
        dev_mode: false,
      }),
    ).toBe("trial_confirmed");
    expect(resolveCheckoutReturnState(null, 0, { status: "trialing", dev_mode: false })).toBe(
      "trial_confirmed",
    );
    expect(resolveCheckoutReturnState(null, 0, { status: "trialing", dev_mode: true })).toBe(
      "sandbox_confirmed",
    );
    expect(resolveCheckoutReturnState(null, 0, { status: "pending", dev_mode: false })).toBe(
      "processing",
    );
  });
});
