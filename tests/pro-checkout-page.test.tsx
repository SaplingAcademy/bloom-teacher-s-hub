// @vitest-environment happy-dom
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const overview = vi.fn();
const start = vi.fn();
vi.mock("@/hooks/use-language", () => ({ useLanguage: () => ({ t: (key: string) => key, lang: "pt", setLang: vi.fn() }) }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "t1" } }) }));
let gateState: Record<string, unknown> = { isPending: false, isError: false, data: { gate: "ok", trialEndsAt: null } };
vi.mock("@/hooks/use-access-gate", () => ({ useAccessGate: () => gateState }));
vi.mock("@/lib/billing/checkout.functions", () => ({
  getBillingOverview: () => overview(),
  startProCheckout: (arg: unknown) => start(arg),
  cancelProSubscription: vi.fn(),
}));
import { BLOOM_PRO_ART, ProCheckoutPage } from "../src/components/bloom/billing/ProCheckoutPage";

let root: Root | undefined;
beforeEach(() => { gateState = { isPending: false, isError: false, data: { gate: "ok", trialEndsAt: null } }; Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); document.body.innerHTML = ""; overview.mockReset(); start.mockReset(); });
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
    expect(hash).toBe("294bc3453b3860f709c0897b7507861d59c4340b4549edf2c3c75ead00072b60");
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
    // approved copy, verbatim keys, in order
    expect([...b.querySelectorAll("li")].map((li) => li.textContent)).toEqual([1, 2, 3, 4, 5].map((n) => `billingSignature.trialStep${n}`));
    // price hierarchy: struck R$ 89,00 (not charged today), Total hoje R$ 0,00, then R$ 89,00/mês on one line
    const struck = b.querySelector("[data-testid=price-not-charged] del")!;
    expect(struck.textContent).toMatch(/^R\$\s?89,00$/);
    expect(b.querySelector("[data-testid=price-due-today]")!.textContent).toMatch(/^R\$\s?0,00$/);
    const after = b.querySelector("[data-testid=price-after-trial]")!;
    expect(after.textContent).toMatch(/^R\$\s?89,00billingCheckout\.perMonth$/);
    expect(after.className).toContain("whitespace-nowrap");
    const panel = b.querySelector("[data-testid=plan-panel]")!.textContent!;
    expect(panel).toContain("billingCheckout.trial.badge");
    // The card/cancellation notice was removed from the price card (it stays in the Terms of Use).
    expect(panel).not.toContain("billingCheckout.trial.cardRequired");
    expect(panel).not.toContain("billingCheckout.trial.cancel");
    expect(panel.indexOf("billingSignature.dueToday")).toBeLessThan(panel.indexOf("billingSignature.afterTrial"));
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
    // new account: no notice above the plan (the old "requiredNew" message is gone)
    expect(b.querySelector("[role=status]")).toBeNull();
    expect(b.textContent).not.toContain("requiredNew");
    await act(async () => root!.unmount()); root = undefined; document.body.innerHTML = "";

    gateState = { isPending: false, isError: true, data: undefined };
    b = await render({ subscription: null, checkout: closed });
    expect(b.querySelector("[data-testid=signature-brand]")).toBeNull();
  });

  it("responds at once, blocks repeated clicks and lets the teacher retry after a failure", async () => {
    let resolve!: (v: { url: string }) => void;
    start.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    start.mockRejectedValueOnce(new Error("CHECKOUT_PROVIDER_ERROR"));
    const assign = vi.fn();
    Object.defineProperty(window, "location", {
      value: { ...window.location, assign },
      configurable: true,
    });
    const b = await render({
      subscription: null,
      checkout: { available: true, method: "CARD", priceCents: 8900, trialDays: 4 },
    });
    const cta = () =>
      [...b.querySelectorAll("button")].find((x) => x.getAttribute("aria-busy") !== null)!;
    await act(async () => {
      cta().click();
      cta().click(); // same tick, before React re-renders
    });
    expect(start).toHaveBeenCalledTimes(1);
    expect(b.textContent).toContain("billingCheckout.preparing");
    expect(cta().disabled).toBe(true);
    expect(cta().getAttribute("aria-busy")).toBe("true");
    await act(async () => cta().click());
    expect(start).toHaveBeenCalledTimes(1);
    await act(async () => resolve({ url: "https://pay.example/y" }));
    expect(assign).toHaveBeenCalledWith("https://pay.example/y");
  });

  it("shows a clear error and re-enables the button when the checkout cannot be created", async () => {
    start.mockRejectedValueOnce(new Error("CHECKOUT_PROVIDER_ERROR"));
    start.mockResolvedValueOnce({ url: "https://pay.example/z" });
    const assign = vi.fn();
    Object.defineProperty(window, "location", {
      value: { ...window.location, assign },
      configurable: true,
    });
    const b = await render({
      subscription: null,
      checkout: { available: true, method: "CARD", priceCents: 8900, trialDays: 4 },
    });
    const cta = () =>
      [...b.querySelectorAll("button")].find((x) => x.getAttribute("aria-busy") !== null)!;
    await act(async () => cta().click());
    expect(b.textContent).toContain("billingCheckout.errors.generic");
    expect(cta().disabled).toBe(false);
    await act(async () => cta().click());
    expect(start).toHaveBeenCalledTimes(2);
    expect(assign).toHaveBeenCalledWith("https://pay.example/z");
  });
});

describe("checkout interrupted elsewhere (CHECKOUT_IN_PROGRESS)", () => {
  const open = { subscription: null, checkout: { available: true, method: "CARD", priceCents: 8900, trialDays: 4 } };
  const click = async (b: HTMLElement) => {
    const cta = [...b.querySelectorAll("button")].find((x) => x.textContent === "billingCheckout.trial.start")!;
    await act(async () => cta.click());
  };
  afterEach(() => vi.useRealTimers());

  it("keeps waiting with a status message and retries the same click until the reservation frees", async () => {
    const assign = vi.fn();
    Object.defineProperty(window, "location", { value: { ...window.location, assign }, configurable: true });
    start
      .mockRejectedValueOnce(new Error("CHECKOUT_IN_PROGRESS"))
      .mockRejectedValueOnce(new Error("CHECKOUT_IN_PROGRESS"))
      .mockResolvedValueOnce({ url: "https://pay.example/retry" });
    const b = await render(open);
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    await click(b);
    expect(b.querySelector("[data-testid=checkout-busy]")?.textContent).toBe("billingCheckout.errors.inProgressWaiting");
    expect(b.querySelector("[role=alert]")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(start).toHaveBeenCalledTimes(3);
    expect(assign).toHaveBeenCalledWith("https://pay.example/retry");
  });

  it("a temporary Auth failure (5xx/429) is retried by itself, with its own status message", async () => {
    const assign = vi.fn();
    Object.defineProperty(window, "location", { value: { ...window.location, assign }, configurable: true });
    start
      .mockRejectedValueOnce(new Error("CHECKOUT_AUTH_UNAVAILABLE"))
      .mockResolvedValueOnce({ url: "https://pay.example/auth-back" });
    const b = await render(open);
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    await click(b);
    expect(b.querySelector("[data-testid=checkout-busy]")?.textContent).toBe("billingCheckout.errors.authUnavailableWaiting");
    expect(b.querySelector("[role=alert]")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(start).toHaveBeenCalledTimes(2);
    expect(assign).toHaveBeenCalledWith("https://pay.example/auth-back");
  });

  it("other errors are shown at once, without automatic retries", async () => {
    start.mockRejectedValueOnce(new Error("CHECKOUT_PROVIDER_ERROR"));
    const b = await render(open);
    await click(b);
    expect(start).toHaveBeenCalledTimes(1);
    expect(b.querySelector("[data-testid=checkout-busy]")).toBeNull();
    expect(b.querySelector("[role=alert]")).not.toBeNull();
  });
});

describe("shouldRetryBusyCheckout", () => {
  it("retries only CHECKOUT_IN_PROGRESS / CHECKOUT_AUTH_UNAVAILABLE and only inside the 60 s window", async () => {
    const { shouldRetryBusyCheckout, CHECKOUT_BUSY_MAX_WAIT_MS } = await import("@/lib/billing/checkout-return");
    expect(shouldRetryBusyCheckout(new Error("CHECKOUT_IN_PROGRESS"), 0)).toBe(true);
    expect(shouldRetryBusyCheckout(new Error("CHECKOUT_IN_PROGRESS"), CHECKOUT_BUSY_MAX_WAIT_MS - 4_000)).toBe(false);
    expect(shouldRetryBusyCheckout(new Error("CHECKOUT_PROVIDER_ERROR"), 0)).toBe(false);
    expect(shouldRetryBusyCheckout(new Error("CHECKOUT_ALREADY_SUBSCRIBED"), 0)).toBe(false);
    expect(shouldRetryBusyCheckout("CHECKOUT_IN_PROGRESS", 0)).toBe(false);
    expect(shouldRetryBusyCheckout(new Error("CHECKOUT_AUTH_UNAVAILABLE"), 0)).toBe(true);
    expect(shouldRetryBusyCheckout(new Error("CHECKOUT_AUTH_REQUIRED"), 0)).toBe(false);
  });
});
