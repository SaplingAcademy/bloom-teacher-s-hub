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

describe("landing problem section (proposal B)", () => {
  let root: Root;
  let host: HTMLDivElement;
  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    window.matchMedia = ((q: string) => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} })) as never;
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

  it("drops the eyebrow and keeps the headline and lead unchanged", () => {
    expect(host.textContent).not.toContain("A rotina de quem ensina");
    expect(section().querySelector("h2")!.textContent).toBe("Dar aula já exige muito.Organizar tudo não deveria.");
    expect(section().querySelector("h2")!.previousElementSibling).toBeNull(); // no eyebrow or rule before the title
    expect(section().querySelector("h2 + p")!.textContent).toBe(
      "Uma planilha para os pagamentos, o WhatsApp para os horários, um caderno para o progresso de cada aluno. Funciona, até deixar de funcionar.",
    );
  });

  it("renders the five problems as cards with number, title, text and a decorative illustration", () => {
    const cards = [...section().querySelectorAll("ol > li")];
    expect(cards.map((li) => li.querySelector("h3")!.textContent)).toEqual([
      "Informações de alunos espalhadas",
      "Horários difíceis de acompanhar",
      "Materiais em pastas soltas",
      "Pagamentos no controle manual",
      "Pouca visão do próprio negócio",
    ]);
    expect(cards[1].querySelector("p")!.textContent).toBe("Aulas recorrentes, remarcações e turmas disputando a mesma semana.");
    cards.forEach((li, i) => {
      const tile = li.firstElementChild!;
      expect(tile.textContent).toBe(String(i + 1).padStart(2, "0")); // number lives inside the illustration tile
      expect(tile.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
    });
  });

  it("adds the spreadsheet texture as decoration only", () => {
    const sheet = section().querySelector<HTMLElement>("[data-testid=problem-sheet]")!;
    expect(sheet.getAttribute("aria-hidden")).toBe("true");
    expect(sheet.className).toContain("pointer-events-none");
    expect([...sheet.querySelectorAll("text")].slice(0, 7).map((n) => n.textContent)).toEqual(["Aluno", "Horário", "Valor", "Vencimento", "Status", "Material", "Contato"]);
    expect(landingTranslations.en.landing.problem.sheetColumns).toHaveLength(7);
    expect("eyebrow" in landingTranslations.pt.landing.problem).toBe(false);
  });
});
