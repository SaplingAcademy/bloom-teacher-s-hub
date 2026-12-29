// @vitest-environment happy-dom
import { act, createElement, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Teacher already past the paywall (confirmed trial): the questionnaire is open.
vi.mock("@/hooks/use-access-gate", () => ({ useAccessGate: () => ({ isPending: false, isError: false, data: { gate: "trial", trialEndsAt: null } }) }));
vi.mock("@/hooks/use-language", () => ({ useLanguage: () => ({ t: (key: string) => key, lang: "pt", setLang: vi.fn() }) }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "t1", email: "t@x.com" }, session: { user: { id: "t1" } }, loading: false, error: null,
  profile: { id: "t1", onboarding_completed: false, onboarding_status: "in_progress" }, signOut: vi.fn(), updateProfileState: vi.fn() }) }));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: async () => ({ data: { required: false, accepted: true }, error: null }), from: () => {
  const chain: Record<string, unknown> = {};
  for (const op of ["select", "eq", "order", "limit"]) chain[op] = () => chain;
  chain.maybeSingle = async () => ({ data: null, error: null });
  chain.upsert = () => Promise.resolve({ error: null });
  return chain;
} } }));
import { Route } from "../src/routes/onboarding";
import { getUserItem, setUserItem } from "../src/lib/user-storage";

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
let root: Root | undefined;
beforeEach(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); document.body.innerHTML = ""; localStorage.clear(); });
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = undefined; });

describe("onboarding step 5 — Finanças", () => {
  it("no longer asks the monthly expense, keeps the monthly goal and hourly-rate questions", async () => {
    setUserItem("bloom.onboarding.step", "5", "t1");
    // A draft from before the change (with an expense value) still loads without errors.
    setUserItem("bloom.onboarding.draft", JSON.stringify({ monthlyGoal: "8000", monthlyExpense: "1500" }), "t1");
    const Page = Route.options.component as () => JSX.Element;
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root!.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Suspense, { fallback: null }, createElement(Page)))));
    for (let i = 0; i < 20 && !document.body.textContent?.includes("onboardingUi.step5Finances"); i++) await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    // One question per screen: the monthly goal first, the hourly rate on the next screen.
    let text = document.querySelector("main")!.textContent!;
    expect(text).toContain("onboardingUi.whatIsYourMonthlyIncome");
    expect(text).not.toContain("onboardingUi.doYouKnowYourHourly");
    expect(text).not.toMatch(/approximatelyHowMuchDoYou|donTWorryIfYou/);
    expect(document.querySelector('input[placeholder="onboardingUi.optionalAmountPh"]')).toBeNull();
    // the old "8000" draft is shown in the money format, same value
    expect((document.querySelector('input[placeholder="12.000"]') as HTMLInputElement).value).toBe("8.000,00");
    const next = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("onboardingUi.continue"))!;
    await act(async () => next.click());
    text = document.querySelector("main")!.textContent!;
    expect(text).toContain("onboardingUi.doYouKnowYourHourly");
    expect(text).not.toContain("onboardingUi.whatIsYourMonthlyIncome");
  });

  it("monthly goal: pt-BR money mask, invalid typing/paste refused, R$ 9.999.999,99 cap, skippable", async () => {
    setUserItem("bloom.onboarding.step", "5", "t1");
    setUserItem("bloom.onboarding.draft", JSON.stringify({ preferredName: "Bia" }), "t1");
    const Page = Route.options.component as () => JSX.Element;
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root!.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Suspense, { fallback: null }, createElement(Page)))));
    for (let i = 0; i < 20 && !document.querySelector('input[placeholder="12.000"]'); i++) await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    const input = () => document.querySelector('input[placeholder="12.000"]') as HTMLInputElement;
    const type = async (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), value);
      input().dispatchEvent(new Event("input", { bubbles: true }));
    });
    const paste = async (text: string) => act(async () => {
      const ev = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(ev, "clipboardData", { value: { getData: () => text } });
      input().dispatchEvent(ev);
    });
    const blur = async () => act(async () => { input().focus(); input().blur(); });
    const saved = () => JSON.parse(getUserItem("bloom.onboarding.draft", "t1") ?? "{}").monthlyGoal;
    const next = () => [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("onboardingUi.continue"))!;
    // same layout: the R$ prefix and the big input stay
    expect(input().className).toContain("h-14");
    expect(input().getAttribute("inputmode")).toBe("decimal");

    await type("10000");
    expect(input().value).toBe("10.000");
    await blur();
    expect(input().value).toBe("10.000,00");
    await type("10.000,00a-");
    expect(input().value).toBe("10.000,00"); // letters and minus dropped
    await type("10.000,005");
    expect(input().value).toBe("10.000,00"); // at most 2 decimals
    await type("99.999.999");
    expect(input().value).toBe("10.000,00"); // above the cap: the edit is refused
    await paste("abc-12");
    expect(input().value).toBe("10.000,00"); // invalid paste refused
    await paste("-500");
    expect(input().value).toBe("10.000,00"); // never turns into 500
    await paste("R$ 9.999.999,99");
    expect(input().value).toBe("9.999.999,99");
    await paste("10.000.000,00");
    expect(input().value).toBe("9.999.999,99");

    // a value below R$ 1,00 blocks Continue with an accessible error
    await type("0,5");
    await act(async () => next().click());
    expect(document.body.textContent).toContain("onboardingUi.monthlyGoalInvalid");
    expect(input().getAttribute("aria-invalid")).toBe("true");
    expect(document.querySelector("main")!.textContent).toContain("onboardingUi.whatIsYourMonthlyIncome");
    await type("0,99");
    await act(async () => next().click());
    expect(document.body.textContent).toContain("onboardingUi.monthlyGoalInvalid"); // refused, never rounded to 1,00
    expect(input().value).toBe("0,99");

    // empty = skipped: Continue goes on
    await type("");
    expect(document.body.textContent).not.toContain("onboardingUi.monthlyGoalInvalid");
    await act(async () => next().click());
    expect(document.querySelector("main")!.textContent).toContain("onboardingUi.doYouKnowYourHourly");
    expect(saved()).toBe("");
  });

  it("monthly goal: R$ 1,00 is the accepted minimum", async () => {
    setUserItem("bloom.onboarding.step", "5", "t1");
    setUserItem("bloom.onboarding.draft", JSON.stringify({ preferredName: "Bia", monthlyGoal: "1,00" }), "t1");
    const Page = Route.options.component as () => JSX.Element;
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root!.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Suspense, { fallback: null }, createElement(Page)))));
    for (let i = 0; i < 20 && !document.querySelector('input[placeholder="12.000"]'); i++) await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    expect((document.querySelector('input[placeholder="12.000"]') as HTMLInputElement).value).toBe("1,00");
    const next = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("onboardingUi.continue"))!;
    await act(async () => next.click());
    expect(document.body.textContent).not.toContain("onboardingUi.monthlyGoalInvalid");
    expect(document.querySelector("main")!.textContent).toContain("onboardingUi.doYouKnowYourHourly");
    expect(JSON.parse(getUserItem("bloom.onboarding.draft", "t1") ?? "{}").monthlyGoal).toBe("1,00");
  });
});
