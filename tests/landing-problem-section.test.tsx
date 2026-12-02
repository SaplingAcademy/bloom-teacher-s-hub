// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...rest }: { to: string; children: unknown }) => createElement("a", { href: to, ...rest }, children as never),
}));
vi.mock("@/hooks/use-language", async () => {
  const { t } = await import("../src/lib/i18n");
  return { useLanguage: () => ({ t: (key: string) => t(key, "pt"), lang: "pt", setLanguage: () => {} }) };
});

import { LandingPage } from "../src/components/landing/LandingPage";
import { landingTranslations } from "../src/lib/i18n-landing";

const PROBLEMS = [
  ["Informações de alunos espalhadas", "Nível, objetivos, contatos e histórico em lugares diferentes."],
  ["Horários difíceis de acompanhar", "Aulas recorrentes, remarcações e turmas disputando a mesma semana."],
  ["Materiais em pastas soltas", "Atividades e recursos que somem justamente quando você precisa."],
  ["Pagamentos no controle manual", "Mensalidades, vencimentos e contratos conferidos um a um."],
  ["Pouca visão do próprio negócio", "Difícil saber quanto entra, quanto cabe na agenda e para onde crescer."],
];

describe("landing problem section (scroll card stack)", () => {
  let root: Root;
  let host: HTMLDivElement;
  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(createElement(LandingPage)));
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });
  const section = () => host.querySelector<HTMLElement>("section[aria-labelledby=problema-titulo]")!;

  it("uses the new title, no subtitle, and drops the previous copy", () => {
    expect(section().querySelector("#problema-titulo")!.textContent).toBe("Você também se preocupa com:");
    expect(host.textContent).not.toContain("Dar aula já exige muito.");
    expect(host.textContent).not.toContain("Funciona, até deixar de funcionar.");
    expect(section().querySelector(".ps-head")!.children).toHaveLength(1);
  });

  it("keeps the five problems with their descriptions, one card each, only the first exposed", () => {
    const cards = [...section().querySelectorAll(".ps-deck .ps-card")];
    expect(cards.map((c) => [c.querySelector("h3")!.textContent, c.querySelector("p")!.textContent])).toEqual(PROBLEMS);
    expect(cards.map((c) => c.querySelector(".ps-num")!.textContent)).toEqual(["0105", "0205", "0305", "0405", "0505"]);
    expect(cards.map((c) => c.getAttribute("aria-hidden"))).toEqual(["false", "true", "true", "true", "true"]);
    cards.forEach((c) => expect(c.querySelector(".ps-art svg")).not.toBeNull());
  });

  it("has four decorative corner illustrations per problem, two of them kept on mobile", () => {
    for (let k = 0; k < 5; k++) {
      const decos = [...section().querySelectorAll(`.ps-deco[data-problem="${k}"]`)];
      expect(decos).toHaveLength(4);
      expect(decos.filter((d) => !d.classList.contains("is-desktop-only"))).toHaveLength(2);
      expect(decos.every((d) => d.closest("[aria-hidden=true]"))).toBe(true);
    }
  });

  it("offers keyboard-focusable dots and the static reduced-motion list", () => {
    const dots = [...section().querySelectorAll<HTMLButtonElement>("button.ps-dot")];
    expect(dots).toHaveLength(5);
    expect(dots[2].getAttribute("aria-label")).toBe("03 de 05: Materiais em pastas soltas");
    expect(dots[0].getAttribute("aria-current")).toBe("step");
    expect([...section().querySelectorAll(".ps-static li h3")].map((h) => h.textContent)).toEqual(PROBLEMS.map((p) => p[0]));
  });

  it("pt and en define the same problem keys", () => {
    const keys = (o: object): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v).map((s) => `${k}.${s}`) : [k]));
    expect(keys(landingTranslations.en.landing.problem).sort()).toEqual(keys(landingTranslations.pt.landing.problem).sort());
  });
});
