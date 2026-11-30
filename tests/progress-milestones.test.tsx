// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/use-language", async () => {
  const { uiTranslations } = await import("../src/lib/i18n-ui");
  const get = (key: string) => key.split(".").reduce<any>((o, k) => o?.[k], uiTranslations.pt) ?? key;
  return { useLanguage: () => ({ t: get, lang: "pt" }) };
});
import { ProgressMilestones } from "../src/components/bloom/ProgressMilestones";

let root: Root;
let host: HTMLDivElement;
const render = (count: number) => act(() => root.render(createElement(ProgressMilestones, { count, total: 5 })));
const states = () => Array.from(host.querySelectorAll("li[data-state]")).map((li) => li.getAttribute("data-state"));
const text = () => host.textContent || "";

beforeEach(() => { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe("ProgressMilestones", () => {
  it("0 registros: nenhuma etapa concluída, a primeira é a próxima, mensagem de início", () => {
    render(0);
    expect(states()).toEqual(["next", "todo", "todo", "todo", "todo"]);
    expect(text()).toContain("Primeiro diagnóstico do aluno");
    expect(text()).toContain("Avalie 5 aulas para liberar a primeira visão de desempenho.");
    expect(text()).toContain("Você ainda não avaliou nenhuma aula deste aluno.");
    expect(text()).toContain("Registre o progresso das próximas aulas para liberar o diagnóstico.");
    expect(host.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("0");
  });
  it("2 registros: duas concluídas, terceira em destaque, faltam 3", () => {
    render(2);
    expect(states()).toEqual(["done", "done", "next", "todo", "todo"]);
    expect(text()).toContain("2 de 5 aulas avaliadas");
    expect(text()).toContain("Faltam 3 avaliações para liberar o primeiro diagnóstico.");
  });
  it("4 registros: singular para a última avaliação", () => {
    render(4);
    expect(states()).toEqual(["done", "done", "done", "done", "next"]);
    expect(text()).toContain("Falta 1 avaliação para liberar o primeiro diagnóstico.");
  });
  it("5 ou mais registros: as 5 etapas completas e diagnóstico disponível", () => {
    for (const n of [5, 7, 12]) {
      render(n);
      expect(states()).toEqual(["done", "done", "done", "done", "done"]);
      expect(text()).toContain("5 de 5 aulas avaliadas");
      expect(text()).toContain("Primeiro diagnóstico disponível.");
      expect(host.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("5");
    }
  });
});
