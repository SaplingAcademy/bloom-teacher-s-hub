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

const FEATURES = [
  ["No dia a dia", "Alunos e turmas", undefined],
  ["No dia a dia", "Agenda", undefined],
  ["No dia a dia", "Leads", undefined],
  ["No dia a dia", "Financeiro e contratos", undefined],
  ["No dia a dia", "Workspace", undefined],
  ["Para crescer", "Crescimento e Escala", "Incluído no Bloom Pro"],
  ["Para crescer", "Biblioteca", "Incluído no Bloom Pro"],
  ["Em comunidade", "Comunidade", undefined],
  ["Em comunidade", "Bloom Academy", "Em breve"],
  ["Em comunidade", "Mercado", "Em breve"],
];

describe("landing Recursos feature wheel", () => {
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
  const section = () => host.querySelector<HTMLElement>("section#recursos")!;

  it("footer shows the WhatsApp contact, opening wa.me in a new tab", () => {
    const link = host.querySelector<HTMLAnchorElement>('footer a[href="https://wa.me/5543984161384"]')!;
    expect(link.textContent).toBe("WhatsApp (43) 98416-1384");
    expect(link.target).toBe("_blank");
    expect(link.rel).toBe("noopener noreferrer");
    expect(link.parentElement!.textContent).toBe("Contato: WhatsApp (43) 98416-1384");
  });

  it("no longer has the demo section or its menu entry", () => {
    expect(host.querySelector("#demonstracao")).toBeNull();
    expect(host.querySelector('a[href="#demonstracao"]')).toBeNull();
    expect(host.textContent).not.toContain("Veja como fica");
    expect(host.textContent).not.toContain("Demonstração");
    expect(host.querySelector("section#recursos + section")).not.toBeNull(); // the page continues after Recursos
  });

  it("comes right after the problem section, as Bloom's answer; the old Solution section is gone", () => {
    const order = [...host.querySelectorAll("main > section")].map((sec) => sec.id || sec.getAttribute("aria-labelledby"));
    expect(order[order.indexOf("desafios") + 1]).toBe("recursos");
    expect(order).not.toContain("solucao");
    expect(host.textContent).not.toContain("finalmente em um só lugar");
    expect(host.querySelector('a[href="#solucao"]')).toBeNull();
    expect(host.querySelector('img[src*="app-overview-crop"]')).toBeNull();
    expect([...host.querySelectorAll("header nav a")].map((a) => a.getAttribute("href"))[1]).toBe("#recursos");
  });

  it("places the attention board right after the feature wheel, as an illustrative example", () => {
    const order = [...host.querySelectorAll("main > section")].map((sec) => sec.id || sec.getAttribute("aria-labelledby"));
    expect(order[order.indexOf("recursos") + 1]).toBe("atencao-titulo");
    const sec = host.querySelector("section[aria-labelledby=atencao-titulo]")!;
    expect(sec.querySelector("h2")!.textContent).toBe("A Bloom organiza o que precisa da sua atenção.");
    expect(sec.querySelector(".ab-sub")!.textContent).toContain("viram próximas ações claras");
    expect(sec.querySelector(".ab-board")!.getAttribute("aria-label")).toMatch(/^Exemplo ilustrativo/);
  });

  it("has no final CTA block: the FAQ is the last section and connects straight to the footer", () => {
    expect(host.textContent).not.toContain("Seu próximo passo começa");
    expect(host.textContent).not.toContain("Começar com o Bloom");
    expect(host.textContent).not.toContain("Já tenho uma conta");
    expect(host.querySelector("#cta-titulo")).toBeNull();
    const sections = [...host.querySelectorAll("main > section")];
    expect(sections.at(-1)!.id).toBe("duvidas");
    for (const id of ["para-quem", "planos", "duvidas"]) expect(host.querySelector(`section#${id}`)).not.toBeNull();
    expect(host.querySelector("main")!.nextElementSibling!.tagName).toBe("FOOTER");
    expect("cta" in landingTranslations.pt.landing).toBe(false);
  });

  it("attention section has no eyebrow above the title and no badge on the task panel", () => {
    const sec = host.querySelector("section[aria-labelledby=atencao-titulo]")!;
    expect(sec.textContent).not.toMatch(/Bloom no dia a dia/i);
    expect(sec.textContent).not.toContain("Exemplo de rotina");
    expect(sec.querySelector(".ab-eyebrow, .ab-sync")).toBeNull();
    // nothing left in their place: the title opens the copy column, the panel head holds only its title
    expect(sec.querySelector(".ab-copy")!.firstElementChild!.id).toBe("atencao-titulo");
    expect(sec.querySelector(".ab-head")!.children).toHaveLength(1);
  });

  it("main menu (desktop and mobile) starts with Desafios, pointing at the problem section", async () => {
    const problem = host.querySelector("section#desafios")!;
    expect(problem.querySelector("h2#problema-titulo")!.textContent).toBe("Você também se preocupa com:");
    const desktop = [...host.querySelectorAll<HTMLAnchorElement>("header nav a")];
    expect(desktop.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Desafios", "#desafios"],
      ["Recursos", "#recursos"],
      ["Para quem", "#para-quem"],
      ["Planos", "#planos"],
      ["Dúvidas", "#duvidas"],
    ]);
    // footer keeps its items
    expect([...host.querySelectorAll("footer a[href^='#']")].map((a) => a.getAttribute("href"))).not.toContain("#desafios");
    const trigger = host.querySelector<HTMLButtonElement>('header button[aria-label="Abrir menu"]')!;
    await act(async () => {
      trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      trigger.click();
    });
    const mobile = [...document.querySelectorAll<HTMLAnchorElement>("[role=dialog] nav a")];
    expect(mobile.map((a) => a.getAttribute("href"))).toEqual(["#desafios", "#recursos", "#para-quem", "#planos", "#duvidas"]);
    expect(mobile[0].textContent).toBe("Desafios");
  });

  it("uses the new lowercase title, without the decorative line, hint or progress indicator", () => {
    expect(section().getAttribute("aria-label")).toBe("e a gente te ajuda a resolver:");
    expect(section().querySelector(".fw-title")!.textContent).toBe("e a gente te ajuda a resolver:");
    expect(section().querySelector(".fw-mtitle h2")!.textContent).toBe("e a gente te ajuda a resolver:");
    expect(host.textContent).not.toContain("Tudo que você e sua rotina precisam");
    expect(host.textContent).not.toContain("Role para conhecer");
    expect(section().querySelector(".fw-steps, .fw-group, .fw-tick, .fw-hint, .fw-meta, .fw-sep")).toBeNull();
    for (const group of ["No dia a dia", "Para crescer", "Em comunidade"])
      expect(section().querySelector(".fw-stage")!.textContent).not.toContain(group);
  });

  it("keeps the ten real features, in order, with their texts and status tags, under one fixed counter", () => {
    const panels = [...section().querySelectorAll(".fw-panel")];
    expect(panels).toHaveLength(10);
    panels.forEach((panel, i) => {
      const [, title, tag] = FEATURES[i];
      expect(panel.querySelector("h3")!.childNodes[0].textContent).toBe(title);
      expect(panel.querySelector(".fw-tag")?.textContent).toBe(tag);
    });
    expect(panels[3].querySelector("p")!.textContent).toBe("Pacotes, mensalidades, recebimentos, despesas e contratos dos alunos.");
    // one counter, outside the sliding panels, right above the feature name
    const counts = section().querySelectorAll(".fw-copy .fw-count");
    expect(counts).toHaveLength(1);
    expect(counts[0].textContent).toBe("01 / 10");
    expect(counts[0].nextElementSibling!.classList.contains("fw-panels")).toBe(true);
    // only the first panel is exposed at start
    expect(panels.map((p) => p.getAttribute("aria-hidden"))).toEqual(["false", ...Array(9).fill("true")]);
    expect(section().querySelectorAll(".fw-item svg[aria-hidden=true]")).toHaveLength(10);
    expect(section().querySelectorAll(".fw-item.is-soon")).toHaveLength(2);
  });

  it("ships the static list used for reduced motion with all ten features", () => {
    const items = [...section().querySelectorAll(".fw-static li")];
    expect(items.map((li) => li.querySelector("h3")!.textContent)).toEqual(FEATURES.map((f) => f[1]));
    expect(items[8].querySelector(".fw-tag")!.textContent).toBe("Em breve");
  });

  it("pt and en define the same features keys, and the copy never limits Bloom to languages", () => {
    const keys = (o: object): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v).map((s) => `${k}.${s}`) : [k]));
    expect(keys(landingTranslations.en.landing.features).sort()).toEqual(keys(landingTranslations.pt.landing.features).sort());
    expect(landingTranslations.pt.landing.features.title).not.toMatch(/idioma|inglês/i);
  });
});
