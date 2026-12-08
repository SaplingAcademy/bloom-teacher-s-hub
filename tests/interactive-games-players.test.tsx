// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GameRunner } from "../src/components/games/GameRunner";
import { localChecker, toPlayable } from "../src/lib/games/play";
import { prepareDraft } from "../src/lib/games/validate";
import { GAME_KINDS, type GameDraft, type GameKind } from "../src/lib/games/types";

vi.mock("@/hooks/use-language", async () => {
  const { t } = await import("../src/lib/i18n");
  return { useLanguage: () => ({ t: (k: string) => t(k, "pt"), lang: "pt" }) };
});

const base = (kind: GameKind, content: unknown): GameDraft =>
  ({
    kind,
    title: `Jogo ${kind}`,
    description: "",
    content,
    settings: { reveal_answers: true },
  }) as GameDraft;
const DRAFTS: Record<GameKind, GameDraft> = {
  crossword: base("crossword", {
    entries: [
      { id: "a", answer: "teacher", clue: "Professor" },
      { id: "b", answer: "each", clue: "Cada" },
    ],
  }),
  wordsearch: base("wordsearch", {
    words: [
      { id: "a", text: "cat" },
      { id: "b", text: "dog" },
    ],
  }),
  matching: base("matching", {
    pairs: [
      { id: "p1", term: "cat", match: "gato" },
      { id: "p2", term: "dog", match: "cachorro" },
    ],
  }),
  memory: base("memory", {
    pairs: [
      { id: "p1", term: "sun", match: "sol" },
      { id: "p2", term: "moon", match: "lua" },
    ],
  }),
  quiz: base("quiz", {
    questions: [
      { id: "q1", prompt: "Qual é a cor do céu?", options: ["Verde", "Azul", "Rosa"], correct: 1 },
    ],
  }),
  flashcards: base("flashcards", { cards: [{ id: "k1", front: "hello", back: "olá" }] }),
  wheel: base("wheel", {
    items: [
      { id: "a", text: "Sing" },
      { id: "b", text: "Dance" },
    ],
  }),
  anagram: base("anagram", { words: [{ id: "w1", word: "cat", hint: "gato" }] }),
  word_order: base("word_order", { sentences: [{ id: "s1", text: "I like cats" }] }),
  cloze: base("cloze", { sentences: [{ id: "c1", text: "I [am] happy." }] }),
  groups: base("groups", {
    groups: [
      { id: "ga", name: "Animais" },
      { id: "gf", name: "Comida" },
    ],
    items: [
      { id: "i1", text: "dog", group: "ga" },
      { id: "i2", text: "bread", group: "gf" },
    ],
  }),
  true_false: base("true_false", {
    statements: [{ id: "s1", text: "O céu é verde.", value: false }],
  }),
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = async (kind: GameKind) => {
  const draft = prepareDraft(DRAFTS[kind], 3).draft;
  await act(async () => {
    root.render(
      createElement(GameRunner, {
        game: toPlayable(draft, "g1"),
        check: localChecker(draft, "g1"),
      }),
    );
  });
};
const button = (text: string) => {
  const found = [...host.querySelectorAll("button")].find((b) =>
    b.textContent?.trim().includes(text),
  );
  if (!found) throw new Error(`button "${text}" not found in: ${host.textContent}`);
  return found;
};
const click = async (el: Element) => {
  await act(async () => {
    (el as HTMLElement).click();
  });
};

describe("interactive game players", () => {
  it("every one of the 12 kinds renders its title and translated controls (no raw keys)", async () => {
    for (const kind of GAME_KINDS) {
      await render(kind);
      expect(host.textContent, kind).toContain(`Jogo ${kind}`);
      expect(host.textContent, kind).not.toContain("interactiveGames.");
      expect(host.querySelectorAll("button").length, kind).toBeGreaterThan(0);
    }
  });

  it("quiz: gives feedback, scores, finishes and restarts", async () => {
    await render("quiz");
    expect(host.textContent).not.toContain("Correto");
    await click(button("Rosa"));
    expect(host.querySelector("[aria-live]")?.textContent).toMatch(/Azul/); // answer revealed only after answering
    await click(button("Próxima"));
    expect(host.querySelector("[data-testid=game-score]")?.textContent).toContain("0");
    await click(button("Jogar de novo"));
    expect(host.textContent).toContain("Qual é a cor do céu?");
    await click(button("Azul"));
    await click(button("Próxima"));
    expect(host.querySelector("[data-testid=game-score]")?.textContent).toMatch(/1.*1/);
  });

  it("true/false and matching reach the result screen through real clicks", async () => {
    await render("true_false");
    await click(button("Falso"));
    await click(button("Próxima"));
    expect(host.querySelector("[data-testid=game-score]")?.textContent).toMatch(/1.*1/);

    await render("matching");
    for (const [term, match] of [
      ["cat", "gato"],
      ["dog", "cachorro"],
    ]) {
      await click(button(term));
      await click(button(match));
    }
    expect(host.querySelector("[data-testid=game-score]")?.textContent).toMatch(/2.*2/);
  });
});
