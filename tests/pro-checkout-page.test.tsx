// @vitest-environment happy-dom
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const overview = vi.fn();
const start = vi.fn();
const startSwitch = vi.fn();
const preference = vi.fn();
const savePreference = vi.fn();
vi.mock("@/lib/billing/payment-preference", () => ({
  PAYMENT_PREFERENCE_QUERY_KEY: (id: string | undefined) => ["billing-payment-preference", id],
  fetchPaymentPreference: () => preference(),
  savePaymentPreference: (id: string, m: string) => savePreference(id, m),
}));
vi.mock("@/hooks/use-language", () => ({ useLanguage: () => ({ t: (key: string) => key, lang: "pt", setLang: vi.fn() }) }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "t1" } }) }));
let gateState: Record<string, unknown> = { isPending: false, isError: false, data: { gate: "ok", trialEndsAt: null } };
vi.mock("@/hooks/use-access-gate", () => ({ useAccessGate: () => gateState }));
vi.mock("@/lib/billing/checkout.functions", () => ({
  getBillingOverview: () => overview(),
  startProCheckout: (arg: unknown) => start(arg),
  cancelProSubscription: vi.fn(),
  startPixSwitch: () => startSwitch(),
}));
import { BLOOM_PRO_ART, ProCheckoutPage } from "../src/components/bloom/billing/ProCheckoutPage";

let root: Root | undefined;
beforeEach(() => { gateState = { isPending: false, isError: false, data: { gate: "ok", trialEndsAt: null } }; Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); document.body.innerHTML = ""; overview.mockReset(); start.mockReset(); startSwitch.mockReset(); preference.mockReset(); savePreference.mockReset(); savePreference.mockResolvedValue(undefined); localStorage.clear(); });
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = undefined; });

const sub = { status: "active", inTrial: false, method: "CARD", hasAccess: true, accessUntil: "2027-01-10T00:00:00Z", cancelRequested: false, canCancel: true };
const closed = { available: false, reason: "already_subscribed" };

async function render(data: unknown) {
  overview.mockResolvedValue({ mode: "production", ...(data as object) });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(ProCheckoutPage))));
  for (let i = 0; i < 20 && document.body.textContent?.includes("billingCheckout.loading"); i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  return document.body;
}
const kindOf = (b: HTMLElement) => b.querySelector("[data-testid=subscription-status]")?.getAttribute("data-kind") ?? null;

describe("/assinatura — Bloom Signature with real data", () => {
  it("uses the original artwork untouched", async () => {
    const hash = createHash("sha256").update(readFileSync(`public${BLOOM_PRO_ART}`)).digest("hex");
    expect(hash).toBe("d6e1bc74acf5002c726c7e74ae198e4ca0b30e8b2e930702e09d691648b32403");
    const b = await render({ subscription: null, checkout: closed });
    expect(b.querySelector("img[data-bloom-pro-art]")?.getAttribute("src")).toBe(BLOOM_PRO_ART);
  });

  it("no subscription: trial plan with real price and the AbacatePay checkout", async () => {
    start.mockResolvedValue({ url: "https://pay.example/x" });
    const assign = vi.fn();
    Object.defineProperty(window, "location", { value: { ...window.location, assign }, configurable: true });
    const b = await render({ subscription: null, checkout: { available: true, method: "CARD", priceCents: 8900, trialDays: 4 } });
    expect(b.querySelector("[data-testid=plan-panel]")).not.toBeNull();
    expect(b.textContent).toContain("89,00");
    expect(b.textContent).toContain("billingSignature.trialHow");
    expect(b.querySelectorAll("li")).toHaveLength(5);
    const cta = [...b.querySelectorAll("button")].find((x) => x.textContent === "billingCheckout.trial.start")!;
    await act(async () => cta.click());
    expect(start).toHaveBeenCalledWith({ data: { method: "CARD" } });
    expect(assign).toHaveBeenCalledWith("https://pay.example/x");
  });

  it("trial active", async () => {
    const b = await render({ subscription: { ...sub, status: "trialing", inTrial: true }, checkout: closed });
    expect(kindOf(b)).toBe("trial");
    expect(b.textContent).toContain("billingCheckout.subscription.trialUntil");
    expect(b.textContent).toContain("billingCheckout.subscription.cancel");
    expect(b.querySelector("[data-testid=plan-panel]")).toBeNull();
  });

  it("paid subscription", async () => {
    const b = await render({ subscription: sub, checkout: closed });
    expect(kindOf(b)).toBe("active");
    expect(b.textContent).toContain("billingCheckout.subscription.accessUntil");
    expect(b.textContent).toContain("billingSignature.details");
  });

  it("payment pending (grace)", async () => {
    const b = await render({ subscription: { ...sub, status: "grace", method: "PIX" }, checkout: closed });
    expect(kindOf(b)).toBe("pending");
    expect(b.textContent).toContain("billingSignature.pendingHint");
  });

  it("expired: subscription summary next to the checkout (no trial again)", async () => {
    const b = await render({ subscription: { ...sub, status: "suspended", hasAccess: false, canCancel: false }, checkout: { available: true, method: "CARD", priceCents: 8900, trialDays: 0 } });
    expect(kindOf(b)).toBe("expired");
    expect(b.textContent).toContain("billingCheckout.subscription.ended");
    expect(b.textContent).toContain("billingCheckout.subscribe");
    expect(b.textContent).not.toContain("billingSignature.trialHow");
  });

  it("cancelled", async () => {
    const b = await render({ subscription: { ...sub, status: "cancelled", cancelRequested: true, canCancel: false }, checkout: closed });
    expect(kindOf(b)).toBe("cancelled");
    expect(b.textContent).toContain("billingCheckout.subscription.cancelRequested");
    expect([...b.querySelectorAll("button")].some((x) => x.textContent === "billingCheckout.subscription.cancel")).toBe(false);
  });

  it("shows the card's Bloom brand only outside the isolated subscription shell", async () => {
    let b = await render({ subscription: sub, checkout: closed });
    expect(b.querySelector("[data-testid=signature-brand]")).not.toBeNull();
    await act(async () => root!.unmount()); root = undefined; document.body.innerHTML = "";

    gateState = { isPending: false, isError: false, data: { gate: "subscription_required", trialEndsAt: null } };
    b = await render({ subscription: null, checkout: { available: true, method: "CARD", priceCents: 8900, trialDays: 4 } });
    expect(b.querySelector("[data-testid=signature-brand]")).toBeNull();
    expect(b.querySelector("h1")?.className).not.toMatch(/\bmt-/);
    await act(async () => root!.unmount()); root = undefined; document.body.innerHTML = "";

    gateState = { isPending: false, isError: true, data: undefined };
    b = await render({ subscription: null, checkout: closed });
    expect(b.querySelector("[data-testid=signature-brand]")).toBeNull();
  });

  describe("card trial: early payment preference and the optional switch", () => {
    const trial = { ...sub, status: "trialing", inTrial: true, accessUntil: "2027-01-03T12:00:00Z" };
    const sw = (overrides: Record<string, unknown> = {}) => ({
      status: "available",
      firstChargeAt: "2027-01-03T12:00:00Z",
      switchDeadline: "2027-01-02T12:00:00Z",
      trialDay: 2,
      trialDays: 4,
      pixPriceCents: 7880,
      cardPriceCents: 8900,
      ...overrides,
    });
    const buttons = (b: HTMLElement, label: string) => [...b.querySelectorAll("button")].filter((x) => x.textContent === label);
    const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
    const renderTrial = async (switchOverrides: Record<string, unknown> = {}) => {
      const b = await render({ subscription: trial, checkout: closed, paymentSwitch: sw(switchOverrides) });
      await settle();
      return b;
    };
    const reset = async () => { await act(async () => root!.unmount()); root = undefined; document.body.innerHTML = ""; };

    it("days 1–3 without a saved answer: asks once (card or Pix), nothing else happens", async () => {
      for (const trialDay of [1, 2, 3]) {
        preference.mockResolvedValue(null);
        const b = await renderTrial({ trialDay });
        expect(b.querySelector("[data-testid=payment-preference-question]")?.textContent).toContain("billingSwitch.preference.question");
        expect(buttons(b, "billingSwitch.preference.card")).toHaveLength(1);
        expect(buttons(b, "billingSwitch.preference.pix")).toHaveLength(1);
        await reset();
      }
      expect(startSwitch).not.toHaveBeenCalled();
    });

    it("day 4 without an answer: no question on the page (the reminder covers it)", async () => {
      preference.mockResolvedValue(null);
      const b = await renderTrial({ status: "too_late", trialDay: 4 });
      expect(b.querySelector("[data-testid=payment-preference-question]")).toBeNull();
    });

    it("choosing card saves only the preference (no checkout, no switch) and is not asked again", async () => {
      preference.mockResolvedValue(null);
      const b = await renderTrial();
      await act(async () => buttons(b, "billingSwitch.preference.card")[0].click());
      await settle();
      expect(savePreference).toHaveBeenCalledWith("t1", "CARD");
      expect(startSwitch).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
      expect(b.querySelector("[data-testid=payment-preference-question]")).toBeNull();
      expect(b.querySelector("[data-testid=payment-preference]")?.getAttribute("data-preference")).toBe("CARD");
    });

    it("choosing Pix saves only the preference; the early switch is optional and explained", async () => {
      preference.mockResolvedValue(null);
      startSwitch.mockResolvedValue({ url: "https://app.abacatepay.com/pay/bill_pix" });
      const assign = vi.fn();
      Object.defineProperty(window, "location", { value: { ...window.location, assign }, configurable: true });
      const b = await renderTrial();
      await act(async () => buttons(b, "billingSwitch.preference.pix")[0].click());
      await settle();
      expect(savePreference).toHaveBeenCalledWith("t1", "PIX");
      expect(startSwitch).not.toHaveBeenCalled(); // saving never opens the Pix checkout
      expect(b.querySelector("[data-testid=pix-preference-status]")?.textContent).toBe("billingSwitch.preference.pixAvailable");
      await act(async () => (b.querySelector("[data-testid=switch-now]") as HTMLButtonElement).click());
      expect(document.body.textContent).toContain("billingSwitch.dialog.paysNow");
      await act(async () => buttons(document.body, "billingSwitch.dialog.confirm")[0].click());
      expect(startSwitch).toHaveBeenCalledTimes(1);
      expect(assign).toHaveBeenCalledWith("https://app.abacatepay.com/pay/bill_pix");
    });

    it("Pix preference too late or switch off: explanation only, never an impossible action", async () => {
      for (const [status, key] of [["too_late", "pixTooLate"], ["unavailable", "pixUnavailable"]]) {
        preference.mockResolvedValue("PIX");
        const b = await renderTrial({ status, trialDay: status === "too_late" ? 4 : 2 });
        expect(b.querySelector("[data-testid=pix-preference-status]")?.textContent).toBe(`billingSwitch.preference.${key}`);
        expect(b.querySelector("[data-testid=switch-now]")).toBeNull();
        expect(b.querySelector("[data-testid=change-payment-method]")).toBeNull();
        await reset();
      }
    });

    it("the preference can be changed later on /assinatura", async () => {
      preference.mockResolvedValue("CARD");
      const b = await renderTrial();
      expect(b.querySelector("[data-testid=payment-preference-question]")).toBeNull();
      await act(async () => (b.querySelector("[data-testid=change-preference]") as HTMLButtonElement).click());
      await act(async () => buttons(b, "billingSwitch.preference.pix")[0].click());
      await settle();
      expect(savePreference).toHaveBeenCalledWith("t1", "PIX");
      expect(b.querySelector("[data-testid=payment-preference]")?.getAttribute("data-preference")).toBe("PIX");
    });

    it("save failure: message, nothing else", async () => {
      preference.mockResolvedValue(null);
      savePreference.mockRejectedValueOnce(new Error("offline"));
      const b = await renderTrial();
      await act(async () => buttons(b, "billingSwitch.preference.card")[0].click());
      await settle();
      expect(b.textContent).toContain("billingSwitch.preference.saveError");
      expect(b.querySelector("[data-testid=payment-preference-question]")).not.toBeNull();
    });

    it("paid, manual Pro or expired trial (status none): nothing", async () => {
      const b = await render({ subscription: sub, checkout: closed, paymentSwitch: sw({ status: "none", firstChargeAt: null }) });
      await settle();
      expect(b.querySelector("[data-testid=payment-switch]")).toBeNull();
      expect(preference).not.toHaveBeenCalled();
    });
  });
});
