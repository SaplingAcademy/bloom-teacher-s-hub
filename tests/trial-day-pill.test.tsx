// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  tables: {} as Record<string, { data: unknown; error: unknown }>,
  trialDays: { data: 4 as unknown, error: null as unknown },
  filters: [] as [string, string, unknown][],
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = (col: string, value: unknown) => (m.filters.push([table, col, value]), chain);
      chain.order = () => chain;
      chain.limit = () => chain;
      chain.maybeSingle = async () => m.tables[table] ?? { data: null, error: null };
      return chain;
    },
    rpc: async (fn: string) =>
      fn === "billing_trial_days" ? m.trialDays : { data: null, error: { message: "unexpected" } },
  },
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "teacher-1" } }) }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...rest }: { to: string; children: unknown }) =>
    createElement("a", { href: to, ...rest }, children as never),
}));
vi.mock("@/hooks/use-language", async () => {
  const { t } = await import("../src/lib/i18n");
  return { useLanguage: () => ({ t: (k: string) => t(k, "pt"), lang: "pt" }) };
});

import { TrialDayPill } from "../src/components/bloom/billing/TrialDayPill";
import {
  trialDayIndicator,
  type TrialIndicatorSource,
} from "../src/lib/billing/trial-indicator";

const H = 3_600_000;
const END = Date.parse("2027-01-05T15:30:00Z"); // trial confirmed 2027-01-01T15:30Z, 4 days
const START = END - 96 * H;
const source = (over: Partial<TrialIndicatorSource> = {}): TrialIndicatorSource => ({
  status: "trialing",
  devMode: false,
  trialEndsAt: new Date(END).toISOString(),
  activatedAt: null,
  trialDays: 4,
  accessSource: "paid",
  isSuperAdmin: false,
  ...over,
});
const at = (ms: number) => new Date(ms);

describe("trialDayIndicator (pure)", () => {
  it("first day: 1/4 from the confirmed start until 24 h later", () => {
    expect(trialDayIndicator(source(), at(START))).toMatchObject({ day: 1, total: 4 });
    expect(trialDayIndicator(source(), at(START + 24 * H - 1))).toMatchObject({ day: 1 });
  });
  it("second, third and fourth day at each real 24-hour boundary", () => {
    expect(trialDayIndicator(source(), at(START + 24 * H))).toMatchObject({ day: 2 });
    expect(trialDayIndicator(source(), at(START + 48 * H + 1))).toMatchObject({ day: 3 });
    expect(trialDayIndicator(source(), at(START + 72 * H))).toMatchObject({ day: 4 });
    expect(trialDayIndicator(source(), at(END - 1))).toMatchObject({ day: 4, total: 4 });
  });
  it("never shows 5/4: hidden from the end instant on", () => {
    expect(trialDayIndicator(source(), at(END))).toBeNull();
    expect(trialDayIndicator(source(), at(END + 30 * H))).toBeNull();
  });
  it("tells the component when to refresh (next boundary, or the end)", () => {
    expect(trialDayIndicator(source(), at(START + H))?.nextChangeAt).toBe(START + 24 * H);
    expect(trialDayIndicator(source(), at(START + 80 * H))?.nextChangeAt).toBe(END);
  });
  it("uses absolute instants, so the device timezone never shifts the day", () => {
    const utc = trialDayIndicator(source({ trialEndsAt: "2027-01-05T15:30:00Z" }), at(START + 30 * H));
    const brt = trialDayIndicator(source({ trialEndsAt: "2027-01-05T12:30:00-03:00" }), at(START + 30 * H));
    expect(utc).toEqual(brt);
    expect(utc?.day).toBe(2);
  });
  it("hidden for paid subscriptions, manual Pro, super_admin, sandbox and other statuses", () => {
    const mid = at(START + 30 * H);
    expect(trialDayIndicator(source({ activatedAt: "2027-01-02T00:00:00Z" }), mid)).toBeNull();
    expect(trialDayIndicator(source({ status: "active" }), mid)).toBeNull();
    expect(trialDayIndicator(source({ status: "cancelled" }), mid)).toBeNull();
    expect(trialDayIndicator(source({ accessSource: "manual" }), mid)).toBeNull();
    expect(trialDayIndicator(source({ isSuperAdmin: true }), mid)).toBeNull();
    expect(trialDayIndicator(source({ devMode: true }), mid)).toBeNull();
    expect(trialDayIndicator(source({ devMode: null }), mid)).toBeNull();
  });
  it("hidden without a subscription or without reliable dates", () => {
    const mid = at(START + 30 * H);
    expect(trialDayIndicator(null, mid)).toBeNull();
    expect(trialDayIndicator(source({ trialEndsAt: null }), mid)).toBeNull();
    expect(trialDayIndicator(source({ trialEndsAt: "amanhã" }), mid)).toBeNull();
    expect(trialDayIndicator(source({ trialDays: null }), mid)).toBeNull();
    expect(trialDayIndicator(source({ trialDays: 0 }), mid)).toBeNull();
    expect(trialDayIndicator(source({ trialDays: 2.5 }), mid)).toBeNull();
  });
  it("trial end later than start + 4 days (AbacatePay end-of-day): 1/4 on the first day, never 5/4", () => {
    // the bug behind "5 dia(s) restante(s)": end 4 days + 14 h after the checkout that started it
    const late = source({ startedAt: new Date(START).toISOString(), trialEndsAt: new Date(END + 14 * H).toISOString() });
    expect(trialDayIndicator(late, at(START + H))).toMatchObject({ day: 1, total: 4 });
    expect(trialDayIndicator(late, at(START + 25 * H))).toMatchObject({ day: 2 });
    expect(trialDayIndicator(late, at(START + 73 * H))).toMatchObject({ day: 4 });
    // the last day lasts until the real end, then the pill disappears
    expect(trialDayIndicator(late, at(END + 13 * H))).toMatchObject({ day: 4, nextChangeAt: END + 14 * H });
    expect(trialDayIndicator(late, at(END + 14 * H))).toBeNull();
    // without the start, the end-anchored start lies in the future: still day 1, never hidden
    const noStart = source({ trialEndsAt: new Date(END + 14 * H).toISOString() });
    expect(trialDayIndicator(noStart, at(START + H))).toMatchObject({ day: 1 });
    expect(trialDayIndicator(source(), at(START - 1))).toMatchObject({ day: 1 });
  });
  it("a recorded start after the end is ignored (end − length is used)", () => {
    const odd = source({ startedAt: new Date(END + H).toISOString() });
    expect(trialDayIndicator(odd, at(START + 30 * H))).toMatchObject({ day: 2 });
  });
  it("never reads the account creation date", () => {
    const lib = readFileSync("src/lib/billing/trial-indicator.ts", "utf8");
    expect(lib).not.toMatch(/from\("profiles"\)|auth\.users|user\.created_at/);
    expect(lib).toMatch(/billing_trial_days/);
  });
});

describe("TrialDayPill in the header", () => {
  let host: HTMLDivElement;
  let root: Root;
  const render = async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(TrialDayPill))));
    for (let i = 0; i < 5; i++) await act(async () => await new Promise((r) => setTimeout(r, 0)));
  };
  const trialRow = (over: Record<string, unknown> = {}) => ({
    data: {
      status: "trialing",
      dev_mode: false,
      trial_ends_at: new Date(END).toISOString(),
      activated_at: null,
      ...over,
    },
    error: null,
  });

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(START + 30 * H); // day 2
    m.filters = [];
    m.trialDays = { data: 4, error: null };
    m.tables = {
      billing_subscriptions: trialRow(),
      teacher_subscriptions: { data: { access_source: "paid" }, error: null },
      user_roles: { data: null, error: null },
    };
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  const pill = () => host.querySelector('[data-testid="trial-day-pill"]');

  it("shows the current day and links to the subscription page", async () => {
    await render();
    expect(pill()?.getAttribute("href")).toBe("/assinatura");
    expect(pill()?.textContent).toContain("Teste grátis");
    expect(pill()?.textContent).toContain("2/4");
    expect(pill()?.getAttribute("aria-label")).toBe("Teste grátis: dia 2 de 4. Ver assinatura");
    // no decorative dot before the text (only the text spans remain)
    expect(pill()?.querySelector(".rounded-full")).toBeNull();
    expect(pill()?.firstElementChild?.textContent?.trim()).toBe("Teste grátis");
    // only the teacher's own confirmed production trial is read
    expect(m.filters).toEqual(
      expect.arrayContaining([
        ["billing_subscriptions", "teacher_id", "teacher-1"],
        ["billing_subscriptions", "dev_mode", false],
        ["billing_subscriptions", "status", "trialing"],
      ]),
    );
  });

  it("shows 1/4, 3/4 and 4/4 on the matching days", async () => {
    for (const [hours, text] of [[1, "1/4"], [50, "3/4"], [95, "4/4"]] as const) {
      vi.setSystemTime(START + hours * H);
      await render();
      expect(pill()?.textContent).toContain(text);
      act(() => root.unmount());
      host.remove();
    }
    await render(); // afterEach cleanup
  });

  it("uses the row's real start and end (created_at / trial_ends_at), first and last day", async () => {
    m.tables.billing_subscriptions = trialRow({
      created_at: new Date(START).toISOString(),
      trial_ends_at: new Date(END + 14 * H).toISOString(),
    });
    vi.setSystemTime(START + 2 * H);
    await render();
    expect(pill()?.textContent).toContain("1/4");
    act(() => root.unmount());
    host.remove();
    vi.setSystemTime(END + 10 * H);
    await render();
    expect(pill()?.textContent).toContain("4/4");
  });

  it("is absent after the trial expires", async () => {
    vi.setSystemTime(END + H);
    await render();
    expect(pill()).toBeNull();
  });

  it("is absent for a paid subscription", async () => {
    m.tables.billing_subscriptions = trialRow({ activated_at: "2027-01-02T00:00:00Z" });
    await render();
    expect(pill()).toBeNull();
  });

  it("is absent for manually granted Pro", async () => {
    m.tables.teacher_subscriptions = { data: { access_source: "manual" }, error: null };
    await render();
    expect(pill()).toBeNull();
  });

  it("is absent without a subscription", async () => {
    m.tables.billing_subscriptions = { data: null, error: null };
    await render();
    expect(pill()).toBeNull();
  });

  it("is absent while the dates cannot be confirmed (read errors)", async () => {
    m.trialDays = { data: null, error: { message: "boom" } };
    await render();
    expect(pill()).toBeNull();
  });
});
