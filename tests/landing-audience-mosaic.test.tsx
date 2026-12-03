// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    search,
    children,
    ...rest
  }: {
    to: string;
    search?: Record<string, string>;
    children: unknown;
  }) =>
    createElement(
      "a",
      { href: search ? `${to}?${new URLSearchParams(search)}` : to, ...rest },
      children as never,
    ),
}));
vi.mock("@/hooks/use-language", async () => {
  const { t } = await import("../src/lib/i18n");
  return {
    useLanguage: () => ({ t: (key: string) => t(key, "pt"), lang: "pt", setLanguage: () => {} }),
  };
});

import { AudienceMosaic, audienceTabOrder } from "../src/components/landing/AudienceMosaic";
import { landingTranslations } from "../src/lib/i18n-landing";

let root: Root;
let host: HTMLDivElement;
const mount = (reduced: boolean) => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.matchMedia = ((q: string) => ({
    matches: reduced,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  })) as never;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(createElement(AudienceMosaic)));
};
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("landing Para quem mosaic", () => {
  it("renders the title, the four cards in mosaic order and the closing band with the signup CTA", () => {
    mount(false);
    const section = host.querySelector<HTMLElement>("section#para-quem")!;
    expect(section.getAttribute("aria-labelledby")).toBe("para-quem-titulo");
    expect(section.querySelector("h2")!.textContent).toBe(
      "Para quem ensina e entende que não precisa fazer tudo sozinho.",
    );
    const cards = [...section.querySelectorAll(".pq-mosaic > li")];
    expect(cards.map((c) => c.classList[1])).toEqual(["pq-solo", "pq-tabs", "pq-comm", "pq-grow"]);
    expect(cards.map((c) => c.querySelector("h3")!.textContent)).toEqual([
      "Para quem já se sentiu sozinho criando tudo.",
      "Para quem está exausto de administrar tudo em 5 abas diferentes.",
      "Para quem quer apoio, troca e comunidade.",
      "Para quem quer crescer com organização e tranquilidade.",
    ]);
    // no eyebrow or card tags; the supporting line is a speech bubble next to the title
    expect(section.textContent).not.toContain("Para quem é");
    expect(section.querySelector(".pq-eyebrow, .pq-tag")).toBeNull();
    for (const tag of ["Planejar e criar", "Fora da sala", "Comunidade", "Crescer"])
      expect(
        [...section.querySelectorAll(".pq-card")].some((c) =>
          c.textContent!.includes(tag + "Para"),
        ),
      ).toBe(false);
    const callout = section.querySelector(".pq-head .pq-callout")!;
    // menu anchors land the content just below the header (scroll-margin minus the section's padding)
    expect(section.classList.contains("landing-anchor")).toBe(true);
    expect(section.classList.contains("scroll-mt-20")).toBe(false);
    expect(callout.textContent).toBe(
      "Professores de qualquer disciplina, com rotinas parecidas: muito trabalho fora da sala e pouca gente para dividir.",
    );
    // a coherent exchange: question, practical answer, shared experience
    expect([...section.querySelectorAll(".pq-chat")].map((c) => c.textContent)).toEqual([
      "Ana · MatemáticaComo vocês fazem a turma engajar logo no começo da aula?",
      "Rafa · MúsicaAbro com um desafio rápido de 3 minutos. Todo mundo entra no ritmo.",
      "Lu · InglêsFaço igual e funciona! Deixei meu modelo na biblioteca 🙂",
    ]);
    const closing = section.querySelector(".pq-closing")!;
    expect(closing.closest(".pq-mosaic")).toBeNull();
    expect(closing.querySelector(".pq-quote")!.textContent).toBe(
      "Você cuida dos seus alunos, a gente te ajuda a cuidar de todo o resto.",
    );
    expect(closing.querySelector(".pq-quote em")!.textContent).toBe(
      "a gente te ajuda a cuidar de todo o resto.",
    );
    expect(closing.querySelector<HTMLImageElement>("img.pq-flower")!.getAttribute("src")).toBe(
      "/auth/bloom-flower.png",
    );
    const cta = closing.querySelector<HTMLAnchorElement>("a.pq-cta")!;
    expect(cta.getAttribute("href")).toBe("/auth?mode=signup");
    expect(cta.textContent).toContain("Começar agora");
  });

  it("cycles the five tabs to the front, and keeps them still under reduced motion", () => {
    vi.useFakeTimers();
    mount(false);
    const front = () => host.querySelector(".pq-tabwin[data-front]")!.textContent;
    expect(front()).toContain("Alunos");
    act(() => vi.advanceTimersByTime(1800));
    expect(front()).toContain("Materiais");
    act(() => root.unmount());
    host.remove();
    mount(true);
    act(() => vi.advanceTimersByTime(5400));
    expect(front()).toContain("Alunos");
  });

  it("tab order is a rotation and pt/en define the same keys", () => {
    expect(audienceTabOrder(0)).toEqual([0, 1, 2, 3, 4]);
    expect(audienceTabOrder(1)).toEqual([4, 0, 1, 2, 3]);
    expect(audienceTabOrder(6)).toEqual(audienceTabOrder(1));
    const keys = (o: object): string[] =>
      Object.entries(o).flatMap(([k, v]) =>
        v && typeof v === "object" ? keys(v).map((s) => `${k}.${s}`) : [k],
      );
    expect(keys(landingTranslations.en.landing.audience).sort()).toEqual(
      keys(landingTranslations.pt.landing.audience).sort(),
    );
  });
});
