// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  dismissedAt: null as string | null,
  hasRow: true,
  missingColumn: false,
  tables: [] as string[],
  updates: [] as Record<string, unknown>[],
  navigate: vi.fn(),
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (table: string) => {
      m.tables.push(table);
      const missing = { code: "PGRST204", message: "Could not find the 'today_setup_hint_dismissed_at' column" };
      const chain: Record<string, unknown> = {};
      let update: Record<string, unknown> | null = null;
      chain.select = () => {
        if (!update) return chain;
        return (async () => {
          if (m.missingColumn) return { data: null, error: missing };
          m.updates.push(update!);
          if (!m.hasRow) return { data: [], error: null };
          m.dismissedAt = String(update!.today_setup_hint_dismissed_at);
          return { data: [{ teacher_id: "t1" }], error: null };
        })();
      };
      chain.update = (values: Record<string, unknown>) => ((update = values), chain);
      chain.eq = () => chain;
      chain.maybeSingle = async () =>
        m.missingColumn
          ? { data: null, error: missing }
          : { data: m.hasRow ? { today_setup_hint_dismissed_at: m.dismissedAt } : null, error: null };
      return chain;
    },
  },
}));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => m.navigate }));
vi.mock("@/hooks/use-language", async () => {
  const { t } = await import("../src/lib/i18n");
  return { useLanguage: () => ({ t: (k: string) => t(k, "pt"), lang: "pt" }) };
});

import { FinishSetupHint } from "../src/components/bloom/FinishSetupHint";
import { shouldShowSetupHint, SETUP_HINT_STORAGE_BASE } from "../src/lib/setup-hint";

describe("shouldShowSetupHint (pure)", () => {
  const base = { onboardingCompleted: false, onboardingStatus: null, dismissedInAccount: false, dismissedOnDevice: false };
  it("only while onboarding is pending or skipped, and not dismissed", () => {
    expect(shouldShowSetupHint(base)).toBe(true);
    expect(shouldShowSetupHint({ ...base, onboardingCompleted: true, onboardingStatus: "skipped" })).toBe(true);
    expect(shouldShowSetupHint({ ...base, onboardingCompleted: true, onboardingStatus: "completed" })).toBe(false);
    expect(shouldShowSetupHint({ ...base, dismissedOnDevice: true })).toBe(false);
    expect(shouldShowSetupHint({ ...base, dismissedInAccount: true })).toBe(false);
    // account state not read yet (or read failed): never flash it
    expect(shouldShowSetupHint({ ...base, dismissedInAccount: undefined })).toBe(false);
  });
});

describe("FinishSetupHint", () => {
  let host: HTMLDivElement;
  let root: Root;
  let props = { onboardingCompleted: false as boolean | null, onboardingStatus: null as string | null };
  const render = async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    root = createRoot(host);
    await act(async () => {
      root.render(createElement(QueryClientProvider, { client }, createElement(FinishSetupHint, { teacherId: "t1", ...props })));
    });
    await act(async () => new Promise((r) => setTimeout(r, 0)));
  };
  const rerender = async () => {
    act(() => root.unmount());
    await render();
  };
  const hint = () => host.querySelector('[data-testid="finish-setup-hint"]');
  const dismissButton = () => host.querySelector<HTMLButtonElement>('button[aria-label="Dispensar aviso"]')!;

  beforeEach(() => {
    localStorage.clear();
    Object.assign(m, { dismissedAt: null, hasRow: true, missingColumn: false, tables: [], updates: [] });
    m.navigate.mockReset();
    props = { onboardingCompleted: false, onboardingStatus: null };
    host = document.createElement("div");
    document.body.appendChild(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("shows the short text with the CTA to the existing onboarding and a dismiss button", async () => {
    await render();
    expect(hint()?.textContent).toContain("Termine de personalizar sua Bloom");
    expect(hint()?.className).toContain("rounded-lg");
    expect(hint()?.className).not.toContain("rounded-full");
    const cta = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Continuar"))!;
    await act(async () => cta.click());
    expect(m.navigate).toHaveBeenCalledWith({ to: "/onboarding" });
    expect(dismissButton()).toBeTruthy();
  });

  it("X hides it for good: refresh, signing in again (browser data purged) and other devices", async () => {
    await render();
    await act(async () => dismissButton().click());
    expect(hint()).toBeNull();
    expect(m.updates).toHaveLength(1);
    expect(m.dismissedAt).not.toBeNull();
    expect(localStorage.getItem(`${SETUP_HINT_STORAGE_BASE}:t1`)).toBe("1");
    // dismissing never touches onboarding or profiles
    expect(m.tables.every((t) => t === "settings")).toBe(true);

    await rerender(); // refresh
    expect(hint()).toBeNull();
    localStorage.clear(); // logout purge / another device
    await rerender();
    expect(hint()).toBeNull();
  });

  it("never shown once onboarding is completed (and nothing is read)", async () => {
    props = { onboardingCompleted: true, onboardingStatus: "completed" };
    await render();
    expect(hint()).toBeNull();
    expect(m.tables).toEqual([]);
  });

  it("without the column (migration not applied) it still shows and remembers the X on this account's browser", async () => {
    m.missingColumn = true;
    await render();
    expect(hint()).not.toBeNull();
    await act(async () => dismissButton().click());
    expect(hint()).toBeNull();
    await rerender();
    expect(hint()).toBeNull();
  });
});
