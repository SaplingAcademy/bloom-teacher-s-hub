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
beforeEach(() => { gateState = { isPending: false, isError: false, data: { gate: "ok", trialEndsAt: null } }; Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); document.body.innerHTML = ""; overview.mockReset(); start.mockReset(); startSwitch.mockReset(); localStorage.clear(); });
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

  describe("card trial: first charge notice and the switch to Pix Automático", () => {
    const trial = { ...sub, status: "trialing", inTrial: true, accessUntil: "2027-01-03T12:00:00Z" };
    const sw = (overrides: Record<string, unknown> = {}) => ({
      status: "available",
      firstChargeAt: "2027-01-03T12:00:00Z",
      switchDeadline: "2027-01-02T12:00:00Z",
      trialDay: 3,
      showChargeNotice: true,
      pixPriceCents: 7880,
      cardPriceCents: 8900,
      ...overrides,
    });
    const buttons = (b: HTMLElement, label: string) => [...b.querySelectorAll("button")].filter((x) => x.textContent === label);

    it("day 3: notice with the real charge date, keep the card or request Pix", async () => {
      const b = await render({ subscription: trial, checkout: closed, paymentSwitch: sw() });
      expect(b.querySelector("[data-testid=charge-notice]")?.textContent).toContain("billingSwitch.notice.body");
      expect(buttons(b, "billingSwitch.notice.keepCard")).toHaveLength(1);
      expect(buttons(b, "billingSwitch.notice.requestPix")).toHaveLength(1);
      expect(b.querySelector("[data-testid=change-payment-method]")).not.toBeNull();
    });

    it("\"Continuar no cartão\" only hides the notice (nothing sent, charge stays scheduled)", async () => {
      const b = await render({ subscription: trial, checkout: closed, paymentSwitch: sw() });
      await act(async () => buttons(b, "billingSwitch.notice.keepCard")[0].click());
      expect(b.querySelector("[data-testid=charge-notice]")).toBeNull();
      expect(startSwitch).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
    });

    it("switch: explains the immediate Pix payment and opens the server's Pix checkout", async () => {
      startSwitch.mockResolvedValue({ url: "https://app.abacatepay.com/pay/bill_pix" });
      const assign = vi.fn();
      Object.defineProperty(window, "location", { value: { ...window.location, assign }, configurable: true });
      const b = await render({ subscription: trial, checkout: closed, paymentSwitch: sw({ showChargeNotice: false }) });
      expect(b.querySelector("[data-testid=charge-notice]")).toBeNull();
      await act(async () => (b.querySelector("[data-testid=change-payment-method]") as HTMLButtonElement).click());
      const text = document.body.textContent ?? "";
      expect(text).toContain("billingSwitch.dialog.paysNow");
      expect(text).toContain("billingSwitch.dialog.cardKept");
      expect(text).toContain("billingSwitch.dialog.ifNotDone");
      await act(async () => buttons(document.body, "billingSwitch.dialog.confirm")[0].click());
      expect(startSwitch).toHaveBeenCalledTimes(1);
      expect(assign).toHaveBeenCalledWith("https://app.abacatepay.com/pay/bill_pix");
    });

    it("too late or switch disabled: date only, never a button promising the switch", async () => {
      for (const status of ["too_late", "unavailable"]) {
        const b = await render({ subscription: trial, checkout: closed, paymentSwitch: sw({ status, trialDay: 4 }) });
        expect(b.querySelector("[data-testid=charge-notice]")).not.toBeNull();
        expect(buttons(b, "billingSwitch.notice.requestPix")).toHaveLength(0);
        expect(b.querySelector("[data-testid=change-payment-method]")).toBeNull();
        if (status === "too_late") expect(b.textContent).toContain("billingSwitch.notice.tooLate");
        await act(async () => root!.unmount());
        root = undefined;
        document.body.innerHTML = "";
      }
    });

    it("before day 3 or without a card trial: nothing", async () => {
      const early = await render({ subscription: trial, checkout: closed, paymentSwitch: sw({ status: "unavailable", showChargeNotice: false, trialDay: 1 }) });
      expect(early.querySelector("[data-testid=charge-notice]")).toBeNull();
      expect(early.querySelector("[data-testid=change-payment-method]")).toBeNull();
      await act(async () => root!.unmount());
      root = undefined;
      document.body.innerHTML = "";
      const paid = await render({ subscription: sub, checkout: closed, paymentSwitch: sw({ status: "none", firstChargeAt: null }) });
      expect(paid.querySelector("[data-testid=payment-switch]")).toBeNull();
    });
  });
});
