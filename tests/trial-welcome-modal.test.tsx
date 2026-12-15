// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  error: null as unknown,
  filters: [] as [string, unknown][],
  // settings (persistent once-per-account record)
  seenAt: null as string | null,
  hasSettings: true,
  claimError: null as unknown,
  claimGate: null as Promise<void> | null,
  claims: 0,
  updates: [] as Record<string, unknown>[],
  plan: { plan: "free" as "free" | "pro" | null, isSuperAdmin: false, isLoading: false },
  pathname: "/",
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      let update: Record<string, unknown> | null = null;
      let onlyUnseen = false;
      chain.select = () => {
        if (!update) return chain;
        // UPDATE settings … WHERE trial_welcome_seen_at IS NULL RETURNING teacher_id
        return (async () => {
          m.claims += 1;
          if (m.claimGate) await m.claimGate;
          if (m.claimError) return { data: null, error: m.claimError };
          m.updates.push(update!);
          if (!m.hasSettings || (onlyUnseen && m.seenAt !== null)) return { data: [], error: null };
          m.seenAt = String(update!.trial_welcome_seen_at);
          return { data: [{ teacher_id: "t1" }], error: null };
        })();
      };
      chain.update = (values: Record<string, unknown>) => ((update = values), chain);
      chain.is = (col: string, value: unknown) => ((onlyUnseen = col === "trial_welcome_seen_at" && value === null), chain);
      chain.eq = (col: string, value: unknown) => (table === "billing_subscriptions" && m.filters.push([col, value]), chain);
      chain.order = () => chain;
      chain.limit = () => chain;
      chain.maybeSingle = async () =>
        table === "settings"
          ? { data: m.hasSettings ? { teacher_id: "t1" } : null, error: null }
          : { data: m.row, error: m.error };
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
    m.seenAt = null;
    m.hasSettings = true;
    m.claimError = null;
    m.claimGate = null;
    m.claims = 0;
    m.updates = [];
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
    expect(text).toContain("Seu espaço para florescer começa agora! 🌱");
    expect(text).toContain("Você tem 4 dias gratuitos para conhecer a Bloom");
    expect(text).toContain("todos os recursos do Bloom Pro ficam liberados para você");
    expect(text).toMatch(
      /Nenhuma cobrança será feita hoje\. Após os 4 dias, sua assinatura será de R\$\s89,00\/mês/,
    );
    expect(localStorage.getItem(`${TRIAL_WELCOME_STORAGE_BASE}:t1`)).toBe("sub-1");

    const button = [...document.querySelectorAll("button")].find(
      (b) => b.textContent === "Começar a explorar a Bloom",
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

  const rerender = async () => {
    act(() => root.unmount());
    root = createRoot(host);
    await render();
  };
  const trialRow = (startedAt: string, endsAt = "2027-01-05T12:00:00Z") => ({
    id: "sub-1", status: "trialing", dev_mode: false, trial_ends_at: endsAt, created_at: startedAt,
  });

  it("new account (Google or e-mail): shows once on the first trial day and records it in the account", async () => {
    m.row = trialRow("2027-01-01T11:30:00Z");
    await render();
    expect(dialog()).not.toBeNull();
    expect(m.updates).toHaveLength(1);
    expect(m.seenAt).not.toBeNull();
  });

  it("existing account in later trial days never sees it, whatever the sign-in route (Criar conta / Entrar)", async () => {
    // Day 4 of 4, browser storage purged by logout: same result for signup or login with Google.
    m.row = trialRow("2026-12-29T12:00:00Z", "2027-01-02T12:00:00Z");
    await render();
    expect(dialog()).toBeNull();
    expect(m.claims).toBe(0);
    // Last minutes of the trial, no created_at: start falls back to trial_ends_at − 4 days.
    m.row = { id: "sub-1", status: "trialing", dev_mode: false, trial_ends_at: "2027-01-01T12:05:00Z" };
    await rerender();
    expect(dialog()).toBeNull();
    expect(m.claims).toBe(0);
  });

  it("Pro ativa or no trialing row: never shown", async () => {
    m.row = null;
    m.plan = { plan: "pro", isSuperAdmin: false, isLoading: false };
    await render();
    expect(dialog()).toBeNull();
    expect(m.claims).toBe(0);
  });

  it("logout/login, another device or a cleared browser on the first day: the account record wins", async () => {
    m.row = trialRow("2027-01-01T11:00:00Z");
    await render();
    expect(dialog()).not.toBeNull();
    // logout purges Bloom keys; another device has none
    localStorage.clear();
    await rerender();
    expect(dialog()).toBeNull();
    expect(m.claims).toBe(2);
    expect(m.updates).toHaveLength(2); // second UPDATE matched nothing (already seen)
    // page refresh keeps it closed too
    await rerender();
    expect(dialog()).toBeNull();
  });

  it("never opens before the account check finishes, and stays closed when it fails", async () => {
    m.row = trialRow("2027-01-01T11:00:00Z");
    let release!: () => void;
    m.claimGate = new Promise<void>((r) => (release = r));
    await render();
    expect(m.claims).toBe(1);
    expect(dialog()).toBeNull();
    await act(async () => { release(); await new Promise((r) => setTimeout(r, 0)); });
    expect(dialog()).not.toBeNull();

    localStorage.clear();
    m.seenAt = null;
    m.claimGate = null;
    m.claimError = { code: "42501", message: "permission denied" };
    await rerender();
    expect(dialog()).toBeNull();
    expect(localStorage.getItem(`${TRIAL_WELCOME_STORAGE_BASE}:t1`)).toBeNull();
  });

  it("without the column (migration not applied) or a settings row, falls back to the first-day window + device", async () => {
    m.row = trialRow("2027-01-01T11:00:00Z");
    m.claimError = { code: "PGRST204", message: "Could not find the 'trial_welcome_seen_at' column" };
    await render();
    expect(dialog()).not.toBeNull();
    await rerender();
    expect(dialog()).toBeNull();

    localStorage.clear();
    m.claimError = null;
    m.hasSettings = false;
    await rerender();
    expect(dialog()).not.toBeNull();
  });
});
