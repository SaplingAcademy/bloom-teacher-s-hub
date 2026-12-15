// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  error: null as unknown,
  filters: [] as [string, unknown][],
  plan: { plan: "free" as "free" | "pro" | null, isSuperAdmin: false, isLoading: false },
  pathname: "/",
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = (col: string, value: unknown) => (m.filters.push([col, value]), chain);
      chain.order = () => chain;
      chain.limit = () => chain;
      chain.maybeSingle = async () => ({ data: m.row, error: m.error });
      return chain;
    },
  },
}));
vi.mock("@/hooks/use-plan", () => ({ usePlan: () => m.plan }));
vi.mock("@tanstack/react-router", () => ({ useLocation: () => ({ pathname: m.pathname }) }));
vi.mock("@/hooks/use-language", async () => {
  const { t } = await import("../src/lib/i18n");
  return { useLanguage: () => ({ t: (k: string) => t(k, "pt"), lang: "pt" }) };
});

import { TrialWelcomeModal } from "../src/components/bloom/billing/TrialWelcomeModal";
import {
  shouldShowTrialWelcome,
  TRIAL_WELCOME_STORAGE_BASE,
} from "../src/lib/billing/trial-welcome";

const NOW = new Date("2027-01-01T12:00:00Z");
const trial = (over: Record<string, unknown> = {}) => ({
  id: "sub-1",
  status: "trialing",
  devMode: false,
  trialEndsAt: "2027-01-05T12:00:00Z",
  ...over,
});
const base = { plan: "free" as const, isSuperAdmin: false, seenTrialId: null, now: NOW };

describe("shouldShowTrialWelcome (pure)", () => {
  it("shows for a webhook-confirmed production trial not seen yet", () => {
    expect(shouldShowTrialWelcome({ ...base, trial: trial() })).toBe(true);
  });
  it("never for no trial, a pending checkout, sandbox, an ended trial or an already seen trial", () => {
    expect(shouldShowTrialWelcome({ ...base, trial: null })).toBe(false);
    expect(shouldShowTrialWelcome({ ...base, trial: trial({ status: "pending" }) })).toBe(false);
    expect(shouldShowTrialWelcome({ ...base, trial: trial({ devMode: true }) })).toBe(false);
    expect(
      shouldShowTrialWelcome({ ...base, trial: trial({ trialEndsAt: "2027-01-01T11:00:00Z" }) }),
    ).toBe(false);
    expect(shouldShowTrialWelcome({ ...base, trial: trial({ trialEndsAt: null }) })).toBe(false);
    expect(shouldShowTrialWelcome({ ...base, trial: trial(), seenTrialId: "sub-1" })).toBe(false);
    expect(
      shouldShowTrialWelcome({ ...base, trial: trial({ id: "sub-2" }), seenTrialId: "sub-1" }),
    ).toBe(true);
  });
  it("shows while the trial grants Pro; never for super_admin or a plan still loading", () => {
    // the confirmed trial itself unlocks Pro (manual/paying Pro never get a trial)
    expect(shouldShowTrialWelcome({ ...base, trial: trial(), plan: "pro" })).toBe(true);
    expect(shouldShowTrialWelcome({ ...base, trial: trial(), plan: null })).toBe(false);
    expect(shouldShowTrialWelcome({ ...base, trial: trial(), isSuperAdmin: true })).toBe(false);
  });
});

describe("TrialWelcomeModal", () => {
  let host: HTMLDivElement;
  let root: Root;
  const render = async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(TrialWelcomeModal, { teacherId: "t1" }),
        ),
      );
    });
    await act(async () => new Promise((r) => setTimeout(r, 0)));
  };
  const dialog = () => document.querySelector('[data-testid="trial-welcome"]');

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    localStorage.clear();
    m.row = {
      id: "sub-1",
      status: "trialing",
      dev_mode: false,
      trial_ends_at: "2027-01-05T12:00:00Z",
    };
    m.error = null;
    m.filters = [];
    m.plan = { plan: "free", isSuperAdmin: false, isLoading: false };
    m.pathname = "/";
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  it("reads only the own webhook-confirmed production trial and shows the copy once", async () => {
    await render();
    expect(m.filters).toEqual(
      expect.arrayContaining([
        ["teacher_id", "t1"],
        ["dev_mode", false],
        ["status", "trialing"],
      ]),
    );
    const text = (dialog()?.textContent ?? "").replace(/\s+/g, " ");
    expect(text).toContain("Vamos florescer seu negócio!");
    expect(text).toContain(
      "Vamos te ajudar a gerenciar todo o seu negócio em um só lugar. Explore a Bloom pra organizar sua rotina com tranquilidade.",
    );
    expect(text).not.toContain("Nenhuma cobrança será feita hoje");
    // the lily asset replaces the old icon; order: image, title, main text, CTA, billing note
    const image = dialog()!.querySelector<HTMLImageElement>('[data-testid="trial-welcome-image"]')!;
    expect(image.getAttribute("src")).toBe("/billing/trial-welcome-lily.webp");
    expect(image.getAttribute("alt")).toBe("Lírio da Bloom");
    const billing = dialog()!.querySelector('[data-testid="trial-welcome-billing"]')!;
    expect(billing.textContent?.replace(/\s+/g, " ")).toMatch(
      /^Após os 4 dias, sua assinatura será de R\$\s89,00\/mês, a menos que você decida cancelar antes\.$/,
    );
    const cta = [...dialog()!.querySelectorAll("button")].find((b) => b.textContent === "Começar agora!")!;
    expect(cta.compareDocumentPosition(billing) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(localStorage.getItem(`${TRIAL_WELCOME_STORAGE_BASE}:t1`)).toBe("sub-1");

    const button = [...document.querySelectorAll("button")].find(
      (b) => b.textContent === "Começar agora!",
    )!;
    await act(async () => button.click());
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(dialog()).toBeNull();

    // refresh: same trial is not shown again
    act(() => root.unmount());
    root = createRoot(host);
    await render();
    expect(dialog()).toBeNull();
  });

  it("does not show without a confirmed trial, for super_admin, or on the subscription pages", async () => {
    m.row = null; // only the checkout return, no trial_started yet
    await render();
    expect(dialog()).toBeNull();

    act(() => root.unmount());
    root = createRoot(host);
    m.row = {
      id: "sub-1",
      status: "trialing",
      dev_mode: false,
      trial_ends_at: "2027-01-05T12:00:00Z",
    };
    m.plan = { plan: "pro", isSuperAdmin: true, isLoading: false };
    await render();
    expect(dialog()).toBeNull();

    act(() => root.unmount());
    root = createRoot(host);
    m.plan = { plan: "free", isSuperAdmin: false, isLoading: false };
    m.pathname = "/assinatura/retorno";
    await render();
    expect(dialog()).toBeNull();
    expect(localStorage.getItem(`${TRIAL_WELCOME_STORAGE_BASE}:t1`)).toBeNull();
  });

  it("stays hidden when the trial read fails", async () => {
    m.error = { code: "42703", message: "column does not exist" };
    await render();
    expect(dialog()).toBeNull();
  });
});
