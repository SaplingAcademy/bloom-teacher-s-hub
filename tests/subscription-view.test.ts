import { describe, expect, it } from "bun:test";
import { subscriptionLineKey, subscriptionStatusKey, subscriptionViewKind } from "../src/lib/billing/subscription-view";

const base = { status: "active" as const, inTrial: false, method: "CARD" as const, hasAccess: true, accessUntil: "2027-01-10T00:00:00Z", cancelRequested: false, canCancel: true };

describe("subscription view (presentation only)", () => {
  it("maps every real state", () => {
    expect(subscriptionViewKind(null)).toBe("none");
    expect(subscriptionViewKind({ ...base, status: "trialing", inTrial: true })).toBe("trial");
    expect(subscriptionViewKind(base)).toBe("active");
    expect(subscriptionViewKind({ ...base, status: "grace" })).toBe("pending");
    expect(subscriptionViewKind({ ...base, status: "suspended", hasAccess: false })).toBe("expired");
    expect(subscriptionViewKind({ ...base, status: "cancelled", cancelRequested: true, hasAccess: false })).toBe("cancelled");
    // a trial cancelled during the trial still shows the trial (access until its end)
    expect(subscriptionViewKind({ ...base, status: "cancelled", inTrial: true, cancelRequested: true })).toBe("trial");
  });

  it("keeps the existing status and date keys", () => {
    expect(subscriptionStatusKey({ ...base, status: "cancelled", inTrial: true })).toBe("billingCheckout.subscription.status.trialing");
    expect(subscriptionLineKey({ ...base, inTrial: true })).toBe("billingCheckout.subscription.trialUntil");
    expect(subscriptionLineKey({ ...base, inTrial: true, cancelRequested: true })).toBe("billingCheckout.subscription.trialCancelled");
    expect(subscriptionLineKey({ ...base, hasAccess: false })).toBe("billingCheckout.subscription.ended");
    expect(subscriptionLineKey({ ...base, cancelRequested: true })).toBe("billingCheckout.subscription.cancelRequested");
    expect(subscriptionLineKey(base)).toBe("billingCheckout.subscription.accessUntil");
  });
});
