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
  ["Para crescer", "Crescimento e Escala", "Parte no Premium"],
  ["Para crescer", "Biblioteca", "Parte no Premium"],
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
    expect(order[order.indexOf("problema-titulo") + 1]).toBe("recursos");
    expect(order).not.toContain("solucao");
    expect(host.textContent).not.toContain("finalmente em um só lugar");
    expect(host.querySelector('a[href="#solucao"]')).toBeNull();
    expect(host.querySelector('img[src*="app-overview-crop"]')).toBeNull();
    expect([...host.querySelectorAll("header nav a")].map((a) => a.getAttribute("href"))[0]).toBe("#recursos");
  });

  it("places the attention board right after the feature wheel, as an illustrative example", () => {
    const order = [...host.querySelectorAll("main > section")].map((sec) => sec.id || sec.getAttribute("aria-labelledby"));
    expect(order[order.indexOf("recursos") + 1]).toBe("atencao-titulo");
    const sec = host.querySelector("section[aria-labelledby=atencao-titulo]")!;
    expect(sec.querySelector("h2")!.textContent).toBe("A Bloom organiza o que precisa da sua atenção.");
    expect(sec.querySelector(".ab-sub")!.textContent).toContain("viram próximas ações claras");
    expect(sec.querySelector(".ab-sync")!.textContent).toBe("Exemplo de rotina");
    expect(sec.querySelector(".ab-board")!.getAttribute("aria-label")).toMatch(/^Exemplo ilustrativo/);
  });

  it("uses the new title and drops the two previous sentences", () => {
    expect(section().getAttribute("aria-label")).toBe("Tudo que você e sua rotina precisam");
    expect(section().querySelector(".fw-title")!.textContent).toBe("Tudo que você e sua rotina precisam");
    expect(host.textContent).not.toContain("Tudo o que a sua rotina pede.");
    expect(host.textContent).not.toContain("Nada que ela não precise.");
  });

  it("keeps the ten real features, in order, with their groups, texts and status tags", () => {
    const panels = [...section().querySelectorAll(".fw-panel")];
    expect(panels).toHaveLength(10);
    panels.forEach((panel, i) => {
      const [group, title, tag] = FEATURES[i];
      expect(panel.querySelector(".fw-count")!.textContent).toBe(`${String(i + 1).padStart(2, "0")} / 10`);
      expect(panel.querySelector(".fw-meta")!.textContent).toContain(group!);
      expect(panel.querySelector("h3")!.childNodes[0].textContent).toBe(title);
      expect(panel.querySelector(".fw-tag")?.textContent).toBe(tag);
    });
    expect(panels[3].querySelector("p")!.textContent).toBe("Pacotes, mensalidades, recebimentos, despesas e contratos dos alunos.");
    // only the first panel is exposed at start
    expect(panels.map((p) => p.getAttribute("aria-hidden"))).toEqual(["false", ...Array(9).fill("true")]);
    expect(section().querySelectorAll(".fw-item svg[aria-hidden=true]")).toHaveLength(10);
    expect(section().querySelectorAll(".fw-item.is-soon")).toHaveLength(2);
  });

  it("offers one keyboard-focusable indicator per feature, grouped, with the current one marked", () => {
    const groups = [...section().querySelectorAll(".fw-group")];
    expect(groups.map((g) => g.querySelector("span")!.textContent)).toEqual(["No dia a dia", "Para crescer", "Em comunidade"]);
    expect(groups.map((g) => g.querySelectorAll("button").length)).toEqual([5, 2, 3]);
    const ticks = [...section().querySelectorAll<HTMLButtonElement>("button.fw-tick")];
    expect(ticks[3].getAttribute("aria-label")).toBe("04 de 10: Financeiro e contratos");
    expect(ticks[0].getAttribute("aria-current")).toBe("step");
    expect(ticks.every((b) => b.type === "button")).toBe(true);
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
