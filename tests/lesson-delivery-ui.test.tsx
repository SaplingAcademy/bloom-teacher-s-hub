// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/use-language", async () => {
  const { t } = await import("../src/lib/i18n");
  return { useLanguage: () => ({ lang: "pt", t: (k: string, f?: string) => t(k, "pt", f) }) };
});

import { MeetingLinkField } from "../src/components/students/MeetingLinkField";
import { LessonLocationLine } from "../src/components/bloom/LessonLocationLine";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function Slot({ initialMode, initialLink }: { initialMode: string; initialLink: string }) {
  const [mode, setMode] = useState(initialMode);
  const [link, setLink] = useState(initialLink);
  return createElement(
    "div",
    null,
    createElement("button", {
      type: "button",
      "data-testid": "online",
      onClick: () => setMode("Online"),
    }),
    createElement("button", {
      type: "button",
      "data-testid": "in-person",
      onClick: () => setMode("In person"),
    }),
    createElement(MeetingLinkField, { id: "l", mode, value: link, onChange: setLink }),
    createElement("output", null, link),
  );
}

const input = () => container.querySelector<HTMLInputElement>("#l");
const click = (id: string) =>
  act(() => container.querySelector<HTMLButtonElement>(`[data-testid=${id}]`)!.click());

describe("formulário: campo Link da chamada", () => {
  it("online mostra o campo opcional; presencial oculta na hora e preserva o link; voltar reutiliza", () => {
    act(() =>
      root.render(
        createElement(Slot, { initialMode: "Online", initialLink: "https://zoom.us/j/1" }),
      ),
    );
    expect(input()!.value).toBe("https://zoom.us/j/1");
    expect(container.querySelector("label")!.textContent).toContain("Link da chamada");
    expect(container.querySelector("label")!.textContent).toContain("(opcional)");
    expect(input()!.required).toBe(false);

    click("in-person");
    expect(input()).toBeNull();
    expect(container.querySelector("[data-testid=meeting-link-in-person]")!.textContent).toContain(
      "não usam link",
    );
    expect(container.querySelector("output")!.textContent).toBe("https://zoom.us/j/1");

    click("online");
    expect(input()!.value).toBe("https://zoom.us/j/1");
  });

  it("presencial sem link não mostra campo nem aviso de link guardado", () => {
    act(() => root.render(createElement(Slot, { initialMode: "In person", initialLink: "" })));
    expect(input()).toBeNull();
    expect(container.textContent).not.toContain("continua guardado");
  });
});

describe("agenda: botão Entrar na chamada", () => {
  const render = (mode: string, link: string | null) =>
    act(() =>
      root.render(createElement(LessonLocationLine, { mode, link, label: "Entrar na chamada" })),
    );
  const join = () => container.querySelector<HTMLAnchorElement>("[data-testid=lesson-join-call]");

  it("online com link válido mostra o botão com o link", () => {
    render("Online", "https://meet.google.com/abc");
    expect(join()!.textContent).toContain("Entrar na chamada");
    expect(join()!.getAttribute("href")).toBe("https://meet.google.com/abc");
    expect(join()!.getAttribute("target")).toBe("_blank");
  });

  it("online sem link e presencial (mesmo com link salvo) não mostram botão", () => {
    render("Online", "");
    expect(container.innerHTML).toBe("");
    render("In person", "https://meet.google.com/abc");
    expect(join()).toBeNull();
    expect(container.textContent).not.toContain("meet.google.com");
  });
});
