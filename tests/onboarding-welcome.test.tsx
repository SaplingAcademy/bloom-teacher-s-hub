// @vitest-environment happy-dom
import { act, createElement, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ upsert: vi.fn(), navigate: vi.fn() }));
vi.mock("@tanstack/react-router", async (original) => ({ ...(await original<object>()), useNavigate: () => m.navigate }));
// Teacher already past the paywall (confirmed trial): the questionnaire is open.
const accessGate = vi.hoisted(() => ({ value: { isPending: false, isError: false, data: { gate: "trial" as string, trialEndsAt: null } } }));
vi.mock("@/hooks/use-access-gate", () => ({ useAccessGate: () => accessGate.value }));
vi.mock("@/hooks/use-language", () => ({ useLanguage: () => ({ t: (key: string) => key, lang: "pt", setLang: vi.fn() }) }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "t1", email: "t@x.com" }, session: { user: { id: "t1" } }, loading: false, error: null,
  profile: { id: "t1", onboarding_completed: false, onboarding_status: "not_started" }, signOut: vi.fn(), updateProfileState: vi.fn() }) }));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: async () => ({ data: { required: false, accepted: true }, error: null }), from: () => {
  const chain: Record<string, unknown> = {};
  for (const op of ["select", "eq", "order", "limit"]) chain[op] = () => chain;
  chain.maybeSingle = async () => ({ data: null, error: null });
  chain.upsert = (...args: unknown[]) => { m.upsert(...args); return Promise.resolve({ error: null }); };
  return chain;
} } }));
import { Route } from "../src/routes/onboarding";

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
let root: Root | undefined;
beforeEach(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); document.body.innerHTML = ""; localStorage.clear(); m.upsert.mockReset(); m.navigate.mockReset(); accessGate.value = { isPending: false, isError: false, data: { gate: "trial", trialEndsAt: null } }; });
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = undefined; });

async function mount() {
  const Page = Route.options.component as () => JSX.Element;
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Suspense, { fallback: null }, createElement(Page)))));
  for (let i = 0; i < 20 && !document.querySelector('[data-testid="onboarding-welcome"]'); i++) await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
}

describe("onboarding welcome (after the Diagnóstico Inicial)", () => {
  it("shows only the new title, one short sentence and the button", async () => {
    await mount();
    const welcome = document.querySelector('[data-testid="onboarding-welcome"]')!;
    expect(welcome.querySelector("h1")!.textContent).toBe("onboardingUi.welcomeTitle");
    expect([...welcome.querySelectorAll("p")].map((p) => p.textContent)).toEqual(["onboardingUi.welcomeSubtitle"]);
    expect(welcome.textContent).not.toMatch(/itWillBeQuick|nextStepsSimpleQuestions|donTWorryYouCan|welcomeToBloom|🌱/);
    expect(welcome.querySelectorAll("button")).toHaveLength(1);
    expect(welcome.querySelector("button")!.textContent).toContain("onboardingUi.customizeMyBloom");
  });
  it("the button still starts step 1 and saves progress as before", async () => {
    await mount();
    await act(async () => (document.querySelector('[data-testid="onboarding-welcome"] button') as HTMLButtonElement).click());
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(document.querySelector('[data-testid="onboarding-welcome"]')).toBeNull();
    expect(m.upsert).toHaveBeenCalled();
  });
  it("questions use the shared hierarchy: one title style, comfortable column, footer right after the content", async () => {
    await mount();
    // the welcome is a full-screen visual proposal; questions keep the shared column
    expect(document.querySelector("main")!.getAttribute("data-testid")).toBe("onboarding-welcome");
    await act(async () => (document.querySelector('[data-testid="onboarding-welcome"] button') as HTMLButtonElement).click());
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const main = document.querySelector("main")!;
    expect(main.className).toContain("max-w-[41rem]");
    // "Musgo imersivo": moss shell with the branch texture, the question inside a cream card
    expect(document.querySelector("[data-testid=onboarding-shell]")!.className).toContain("bg-[#2F4114]");
    expect(document.querySelector("[data-testid=onboarding-backdrop]")!.className).toContain("/landing/hero-branches.webp");
    expect(main.querySelector("[data-testid=onboarding-card]")!.className).toContain("bg-[#F8F5EC]");
    expect(main.querySelector("[data-testid=onboarding-card] label.block")).not.toBeNull();
    expect((document.querySelector("[data-testid=onboarding-progress] > div") as HTMLElement).className).toContain("bg-[#C9DD6A]");
    expect(main.className).not.toContain("justify-between");
    const label = main.querySelector("label.block")!;
    // Question titles use the landing title typeface (font-landing-display), same size and weight.
    expect(label.className).toContain("text-2xl sm:text-[1.75rem] font-extrabold font-landing-display text-stone-900");
  });
});

describe("onboarding welcome — Jardim imersivo (definitive)", () => {
  it("uses the botanical pattern under a dark-green veil with a frosted cream card, without URL variants", async () => {
    window.history.replaceState(null, "", "/onboarding?visual=3");
    await mount();
    const welcome = document.querySelector('[data-testid="onboarding-welcome"]')!;
    expect(welcome.hasAttribute("data-variant")).toBe(false);
    const art = welcome.querySelector<HTMLElement>('[aria-hidden="true"]')!;
    expect(art.style.backgroundImage).toContain("/billing/bloom-signature-pattern.webp");
    expect(welcome.innerHTML).toContain("from-[#163020]/70");
    expect(welcome.querySelector("h1")!.closest("div")!.className).toContain("bg-[#FAF7F2]/90");
    window.history.replaceState(null, "", "/");
  });
});

describe("onboarding — accounts that must subscribe first", () => {
  it("no confirmed trial yet: never shows the questionnaire and returns to the app (→ /assinatura)", async () => {
    accessGate.value = { isPending: false, isError: false, data: { gate: "subscription_required", trialEndsAt: null } };
    await mount();
    expect(document.querySelector('[data-testid="onboarding-welcome"]')).toBeNull();
    expect(m.navigate).toHaveBeenCalledWith({ to: "/", replace: true });
    expect(m.upsert).not.toHaveBeenCalled();
  });
  it("gate still loading: waits without showing it; read error keeps the questionnaire (previous behaviour)", async () => {
    accessGate.value = { isPending: true, isError: false, data: undefined as never };
    await mount();
    expect(document.querySelector('[data-testid="onboarding-welcome"]')).toBeNull();
    expect(m.navigate).not.toHaveBeenCalled();
    await act(async () => root!.unmount()); root = undefined;
    accessGate.value = { isPending: false, isError: true, data: undefined as never };
    await mount();
    expect(document.querySelector('[data-testid="onboarding-welcome"]')).not.toBeNull();
  });
});
