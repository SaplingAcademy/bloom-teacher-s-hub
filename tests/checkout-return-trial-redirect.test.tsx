// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const navigations: string[] = [];
vi.mock("@tanstack/react-router", async (orig) => ({
  ...(await orig<object>()),
  Link: ({ to, children }: { to: string; children: unknown }) => createElement("a", { href: to }, children as never),
  useNavigate: () => ({ to }: { to: string }) => { navigations.push(to); },
}));
const toasts: string[] = [];
vi.mock("sonner", () => ({ toast: { success: (m: string) => toasts.push(m) } }));
vi.mock("@/hooks/use-language", () => ({ useLanguage: () => ({ t: (k: string) => k, lang: "pt" }) }));
let profile: { onboarding_completed?: boolean; onboarding_status?: string } = {};
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "t1" }, loading: false, error: null, profile }) }));

// What the database returns (the page only reads; the webhook decides).
let access: { source: string | null; has_access: boolean } | null = null;
let latest: { status: string; dev_mode: boolean } | null = null;
let gate: { gate: string; trial_ends_at: string | null } | "error" = { gate: "subscription_required", trial_ends_at: null };
let gateReads = 0;
vi.mock("@/lib/supabase", () => {
  const chain = (): unknown => new Proxy({}, {
    get: (_t, k) => (k === "maybeSingle" ? async () => ({ data: latest, error: null }) : () => chain()),
  });
  return {
    supabase: {
      rpc: async (fn: string) => {
        if (fn === "my_billing_access") return { data: access, error: null };
        gateReads++;
        return gate === "error" ? { data: null, error: { code: "08006", message: "network" } } : { data: gate, error: null };
      },
      from: () => chain(),
    },
  };
});
import { CheckoutReturnPage } from "../src/components/bloom/billing/CheckoutReturnPage";

let root: Root | undefined;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = "";
  navigations.length = 0; toasts.length = 0; gateReads = 0;
  profile = { onboarding_completed: false };
  access = null; latest = null; gate = { gate: "subscription_required", trial_ends_at: null };
});
afterEach(async () => { vi.useRealTimers(); if (root) await act(async () => root!.unmount()); root = undefined; });

async function settle(ms = 0) {
  for (let i = 0; i < 20; i++) await act(async () => { await vi.advanceTimersByTimeAsync(ms / 20 || 1); });
}
async function mount() {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(createElement(QueryClientProvider, { client: qc }, createElement(CheckoutReturnPage))));
  await settle();
}
const TRIAL = { status: "trialing", dev_mode: false };
const TRIAL_GATE = { gate: "trial", trial_ends_at: "2099-01-01T00:00:00Z" };

describe("checkout return — trial confirmed by the webhook", () => {
  it("new teacher: straight to the questionnaire, discreet toast, no intermediate screen", async () => {
    latest = TRIAL; access = { source: "paid", has_access: true }; gate = TRIAL_GATE;
    await mount();
    expect(navigations).toEqual(["/onboarding"]);
    expect(toasts).toEqual(["billingCheckout.return.trialOnboardingToast"]);
    expect(document.body.textContent).not.toContain("billingCheckout.return.trialTitle");
    expect(document.body.textContent).not.toContain("billingCheckout.return.goHome");
  });

  it("partially answered questionnaire: same route (the page resumes the saved question)", async () => {
    profile = { onboarding_completed: false, onboarding_status: "in_progress" };
    latest = TRIAL; gate = TRIAL_GATE;
    await mount();
    expect(navigations).toEqual(["/onboarding"]);
  });

  it("questionnaire already completed or skipped: normal destination, never the questionnaire", async () => {
    for (const p of [{ onboarding_completed: true }, { onboarding_completed: false, onboarding_status: "skipped" }]) {
      profile = p; navigations.length = 0; toasts.length = 0;
      latest = TRIAL; gate = TRIAL_GATE;
      await mount();
      expect(navigations).toEqual(["/"]);
      expect(toasts).toEqual([]);
      await act(async () => root!.unmount()); root = undefined;
    }
  });

  it("trial row confirmed but the app gate not yet: keeps waiting, no redirect, then goes once it reads it", async () => {
    latest = TRIAL; gate = { gate: "subscription_required", trial_ends_at: null };
    await mount();
    await settle(7_000);
    expect(navigations).toEqual([]);
    expect(document.body.textContent).toContain("billingCheckout.return.trialRedirecting");
    const before = gateReads;
    gate = TRIAL_GATE;
    await settle(4_000);
    expect(gateReads).toBeGreaterThan(before);
    expect(navigations).toEqual(["/onboarding"]);
  });

  it("gate unreadable (connection failure): no redirect, fallback confirmation with its button", async () => {
    latest = TRIAL; gate = "error";
    await mount();
    expect(navigations).toEqual([]);
    expect(document.body.textContent).toContain("billingCheckout.return.trialTitle");
    expect(document.body.querySelector("a")?.getAttribute("href")).toBe("/");
  });
});

describe("checkout return — everything else unchanged", () => {
  it("awaiting confirmation: processing, no access granted, no redirect", async () => {
    await mount();
    await settle(7_000);
    expect(navigations).toEqual([]);
    expect(document.body.textContent).toContain("billingCheckout.return.processingTitle");
  });

  it("paid subscription (renewal/reactivation): keeps its own confirmation, no questionnaire", async () => {
    latest = { status: "active", dev_mode: false }; access = { source: "paid", has_access: true }; gate = { gate: "ok", trial_ends_at: null };
    await mount();
    expect(navigations).toEqual([]);
    expect(document.body.textContent).toContain("billingCheckout.return.confirmedTitle");
  });
});
