// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LibraryCard, LibraryPage } from "../src/lib/games/library-api";

vi.mock("@/hooks/use-language", async () => {
  const { t } = await import("../src/lib/i18n");
  return { useLanguage: () => ({ t: (k: string) => t(k, "pt"), lang: "pt" }) };
});
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "teacher-a" } }) }));
const plan = { isSuperAdmin: false };
vi.mock("@/hooks/use-plan", () => ({ usePlan: () => plan }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, params, ...rest }: { children: ReactNode; to: string; params?: Record<string, string> }) =>
    createElement("a", { href: to.replace("$gameId", params?.gameId ?? ""), ...rest }, children),
  useNavigate: () => vi.fn(),
}));
vi.mock("../src/components/games/GamesHub", () => ({
  GamesHub: () => createElement("div", { "data-testid": "legacy-hub" }),
  KindCard: () => null,
}));
const listLibrary = vi.fn<(...a: unknown[]) => Promise<LibraryPage>>();
vi.mock("@/lib/games/library-api", async (orig) => ({
  ...(await orig<typeof import("../src/lib/games/library-api")>()),
  listLibrary: (...a: unknown[]) => listLibrary(...a),
}));

const { GamesLibrary } = await import("../src/components/games/GamesLibrary");
const { GameApiError } = await import("../src/lib/games/api");

const card = (over: Partial<LibraryCard>): LibraryCard => ({
  id: "g1",
  kind: "quiz",
  title: "Farm animals",
  description: "",
  meta: { language: "en", level: "A1", audience: "kids", theme: "farm", tags: [] },
  status: "ready",
  visibility: "private",
  publishedAt: null,
  updatedAt: "2026-12-01T00:00:00Z",
  isOwner: true,
  isFavorite: false,
  authorName: null,
  itemCount: 4,
  preview: ["Cow?", "Pig?"],
  removed: false,
  ...over,
});

let root: Root;
let host: HTMLDivElement;
const onSearch = vi.fn();
async function render(search = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      createElement(QueryClientProvider, { client }, createElement(GamesLibrary, { search, onSearch })),
    );
  });
  await act(async () => new Promise((r) => setTimeout(r, 0)));
}
const text = () => host.textContent ?? "";
const button = (label: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.trim().endsWith(label));

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  listLibrary.mockReset();
  onSearch.mockReset();
  plan.isSuperAdmin = false;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("GamesLibrary", () => {
  it("shows the sidebar sections and languages, and own vs community cards", async () => {
    listLibrary.mockResolvedValue({
      items: [
        card({}),
        card({ id: "g2", title: "Comida", isOwner: false, visibility: "published", authorName: "Ana Autora", meta: { language: "es", level: null, audience: null, theme: "", tags: [] } }),
      ],
      total: 2,
      nextOffset: null,
    });
    await render();
    for (const s of ["Explorar", "Meus jogos", "Favoritos", "Comunidade", "Inglês", "Espanhol", "Francês", "Português", "Outros idiomas"])
      expect(text()).toContain(s);
    expect(text()).not.toContain("Denúncias");
    const cards = host.querySelectorAll('[data-testid="library-card"]');
    expect(cards).toHaveLength(2);
    // own card: lifecycle + edit; never an author line
    expect(cards[0].textContent).toContain("Privado");
    expect(cards[0].querySelector('a[href="/jogos/g1/editar"]')).not.toBeNull();
    // community card: author + use as template, no edit
    expect(cards[1].textContent).toContain("por Ana Autora");
    expect(cards[1].textContent).toContain("Usar como modelo");
    expect(cards[1].querySelector('a[href="/jogos/g2/editar"]')).toBeNull();
    expect(cards[1].textContent).toContain("ES");
  });

  it("section and language combine in the URL; the query sends both", async () => {
    listLibrary.mockResolvedValue({ items: [], total: 0, nextOffset: null });
    await render({ secao: "community", idioma: "fr" });
    expect(listLibrary).toHaveBeenCalledWith(expect.objectContaining({ secao: "community", idioma: "fr" }), 0);
    expect(text()).toContain("Nenhum jogo publicado com esses filtros");
    await act(async () => button("Espanhol")!.click());
    expect(onSearch).toHaveBeenLastCalledWith({ secao: "community", idioma: "es" });
    await act(async () => button("Meus jogos")!.click());
    expect(onSearch).toHaveBeenLastCalledWith({ secao: "mine", idioma: "fr" });
  });

  it("paginates with 'Carregar mais'", async () => {
    listLibrary
      .mockResolvedValueOnce({ items: [card({})], total: 2, nextOffset: 1 })
      .mockResolvedValueOnce({ items: [card({ id: "g9", title: "Second" })], total: 2, nextOffset: null });
    await render();
    await act(async () => button("Carregar mais")!.click());
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(listLibrary).toHaveBeenLastCalledWith(expect.anything(), 1);
    expect(host.querySelectorAll('[data-testid="library-card"]')).toHaveLength(2);
  });

  it("falls back to the original hub when the library migration is not installed", async () => {
    listLibrary.mockRejectedValue(new GameApiError("unavailable"));
    await render();
    expect(host.querySelector('[data-testid="legacy-hub"]')).not.toBeNull();
  });

  it("an unsubscribed teacher sees the subscription message, not data", async () => {
    listLibrary.mockRejectedValue(new GameApiError("subscription"));
    await render();
    expect(host.querySelector('[data-testid="library-card"]')).toBeNull();
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
  });

  it("Jogar opens a new tab; Imprimir atividade stays in the library (ready games only)", async () => {
    listLibrary.mockResolvedValue({
      items: [card({}), card({ id: "g3", status: "draft" })],
      total: 2,
      nextOffset: null,
    });
    await render();
    const [ready, draft] = host.querySelectorAll('[data-testid="library-card"]');
    const play = ready.querySelector<HTMLAnchorElement>('a[href="/jogos/g1/jogar"]')!;
    expect(play.getAttribute("target")).toBe("_blank");
    expect(play.getAttribute("rel")).toContain("noopener");
    expect(ready.querySelector('[data-testid="card-print"]')?.getAttribute("aria-label")).toContain("Imprimir atividade");
    expect(draft.querySelector('[data-testid="card-print"]')).toBeNull();
    expect(draft.querySelector('a[href="/jogos/g3/jogar"]')).toBeNull();
  });

  it("moderation is offered only to super_admin", async () => {
    listLibrary.mockResolvedValue({ items: [], total: 0, nextOffset: null });
    plan.isSuperAdmin = true;
    await render();
    expect(text()).toContain("Denúncias");
  });
});
