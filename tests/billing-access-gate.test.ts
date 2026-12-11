import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  pendingOnboardingStep,
  trialConfirmedDestination,
  appShellMode,
  blockedRedirectTarget,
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

  it("lets a blocked teacher open only the subscription pages (never Meu Perfil)", () => {
    expect(isAllowedWithoutSubscription("/assinatura")).toBe(true);
    expect(isAllowedWithoutSubscription("/assinatura/retorno")).toBe(true);
    expect(isAllowedWithoutSubscription("/assinatura/conta")).toBe(true);
    for (const path of ["/", "/profile", "/students", "/calendar", "/finance", "/profiles", "/profile-x"])
      expect(isAllowedWithoutSubscription(path)).toBe(false);
  });

  it("sends /profile to the restricted account area and every other route to /assinatura", () => {
    expect(blockedRedirectTarget("/profile")).toBe("/assinatura/conta");
    expect(blockedRedirectTarget("/profile/x")).toBe("/assinatura/conta");
    for (const path of ["/", "/students", "/calendar", "/finance", "/workspace", "/library", "/jogos", "/community", "/profiles"])
      expect(blockedRedirectTarget(path)).toBe("/assinatura");
  });

  it("renders the platform shell only for a confirmed ok/trial gate", () => {
    const at = (gate: "ok" | "trial" | "subscription_required" | undefined, onSubscriptionRoute: boolean, extra = {}) =>
      appShellMode({ pending: false, error: false, gate, onSubscriptionRoute, ...extra });
    expect(at("ok", false)).toBe("full");
    expect(at("trial", true)).toBe("full");
    expect(at("subscription_required", true)).toBe("isolated");
    expect(at("subscription_required", false)).toBe("redirect");
    expect(at(undefined, true, { pending: true })).toBe("loading");
    expect(at(undefined, false, { pending: true })).toBe("loading");
    expect(at(undefined, true, { error: true })).toBe("isolated");
    expect(at(undefined, false, { error: true })).toBe("error");
  });

  it("blocks direct access to every teacher route except the subscription pages", () => {
    // every file route under the authenticated layout (_app.*.tsx) → its URL path
    const paths = readdirSync("src/routes")
      .filter((f) => f.startsWith("_app.") && f.endsWith(".tsx"))
      .map(
        (f) =>
          "/" +
          f
            .slice("_app.".length, -".tsx".length)
            .split(".")
            .map((seg) => seg.replace(/_$/, ""))
            .filter((seg) => seg !== "index")
            .map((seg) => (seg.startsWith("$") ? "some-id" : seg))
            .join("/"),
      );
    expect(paths.length).toBeGreaterThan(20);
    const open = paths.filter(isAllowedWithoutSubscription).sort();
    expect(open).toEqual(["/assinatura", "/assinatura/conta", "/assinatura/retorno"]);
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

describe("trial first, then the onboarding questionnaire", () => {
  it("pending questionnaire: blocked accounts subscribe first, the rest answer it", () => {
    expect(pendingOnboardingStep({ pending: true, error: false, gate: undefined })).toBe("wait");
    expect(pendingOnboardingStep({ pending: false, error: false, gate: "subscription_required" })).toBe("subscription");
    expect(pendingOnboardingStep({ pending: false, error: false, gate: "trial" })).toBe("onboarding");
    expect(pendingOnboardingStep({ pending: false, error: false, gate: "ok" })).toBe("onboarding");
    // unreadable gate: previous route, never a block of the questionnaire nor a grant
    expect(pendingOnboardingStep({ pending: false, error: true, gate: undefined })).toBe("onboarding");
  });

  it("after the confirmed trial: only once the gate reads it, questionnaire if pending", () => {
    for (const gate of [undefined, "subscription_required"] as const)
      expect(trialConfirmedDestination({ gate, onboarding: "pending" })).toBeNull();
    expect(trialConfirmedDestination({ gate: "trial", onboarding: "loading" })).toBeNull();
    expect(trialConfirmedDestination({ gate: "trial", onboarding: "pending" })).toBe("/onboarding");
    for (const onboarding of ["completed", "skipped", "error"] as const)
      expect(trialConfirmedDestination({ gate: "trial", onboarding })).toBe("/");
    expect(trialConfirmedDestination({ gate: "ok", onboarding: "pending" })).toBe("/onboarding");
  });
});
