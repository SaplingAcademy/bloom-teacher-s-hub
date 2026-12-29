// @vitest-environment happy-dom
import { act, createElement, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls: { table: string; op: string; payload: unknown }[] = [];
// Teacher already past the paywall (confirmed trial): the questionnaire is open.
const accessGate = vi.hoisted(() => ({ value: { isPending: false, isError: false, data: { gate: "trial" as string, trialEndsAt: null } } }));
vi.mock("@/hooks/use-access-gate", () => ({ useAccessGate: () => accessGate.value }));
vi.mock("@/hooks/use-language", () => ({
  useLanguage: () => ({ t: (key: string) => (key === "onboardingUi.questionOf" ? "Pergunta {0} de {1}" : key), lang: "pt", setLang: vi.fn() }),
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "t1", email: "t@x.com" }, session: { user: { id: "t1" } }, loading: false, error: null,
  profile: { id: "t1", onboarding_completed: false, onboarding_status: "in_progress" }, signOut: vi.fn(), updateProfileState: vi.fn() }) }));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: async () => ({ data: { required: false, accepted: true }, error: null }), from: (table: string) => {
  const chain: Record<string, unknown> = {};
  for (const op of ["select", "eq", "order", "limit"]) chain[op] = () => chain;
  chain.maybeSingle = async () => ({ data: null, error: null });
  chain.upsert = (payload: unknown) => { calls.push({ table, op: "upsert", payload }); return Promise.resolve({ error: null }); };
  chain.update = (payload: unknown) => { calls.push({ table, op: "update", payload }); return chain; };
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null });
  return chain;
} } }));
vi.mock("@/lib/onboarding-initial-setup", () => ({ saveOnboardingInitialSetup: vi.fn(async () => ({ success: true })) }));
vi.mock("@/lib/availability-engine", async (orig) => ({
  ...(await orig<object>()),
  saveTeacherWorkingAvailability: vi.fn(async () => ({ success: true })),
  saveTeacherRestBlocks: vi.fn(async () => ({ success: true })),
}));
import { Route } from "../src/routes/onboarding";
import { getUserItem } from "../src/lib/user-storage";
import { ONBOARDING_QUESTIONS } from "../src/lib/onboarding-questions";

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
window.scrollTo = (() => {}) as never;
let root: Root | undefined;
beforeEach(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); document.body.innerHTML = ""; localStorage.clear(); calls.length = 0; });
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = undefined; });

const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
async function mount() {
  const Page = Route.options.component as () => JSX.Element;
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Suspense, { fallback: null }, createElement(Page)))));
  for (let i = 0; i < 20 && !document.querySelector("main"); i++) await tick();
  await tick();
}
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;
const click = async (label: string) => { await act(async () => button(label)!.click()); await tick(); };
const titles = () => document.querySelectorAll("main [class*='sm:text-[1.75rem]']");
// The visible "Pergunta N de M" became a thin progress bar; the count stays as its accessible name.
const progress = () => document.querySelector("[data-testid=onboarding-progress]");
const counter = () => progress()?.getAttribute("aria-label") ?? null;
const barWidth = () => (progress()?.firstElementChild as HTMLElement | null)?.style.width ?? null;
function typeInto(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
const draft = () => JSON.parse(getUserItem("bloom.onboarding.draft", "t1") ?? "{}");

describe("onboarding — one question per screen", () => {
  it("walks every question alone, with a real progress bar, back/forward, required name, multi-select, optional skip and completion", async () => {
    await mount();
    expect(document.querySelector("[data-testid=onboarding-welcome]")).not.toBeNull();
    expect(document.querySelector("[role=progressbar], .h-1.rounded-full")).toBeNull();
    await act(async () => (document.querySelector('[data-testid="onboarding-welcome"] button') as HTMLButtonElement).click());
    await tick();

    const total = ONBOARDING_QUESTIONS.length; // every working day selected by default → all visible
    expect(total).toBe(14); // pauses moved into the hours screen
    expect(counter()).toBe(`Pergunta 1 de ${total}`);
    expect(progress()!.getAttribute("role")).toBe("progressbar");
    expect(barWidth()).toBe(`${Math.round((1 / total) * 1000) / 10}%`);
    expect(document.body.textContent).not.toContain("Pergunta 1 de"); // no visible counter
    expect(document.body.textContent).not.toContain("onboardingUi.optional"); // no "Opcional" badges
    expect(titles()).toHaveLength(1);
    expect(button("onboardingUi.back")).toBeUndefined(); // first question: no back

    // required name blocks Continue
    await click("onboardingUi.continue");
    expect(counter()).toBe(`Pergunta 1 de ${total}`);
    expect(document.querySelector("#onboarding-name-error")).not.toBeNull();
    await act(async () => typeInto(document.querySelector("#onboarding-preferred-name")!, "Débora"));
    await click("onboardingUi.continue");
    expect(counter()).toBe(`Pergunta 2 de ${total}`);

    // multi-select: English (default) plus two more stay selected on the same screen
    const options = [...document.querySelectorAll("main .grid button")] as HTMLButtonElement[];
    await act(async () => { options[1].click(); });
    await act(async () => { options[2].click(); });
    await tick();
    const chosen = draft().languages as string[];
    expect(chosen).toHaveLength(3);

    // back keeps answers
    await click("onboardingUi.back");
    expect(counter()).toBe(`Pergunta 1 de ${total}`);
    expect((document.querySelector("#onboarding-preferred-name") as HTMLInputElement).value).toBe("Débora");
    await click("onboardingUi.continue");
    expect(draft().languages).toEqual(chosen);

    // each Next saves the exact screen on the server row (resume) without migrations
    const lastUpsert = calls.filter((c) => c.table === "onboarding" && c.op === "upsert").at(-1)!.payload as { answers: { current_question: string; current_step: number } };
    expect(lastUpsert.answers.current_question).toBe("languages");
    expect(lastUpsert.answers.current_step).toBe(1);

    for (let n = 2; n <= total; n++) {
      expect(counter()).toBe(`Pergunta ${n} de ${total}`);
      expect(titles()).toHaveLength(1);
      const id = ONBOARDING_QUESTIONS[n - 1];
      expect(document.body.textContent).not.toContain("onboardingUi.optional");
      if (id.id === "sameHours") {
        // required, nothing preselected: Continue is blocked until a choice is made
        expect(document.querySelector("main [aria-pressed=true]")).toBeNull();
        expect(button("onboardingUi.skipQuestion")).toBeUndefined();
        await click("onboardingUi.continue");
        expect(counter()).toBe(`Pergunta ${n} de ${total}`);
        expect(document.body.textContent).toContain("onboardingUi.sameHoursRequired");
        await click("onboardingUi.sameAvailabilityYes");
        await click("onboardingUi.continue");
        continue;
      }
      if (id.id === "hours") {
        // valid default hours → optional recurring pauses on the same screen, without a badge
        expect(document.body.textContent).toContain("onboardingUi.recurringBreaks");
        const start = document.querySelector('main input[type="time"]') as HTMLInputElement;
        await act(async () => typeInto(start, "23:00")); // start after end → pauses hidden
        await tick();
        expect(document.body.textContent).not.toContain("onboardingUi.recurringBreaks");
        await act(async () => typeInto(start, "08:00"));
        await tick();
        expect(document.body.textContent).toContain("onboardingUi.recurringBreaks");
      }
      if ("optional" in id && id.optional) {
        await click("onboardingUi.skipQuestion"); // optional question
      } else {
        expect(button("onboardingUi.skipQuestion")).toBeUndefined();
        await click("onboardingUi.continue");
      }
    }

    // summary, then completion as before
    expect(counter()).toBeNull();
    expect(button("onboardingUi.prepareMyBloom")).toBeDefined();
    await click("onboardingUi.prepareMyBloom");
    for (let i = 0; i < 20 && !document.body.textContent?.includes("onboardingUi.allSetYourBloomHas"); i++) await tick();
    expect(document.body.textContent).toContain("onboardingUi.allSetYourBloomHas");
    expect(calls.some((c) => c.table === "profiles" && c.op === "update" && (c.payload as { onboarding_completed?: boolean }).onboarding_completed === true)).toBe(true);
    expect(getUserItem("bloom.onboarding.question", "t1")).toBeNull();
  });

  it("resumes on the exact question after a reload, with the answers kept", async () => {
    await mount();
    await act(async () => (document.querySelector('[data-testid="onboarding-welcome"] button') as HTMLButtonElement).click());
    await tick();
    await act(async () => typeInto(document.querySelector("#onboarding-preferred-name")!, "Ana"));
    await click("onboardingUi.continue");
    await click("onboardingUi.continue");
    expect(counter()).toBe(`Pergunta 3 de ${ONBOARDING_QUESTIONS.length}`);
    expect(getUserItem("bloom.onboarding.question", "t1")).toBe("management");
    expect(getUserItem("bloom.onboarding.step", "t1")).toBe("1");

    await act(async () => root!.unmount());
    document.body.innerHTML = "";
    await mount(); // "reload"
    expect(counter()).toBe(`Pergunta 3 de ${ONBOARDING_QUESTIONS.length}`);
    await click("onboardingUi.back");
    await click("onboardingUi.back");
    expect((document.querySelector("#onboarding-preferred-name") as HTMLInputElement).value).toBe("Ana");
  });

  it("hides the hours questions when no working day is chosen, so the total shrinks", async () => {
    const { visibleQuestions } = await import("../src/lib/onboarding-questions");
    expect(visibleQuestions({ workingDays: [] } as never)).toHaveLength(ONBOARDING_QUESTIONS.length - 2);
  });

  it("'Outro' language becomes a tag and custom/Permuta payment methods are saved, never the 'Other' toggle", async () => {
    await mount();
    await act(async () => (document.querySelector('[data-testid="onboarding-welcome"] button') as HTMLButtonElement).click());
    await tick();
    await act(async () => typeInto(document.querySelector("#onboarding-preferred-name")!, "Bia"));
    await click("onboardingUi.continue");

    // languages: tooltip instead of help text; "Outro" needs the typed language
    expect(document.querySelector('main button[aria-label="onboardingUi.questionInfo"]')).not.toBeNull();
    await click("Outro");
    await click("onboardingUi.continue");
    expect(counter()).toBe(`Pergunta 2 de ${ONBOARDING_QUESTIONS.length}`);
    expect(document.querySelector("#onboarding-other-language")!.getAttribute("aria-invalid")).toBe("true");
    await act(async () => typeInto(document.querySelector("#onboarding-other-language")!, "  Libras "));
    await click("onboardingUi.continue");

    // walk to the payment question
    while (counter() && !document.body.textContent?.includes("onboardingUi.howDoYourStudentsUsually")) {
      if (button("onboardingUi.sameAvailabilityYes") && !document.querySelector("main [aria-pressed=true]")) await click("onboardingUi.sameAvailabilityYes");
      await click(button("onboardingUi.skipQuestion") ? "onboardingUi.skipQuestion" : "onboardingUi.continue");
    }
    await click("Permuta");
    await click("Outro");
    await click("onboardingUi.continue"); // "Outro" without a method: blocked
    expect(document.body.textContent).toContain("onboardingUi.otherPaymentRequired");
    await act(async () => typeInto(document.querySelector("#onboarding-other-payment")!, "Vale-presente"));
    await click("onboardingUi.continue"); // the typed method is added on Continue
    while (counter()) await click("onboardingUi.continue");

    await click("onboardingUi.prepareMyBloom");
    for (let i = 0; i < 20 && !document.body.textContent?.includes("onboardingUi.allSetYourBloomHas"); i++) await tick();
    const profile = calls.find((c) => c.table === "profiles" && c.op === "update" && (c.payload as { languages_taught?: string[] }).languages_taught)!;
    expect((profile.payload as { languages_taught: string[] }).languages_taught).toEqual(["English", "Libras"]);
    const settings = calls.find((c) => c.table === "settings" && c.op === "upsert")!.payload as { notification_preferences: { payment_methods: string[] } };
    expect(settings.notification_preferences.payment_methods).toEqual(["PIX", "Credit card", "Barter", "Vale-presente"]);
    const answers = (calls.filter((c) => c.table === "onboarding" && c.op === "upsert").at(-1)!.payload as { answers: { payment_methods: string[]; languages: string[] } }).answers;
    expect(answers.payment_methods).toEqual(["PIX", "Credit card", "Barter", "Vale-presente"]);
    expect(answers.languages).toEqual(["English", "Libras"]);
  });

  it("package card: name, soft type, lessons · length, price + installment suggestion, plain payment methods, edit/delete kept", async () => {
    const { ensureStorageOwner, setUserItem } = await import("../src/lib/user-storage");
    ensureStorageOwner("t1");
    setUserItem("bloom.onboarding.question", "packages", "t1");
    setUserItem("bloom.onboarding.step", "4", "t1");
    setUserItem("bloom.onboarding.draft", JSON.stringify({ preferredName: "Bia", paymentMethods: ["Pix", "Credit card"], packages: [
      { id: "p1", name: "Essencial", frequency: "total", billingModel: "installment_total", lessons: 8, duration: 60, price: 1200,
        defaultInstallmentCount: 3, method: "Pix|Credit card", contractDurationMonths: 2 },
    ] }), "t1");
    await mount();
    const card = document.querySelector('[data-testid="onboarding-package-card"]')!;
    const lines = [...card.querySelectorAll("p")].map((p) => p.textContent?.replace(/\s+/g, " ").trim());
    expect(lines[0]).toBe("Essencial");
    expect(lines[1]).toBe("Curso - valor total");
    expect(lines[2]).toBe("8 onboardingUi.lessons · onboardingUi.minutesPerLesson");
    expect(lines[3]).toMatch(/^R\$\s1\.200,00 onboardingUi\.installmentSuggestion$/);
    expect(lines[4]).toBe("Pix · Cartão de Crédito");
    // no badge or chip around the type or the payment methods
    const info = card.firstElementChild!;
    expect(info.querySelector("[class*='rounded'], [class*='bg-'], [class*='border']")).toBeNull();
    expect(card.querySelector('button[title="onboardingUi.editPackage"]')).not.toBeNull();
    expect(card.querySelector('button[title="onboardingUi.deletePackage"]')).not.toBeNull();
    // presentation only: the saved package is unchanged
    expect(draft().packages[0]).toMatchObject({ price: 1200, defaultInstallmentCount: 3, lessons: 8, duration: 60, method: "Pix|Credit card" });
  });
});
