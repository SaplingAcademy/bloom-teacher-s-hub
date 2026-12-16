// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const overview = vi.fn();
const start = vi.fn();
vi.mock("@/hooks/use-language", () => ({
  useLanguage: () => ({ t: (key: string) => key, lang: "pt", setLang: vi.fn() }),
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "t1" } }) }));
vi.mock("@/hooks/use-access-gate", () => ({
  useAccessGate: () => ({
    isPending: false,
    isError: false,
    data: { gate: "subscription_required", trialEndsAt: null },
  }),
}));
vi.mock("@/lib/billing/checkout.functions", () => ({
  getBillingOverview: () => overview(),
  startProCheckout: (arg: unknown) => start(arg),
  cancelProSubscription: vi.fn(),
}));
import { ProCheckoutPage } from "../src/components/bloom/billing/ProCheckoutPage";

let root: Root | undefined;
let assign: ReturnType<typeof vi.fn>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = "";
  overview.mockReset();
  start.mockReset();
  assign = vi.fn();
  Object.defineProperty(window, "location", {
    value: { ...window.location, assign },
    configurable: true,
  });
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
});

const endedTrial = {
  status: "trialing",
  inTrial: false,
  method: "CARD",
  hasAccess: false,
  accessUntil: "2027-01-08T12:00:00Z",
  cancelRequested: false,
  canCancel: false,
  paymentState: "pending",
};
const options = [
  { method: "CARD", priceCents: 8900 },
  { method: "PIX", priceCents: 7880 },
];

async function render(state: string, subscription: Record<string, unknown> = endedTrial) {
  overview.mockResolvedValue({
    mode: "production",
    subscription,
    checkout: { available: false, reason: "regularization" },
    regularization: { state, options },
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(ProCheckoutPage),
      ),
    ),
  );
  for (let i = 0; i < 20 && !document.querySelector("[data-testid=regularization-panel]"); i++)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  return document.body;
}
const click = async (el: Element | null | undefined) => {
  await act(async () => (el as HTMLElement).click());
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
};
const byTestId = (id: string) => document.querySelector(`[data-testid=${id}]`);

describe("/assinatura — regularização de pagamento", () => {
  it("ended trial: 'Pagamento pendente', the button, card or Pix without a new trial", async () => {
    start.mockResolvedValue({ url: "https://app.abacatepay.com/pay/bill_new" });
    const b = await render("ready");
    expect(b.querySelector("[data-testid=subscription-status]")).toBeNull(); // panel replaces the plan
    expect(byTestId("regularization-status")?.textContent).toBe(
      "billingCheckout.subscription.status.trialEnded",
    );
    expect(b.textContent).not.toContain("billingCheckout.subscription.status.trialing");
    expect(b.querySelector("[data-testid=plan-panel]")).toBeNull();
    expect(byTestId("regularize-button")?.textContent).toBe("billingCheckout.regularize.button");

    await click(byTestId("regularize-button"));
    expect(b.textContent).toContain("billingCheckout.regularize.noTrial");
    expect(byTestId("regularize-card")?.textContent).toMatch(/89,00/);
    expect(byTestId("regularize-pix")?.textContent).toMatch(/78,80/);

    await click(byTestId("regularize-pix"));
    expect(start).toHaveBeenCalledWith({ data: { method: "PIX", regularize: true } });
    expect(assign).toHaveBeenCalledWith("https://app.abacatepay.com/pay/bill_new");
  });

  it("overdue: asks before cancelling the previous subscription; 'Agora não' does nothing", async () => {
    start.mockResolvedValue({ url: "https://app.abacatepay.com/pay/bill_card" });
    await render("needs_cancel");
    await click(byTestId("regularize-button"));
    await click(byTestId("regularize-card"));
    expect(start).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("billingCheckout.regularize.cancelBody");

    const keep = [...document.querySelectorAll("button")].find(
      (x) => x.textContent === "billingCheckout.regularize.cancelKeep",
    );
    await click(keep);
    expect(start).not.toHaveBeenCalled();

    await click(byTestId("regularize-card"));
    await click(byTestId("regularize-cancel-confirm"));
    expect(start).toHaveBeenCalledWith({
      data: { method: "CARD", regularize: true, confirmCancel: true },
    });
    expect(assign).toHaveBeenCalledWith("https://app.abacatepay.com/pay/bill_card");
  });

  it("declined charge confirmed: 'Pagamento não aprovado'", async () => {
    await render("needs_cancel", { ...endedTrial, paymentState: "failed" });
    expect(byTestId("regularization-status")?.textContent).toBe(
      "billingCheckout.subscription.status.paymentDeclined",
    );
  });

  it("ACTIVE without confirmed failure, or unreadable: the button stays visible but disabled", async () => {
    for (const state of ["awaiting_confirmation", "unavailable"]) {
      const b = await render(state);
      const button = byTestId("regularize-button") as HTMLButtonElement | null;
      expect(button?.textContent).toBe("billingCheckout.regularize.button");
      expect(button?.disabled).toBe(true);
      await click(button);
      expect(byTestId("regularize-card")).toBeNull();
      expect(start).not.toHaveBeenCalled();
      expect(byTestId("regularization-message")?.textContent).toBe(
        state === "awaiting_confirmation"
          ? "billingCheckout.regularize.awaiting"
          : "billingCheckout.regularize.unavailable",
      );
      expect(b.textContent).toContain("billingCheckout.regularize.retry");
      await act(async () => root!.unmount());
      root = undefined;
      document.body.innerHTML = "";
    }
  });

  it("migration not applied: safe error, no redirect", async () => {
    start.mockRejectedValueOnce(new Error("CHECKOUT_MIGRATION_REQUIRED"));
    await render("ready");
    await click(byTestId("regularize-button"));
    await click(byTestId("regularize-card"));
    expect(document.querySelector("[role=alert]")?.textContent).toContain(
      "billingCheckout.errors.migrationRequired",
    );
    expect(assign).not.toHaveBeenCalled();
  });

  it("server asks for the authorization: the dialog opens instead of an error", async () => {
    start.mockRejectedValueOnce(new Error("CHECKOUT_CANCEL_CONFIRMATION_REQUIRED"));
    await render("ready");
    await click(byTestId("regularize-button"));
    await click(byTestId("regularize-pix"));
    expect(document.body.textContent).toContain("billingCheckout.regularize.cancelTitle");
    expect(document.querySelector("[role=alert]")).toBeNull();
  });
});
