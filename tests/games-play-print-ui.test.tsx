// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoadedGame } from "../src/lib/games/library-api";

vi.mock("@/hooks/use-language", async () => {
  const { t } = await import("../src/lib/i18n");
  return { useLanguage: () => ({ t: (k: string) => t(k, "pt"), lang: "pt" }) };
});
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "teacher-a" } }) }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, params: _p, ...rest }: { children: ReactNode; to: string; params?: unknown }) =>
    createElement("a", { href: to, ...rest }, children),
  useNavigate: () => vi.fn(),
}));
const load = vi.fn<(id: string) => Promise<LoadedGame | null>>();
vi.mock("@/lib/games/library-api", async (orig) => ({
  ...(await orig<typeof import("../src/lib/games/library-api")>()),
  loadGameBlueprint: (id: string) => load(id),
}));

const { GamePlayPage } = await import("../src/components/games/GamePlayPage");
const { PrintActivityDialog } = await import("../src/components/games/PrintActivityDialog");
const { GameApiError } = await import("../src/lib/games/api");

const quiz = (over: Partial<LoadedGame["game"]> = {}): LoadedGame => ({
  source: "library",
  game: {
    id: "g1", kind: "quiz", title: "Present simple", description: "", status: "ready", visibility: "published",
    content: { questions: [{ id: "q", prompt: "She ___ to school", options: ["go", "goes"], correct: 1 }] },
    settings: { reveal_answers: true }, meta: { language: "en", level: null, audience: null, theme: "", tags: [] },
    schemaVersion: 1, engineVersion: 1, isOwner: false, isFavorite: false, authorName: "Ana", sourceTitle: null,
    publishedAt: null, removed: false, ...over,
  } as LoadedGame["game"],
});

let root: Root;
let host: HTMLDivElement;
async function render(el: ReturnType<typeof createElement>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => root.render(createElement(QueryClientProvider, { client }, el)));
  for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 10)));
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = "";
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  load.mockReset();
});
afterEach(() => act(() => root.unmount()));
const text = () => document.body.textContent ?? "";

describe("immersive play tab", () => {
  it("shows the game with a discreet brand, fullscreen toggle and no admin/print controls", async () => {
    Object.defineProperty(document, "fullscreenEnabled", { value: true, configurable: true });
    const request = vi.fn(async function (this: Element) {
      Object.defineProperty(document, "fullscreenElement", { value: this, configurable: true });
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    (HTMLElement.prototype as unknown as { requestFullscreen: unknown }).requestFullscreen = request;
    const exit = vi.fn(async () => {
      Object.defineProperty(document, "fullscreenElement", { value: null, configurable: true });
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    (document as unknown as { exitFullscreen: unknown }).exitFullscreen = exit;
    load.mockResolvedValue(quiz());
    await render(createElement(GamePlayPage, { gameId: "g1" }));
    expect(text()).toContain("She ___ to school");
    expect(document.querySelector('[data-testid="immersive-brand"]')?.textContent).toBe("Bloom");
    expect(text()).not.toMatch(/Imprimir|Editar|Publicar|Usar como modelo|Favoritar/);
    expect(document.querySelectorAll("a")).toHaveLength(0);
    const toggle = document.querySelector<HTMLButtonElement>('[data-testid="fullscreen-toggle"]')!;
    expect(toggle.getAttribute("aria-label")).toBe("Tela cheia");
    await act(async () => toggle.click());
    expect(request).toHaveBeenCalledTimes(1);
    expect(toggle.getAttribute("aria-label")).toBe("Sair da tela cheia");
    expect(text()).toContain("She ___ to school"); // same match kept
    await act(async () => toggle.click());
    expect(exit).toHaveBeenCalledTimes(1);
    expect(toggle.getAttribute("aria-label")).toBe("Tela cheia");
  });

  it("states: unavailable (private game of another teacher → null), denied, connection error, draft", async () => {
    load.mockResolvedValue(null);
    await render(createElement(GamePlayPage, { gameId: "x" }));
    expect(text()).toContain("não está disponível");
    load.mockRejectedValue(new GameApiError("subscription"));
    await render(createElement(GamePlayPage, { gameId: "y" }));
    expect(text()).toContain("não tem acesso");
    load.mockRejectedValue(new GameApiError("failed"));
    await render(createElement(GamePlayPage, { gameId: "z" }));
    expect(text()).toContain("Verifique sua conexão");
    expect(text()).not.toMatch(/PGRST|42501|supabase/i);
    load.mockResolvedValue(quiz({ status: "draft" }));
    await render(createElement(GamePlayPage, { gameId: "w" }));
    expect(text()).toContain("não está disponível");
  });
});

describe("print dialog", () => {
  const frameDoc = () => document.querySelector("iframe")?.getAttribute("srcdoc") ?? document.querySelector("iframe")?.srcdoc ?? "";
  const click = (id: string) => act(async () => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click());

  it("name/date options update the A4 preview immediately", async () => {
    load.mockResolvedValue(quiz());
    await render(createElement(PrintActivityDialog, { gameId: "g1", onClose: () => {} }));
    expect(text()).toContain("Preparar atividade para impressão");
    expect(frameDoc()).toContain("Nome:");
    expect(frameDoc()).toContain("Data:");
    await click("print-name");
    expect(frameDoc()).not.toContain("Nome:");
    expect(frameDoc()).toContain("Data:");
    await click("print-date");
    expect(frameDoc()).not.toContain('class="fields"');
    await click("print-name");
    expect(frameDoc()).toContain("Nome:");
    expect(frameDoc()).not.toContain("Data:");
    expect(frameDoc()).toContain("She ___ to school");
    expect(frameDoc()).toContain("size: A4 portrait");
    expect(document.querySelector<HTMLButtonElement>('[data-testid="print-submit"]')!.disabled).toBe(false);
  });

  it("a game without a printable version shows a clear message and cannot print", async () => {
    load.mockResolvedValue(quiz({ kind: "crossword", content: { entries: [{ id: "a", answer: "cat", clue: "gato" }], layout: null } as never }));
    await render(createElement(PrintActivityDialog, { gameId: "g2", onClose: () => {} }));
    expect(document.querySelector('[data-testid="print-unavailable"]')?.textContent).toContain("grade");
    expect(document.querySelector("iframe")).toBeNull();
    expect(document.querySelector<HTMLButtonElement>('[data-testid="print-submit"]')!.disabled).toBe(true);
  });
});
