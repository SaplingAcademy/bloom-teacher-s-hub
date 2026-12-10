// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...rest }: { to: string; children: unknown }) => createElement("a", { href: to, ...rest }, children as never),
}));
vi.mock("@/hooks/use-language", async () => {
  const { t } = await import("../src/lib/i18n");
  return { useLanguage: () => ({ t: (key: string) => t(key, "pt"), lang: "pt" }) };
});

import { LANDING_TASKS, estimateWeeklyMinutes, splitDuration, LANDING_DEFAULT_SELECTION, type LandingTaskId } from "../src/lib/landing-time-estimate";
import { LandingTimeHero } from "../src/components/landing/LandingTimeHero";
import { landingTranslations } from "../src/lib/i18n-landing";

describe("weekly time estimate (10-student scenario)", () => {
  const est = (ids: LandingTaskId[]) => estimateWeeklyMinutes(new Set(ids));
  it("adds the illustrative minutes of the selected tasks", () => {
    expect(est([])).toBe(0);
    expect(est(["schedule"])).toBe(30);
    expect(est(["schedule", "planning", "progress"])).toBe(180);
  });
  it("counts the time shared by finance and billing once", () => {
    expect(est(["finance"])).toBe(40);
    expect(est(["billing"])).toBe(20);
    expect(est(["finance", "billing"])).toBe(50);
    expect(est(LANDING_TASKS.map((t) => t.id))).toBe(360);
  });
  it("starts with only \"Organizar horários\" selected (30min)", () => {
    expect([...LANDING_DEFAULT_SELECTION]).toEqual(["schedule"]);
    expect(estimateWeeklyMinutes(new Set(LANDING_DEFAULT_SELECTION))).toBe(30);
  });
  it("always shows hours and minutes from one hour on: 3h20min, 4h00min, 50min, 0min", () => {
    expect(splitDuration(200)).toEqual({ hours: 3, minutes: "20" });
    expect(splitDuration(65)).toEqual({ hours: 1, minutes: "05" });
    expect(splitDuration(60)).toEqual({ hours: 1, minutes: "00" });
    expect(splitDuration(240)).toEqual({ hours: 4, minutes: "00" });
    expect(splitDuration(180)).toEqual({ hours: 3, minutes: "00" });
    expect(splitDuration(310)).toEqual({ hours: 5, minutes: "10" });
    expect(splitDuration(50)).toEqual({ hours: null, minutes: "50" });
    expect(splitDuration(0)).toEqual({ hours: null, minutes: "0" });
  });
});

describe("landing copy", () => {
  it("pt and en define the same hero keys and the hero never limits Bloom to language teachers", () => {
    const keys = (o: object): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v).map((s) => `${k}.${s}`) : [k]));
    expect(keys(landingTranslations.en.landing.hero).sort()).toEqual(keys(landingTranslations.pt.landing.hero).sort());
    const pt = JSON.stringify(landingTranslations.pt.landing.hero) + landingTranslations.pt.landing.meta.title + landingTranslations.pt.landing.audience.titleB;
    expect(pt).not.toMatch(/idiomas|inglês/i);
  });
});

describe("LandingTimeHero", () => {
  let root: Root;
  let host: HTMLDivElement;
  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    window.matchMedia = ((q: string) => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} })) as never; // reduced motion: no tween
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(createElement(LandingTimeHero)));
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); });
  const total = () => host.querySelector("[data-testid=landing-time-total]")!.textContent;
  const tag = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")].find((b) => b.textContent!.includes(label))!;

  it("renders the approved headline, CTAs and the eight task tags", () => {
    expect(host.querySelector("h1")!.textContent).toBe("Ensinar é só uma parte da rotina.");
    expect(host.querySelector("h1 em")!.textContent).toBe("só uma parte");
    expect(host.querySelector("h1 + p")!.textContent).toBe("A Bloom organiza o resto: agenda, alunos, financeiro e progresso em um só lugar, para professores de qualquer disciplina.");
    expect(host.querySelectorAll("button[aria-pressed]")).toHaveLength(8);
    const primary = [...host.querySelectorAll("a")].find((a) => a.textContent === "Organizar minha rotina")!;
    // "Começar" shows the plans first (plan → account → terms → onboarding → checkout)
    expect(primary.getAttribute("href")).toBe("#planos");
    const secondary = [...host.querySelectorAll("a")].find((a) => a.textContent!.startsWith("Ver como funciona"))!;
    expect(secondary.getAttribute("href")).toBe("#recursos");
  });

  it("groups the eight tags in three rows with a fixed selection marker", () => {
    const rows = [...host.querySelectorAll("[role=group] > div")].map((row) => [...row.querySelectorAll("button")].map((b) => b.textContent));
    expect(rows).toEqual([
      ["Organizar horários", "Planejar aulas", "Organizar materiais"],
      ["Enviar mensagens", "Cuidar do financeiro", "Controlar cobranças"],
      ["Gerenciar alunos", "Acompanhar desempenho"],
    ]);
    const pressed = [...host.querySelectorAll("button[aria-pressed=true]")].map((b) => b.textContent);
    expect(pressed).toEqual(["Organizar horários"]);
    // the marker is always rendered (only its fill changes), so selecting never changes the tag width
    expect([...host.querySelectorAll("button[aria-pressed] > span[aria-hidden]")]).toHaveLength(8);
  });

  it("keeps the five floating leaves purely decorative", () => {
    const leaves = [...host.querySelectorAll<HTMLElement>("[data-landing-leaf]")];
    expect(leaves.map((l) => l.dataset.landingLeaf)).toEqual(["calendar", "clock", "money", "chart", "message"]);
    for (const leaf of leaves) {
      expect(leaf.getAttribute("aria-hidden")).toBe("true");
      expect(leaf.className).toContain("pointer-events-none");
      expect(leaf.querySelector("button, a, [tabindex]")).toBeNull();
      expect(leaf.firstElementChild!.className).toContain("landing-float"); // float layer, separate from the anchor's transform
    }
    // reduced motion: no magnetic offset is ever written
    host.querySelector<HTMLElement>("[data-testid=landing-time-box]")!.dispatchEvent(new PointerEvent("pointermove", { clientX: 10, clientY: 10, pointerType: "mouse" }));
    expect(leaves.every((l) => l.style.transform === "")).toBe(true);
  });

  it("updates the estimate immediately with multiple selection, no button needed", () => {
    expect(total()).toBe("30min");
    act(() => tag("Planejar aulas").click());
    expect(tag("Planejar aulas").getAttribute("aria-pressed")).toBe("true");
    expect(total()).toBe("2h30min");
    act(() => tag("Cuidar do financeiro").click());
    act(() => tag("Controlar cobranças").click()); // finance + billing: shared 10 min counted once
    expect(total()).toBe("3h20min");
    act(() => tag("Controlar cobranças").click());
    expect(total()).toBe("3h10min");
    act(() => tag("Cuidar do financeiro").click());
    act(() => tag("Gerenciar alunos").click()); // 30 + 120 + 30 = 3h exactly
    expect(total()).toBe("3h00min");
    act(() => tag("Gerenciar alunos").click());
    act(() => tag("Cuidar do financeiro").click());
    for (const label of ["Organizar horários", "Planejar aulas", "Cuidar do financeiro"]) act(() => tag(label).click());
    expect(total()).toBe("0min");
    expect(host.textContent).toContain("Selecione ao menos uma tarefa.");
  });
});
