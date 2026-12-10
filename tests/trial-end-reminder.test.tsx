// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const source = vi.fn();
const preference = vi.fn();
const overview = vi.fn();
let signInAt = "2027-01-01T08:00:00Z";
vi.mock("@/hooks/use-language", () => ({ useLanguage: () => ({ t: (key: string) => key, lang: "pt", setLang: vi.fn() }) }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "t1" }, session: { user: { id: "t1", last_sign_in_at: signInAt } } }) }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, onClick }: { children: unknown; to: string; onClick?: () => void }) =>
    createElement("a", { href: to, onClick, "data-testid": "reminder-link" }, children as never),
}));
vi.mock("@/lib/billing/checkout.functions", () => ({ getBillingOverview: () => overview() }));
vi.mock("@/lib/billing/payment-preference", () => ({
  PAYMENT_PREFERENCE_QUERY_KEY: (id: string | undefined) => ["billing-payment-preference", id],
  fetchPaymentPreference: () => preference(),
}));
vi.mock("@/lib/billing/trial-indicator", async (orig) => ({
  ...(await orig<typeof import("../src/lib/billing/trial-indicator")>()),
  fetchTrialIndicatorSource: () => source(),
}));
import { TrialEndReminder } from "../src/components/bloom/billing/TrialEndReminder";

const HOUR = 3_600_000;
/** Webhook-confirmed production trial ending `hours` from now (4-day trial). */
const trial = (hours: number, overrides: Record<string, unknown> = {}) => ({
  status: "trialing", devMode: false, trialEndsAt: new Date(Date.now() + hours * HOUR).toISOString(),
  activatedAt: null, trialDays: 4, accessSource: "paid", isSuperAdmin: false, ...overrides,
});

let root: Root | undefined;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = "";
  sessionStorage.clear();
  signInAt = "2027-01-01T08:00:00Z";
  for (const m of [source, preference, overview]) m.mockReset();
});
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = undefined; });

async function render(props: { disabled?: boolean } = {}) {
  if (root) await act(async () => root!.unmount());
  document.body.innerHTML = "";
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(createElement(QueryClientProvider, { client: new QueryClient() },
    createElement(TrialEndReminder, props, createElement("p", { "data-testid": "trial-banner" }, "banner")))));
  for (let i = 0; i < 15; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
  return document.body;
}
const reminder = (b: HTMLElement) => b.querySelector("[data-testid=trial-end-reminder]");

describe("last-day reminder (trial day 4/4)", () => {
  it("card preference: continues on the saved card, \"Entendi\" dismisses", async () => {
    source.mockResolvedValue(trial(10));
    preference.mockResolvedValue("CARD");
    const b = await render();
    expect(reminder(b)?.getAttribute("data-kind")).toBe("card");
    expect(b.textContent).toContain("billingSwitch.reminder.card");
    expect(b.querySelector("[data-testid=trial-banner]")).toBeNull();
    const ok = [...b.querySelectorAll("button")].find((x) => x.textContent === "billingSwitch.reminder.ok")!;
    await act(async () => ok.click());
    expect(reminder(b)).toBeNull();
    expect(b.querySelector("[data-testid=trial-banner]")).not.toBeNull();
    expect(overview).not.toHaveBeenCalled();
  });

  it("at most once per session; a new login shows it again", async () => {
    source.mockResolvedValue(trial(10));
    preference.mockResolvedValue("CARD");
    expect(reminder(await render())).not.toBeNull();
    expect(reminder(await render())).toBeNull(); // reload / navigation in the same session
    signInAt = "2027-01-01T20:00:00Z"; // signed out and in again
    expect(reminder(await render())).not.toBeNull();
  });

  it("Pix preference, too close to the charge: explains, card stays, no switch action", async () => {
    source.mockResolvedValue(trial(10));
    preference.mockResolvedValue("PIX");
    overview.mockResolvedValue({ paymentSwitch: { status: "too_late" } });
    const b = await render();
    expect(reminder(b)?.getAttribute("data-kind")).toBe("pix_too_late");
    expect(b.querySelector("[data-testid=reminder-link]")).toBeNull();
  });

  it("Pix preference, switch still available (server says so): \"Mudar para Pix\"", async () => {
    source.mockResolvedValue(trial(10));
    preference.mockResolvedValue("PIX");
    overview.mockResolvedValue({ paymentSwitch: { status: "available" } });
    const b = await render();
    expect(reminder(b)?.getAttribute("data-kind")).toBe("pix_switch");
    expect(b.querySelector("[data-testid=reminder-link]")?.getAttribute("href")).toBe("/assinatura");
  });

  it("Pix preference with the overview unreadable: never offers the switch", async () => {
    source.mockResolvedValue(trial(10));
    preference.mockResolvedValue("PIX");
    overview.mockRejectedValue(new Error("down"));
    expect(reminder(await render())?.getAttribute("data-kind")).toBe("pix_too_late");
  });

  it("no preference: discreet reminder that the charge follows on the card", async () => {
    source.mockResolvedValue(trial(10));
    preference.mockResolvedValue(null);
    const b = await render();
    expect(reminder(b)?.getAttribute("data-kind")).toBe("none_chosen");
    expect(b.textContent).toContain("billingSwitch.reminder.none");
  });

  it("days 1, 2 and 3: no reminder (regular banner)", async () => {
    preference.mockResolvedValue("CARD");
    for (const hours of [90, 49, 30]) {
      source.mockResolvedValue(trial(hours));
      const b = await render();
      expect(reminder(b)).toBeNull();
      expect(b.querySelector("[data-testid=trial-banner]")).not.toBeNull();
    }
    expect(preference).not.toHaveBeenCalled();
  });

  it("expired trial, paid cycle, manual Pro, super_admin, sandbox or unreadable: nothing", async () => {
    preference.mockResolvedValue("CARD");
    for (const s of [trial(-1), trial(10, { activatedAt: new Date().toISOString() }), trial(10, { accessSource: "manual" }),
      trial(10, { isSuperAdmin: true }), trial(10, { devMode: true }), null]) {
      source.mockResolvedValue(s);
      expect(reminder(await render())).toBeNull();
    }
    source.mockRejectedValue(new Error("rls"));
    expect(reminder(await render())).toBeNull();
  });

  it("not on the subscription page (the page itself shows the details)", async () => {
    source.mockResolvedValue(trial(10));
    preference.mockResolvedValue("CARD");
    expect(reminder(await render({ disabled: true }))).toBeNull();
    expect(reminder(await render())).not.toBeNull(); // the session marker was not consumed there
  });
});
