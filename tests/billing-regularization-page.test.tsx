// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const overview = vi.fn();
const start = vi.fn();
const restore = vi.fn();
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
  restoreRegularizedAccess: () => restore(),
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
  restore.mockReset();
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

  it("processing, uncertain or unreadable: no payment button, only a check-again action", async () => {
    for (const state of ["processing", "awaiting_result", "unavailable"]) {
      const b = await render(state);
      expect(byTestId("regularize-button")).toBeNull();
      expect(byTestId("regularize-restore")).toBeNull();
      expect(b.textContent).toContain(
        state === "processing"
          ? "billingCheckout.regularize.processing"
          : state === "awaiting_result"
            ? "billingCheckout.regularize.awaiting"
            : "billingCheckout.regularize.unavailable",
      );
      expect(b.textContent).toContain("billingCheckout.regularize.retry");
      await act(async () => root!.unmount());
      root = undefined;
      document.body.innerHTML = "";
    }
  });

  it("payment proven at AbacatePay: 'Atualizar meu acesso' restores it, never a payment button", async () => {
    restore.mockResolvedValue({ restored: true, state: "payment_confirmed" });
    const b = await render("payment_confirmed");
    expect(byTestId("regularize-button")).toBeNull();
    expect(b.textContent).toContain("billingCheckout.regularize.paymentConfirmed");
    await click(byTestId("regularize-restore"));
    expect(restore).toHaveBeenCalledTimes(1);
    expect(byTestId("checkout-notice")?.textContent).toBe("billingCheckout.regularize.restored");
    expect(start).not.toHaveBeenCalled();
  });

  it("the regularization request finds the payment: access restored, no error, no redirect", async () => {
    start.mockRejectedValueOnce(new Error("CHECKOUT_ACCESS_RESTORED"));
    await render("ready");
    await click(byTestId("regularize-button"));
    await click(byTestId("regularize-card"));
    expect(byTestId("checkout-notice")?.textContent).toBe("billingCheckout.regularize.restored");
    expect(document.querySelector("[role=alert]")).toBeNull();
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
