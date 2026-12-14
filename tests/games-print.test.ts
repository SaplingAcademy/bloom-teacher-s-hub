import { describe, expect, it } from "vitest";
import { prepareDraft } from "../src/lib/games/validate";
import { toPlayData } from "../src/lib/games/play";
import { isImmersivePlayRoute } from "../src/lib/games/play-route";
import {
  buildPrintDocument,
  printData,
  printUnavailable,
  type PrintLabels,
} from "../src/lib/games/print";
import { GAME_KINDS, type GameDraft, type GameKind } from "../src/lib/games/types";

const base = (kind: GameKind, content: unknown): GameDraft =>
  ({ kind, title: `Jogo ${kind}`, description: "", content, settings: { reveal_answers: true } }) as GameDraft;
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

const labels: PrintLabels = {
  name: "Nome", date: "Data", hint: "Dica", across: "Horizontais", down: "Verticais", words: "Palavras",
  trueShort: "V", falseShort: "F",
  instructions: Object.fromEntries(GAME_KINDS.map((k) => [k, `instr-${k}`])) as Record<GameKind, string>,
};
// Ready drafts as saved (crossword/wordsearch grids generated at save time, deterministic seed).
const ready = (k: GameKind) => ({ ...prepareDraft(DRAFTS[k], 7).draft, id: `game-${k}` });
const doc = (k: GameKind, name = false, date = false) => {
  const d = ready(k);
  return buildPrintDocument({ kind: k, title: d.title, description: d.description, data: printData(d), options: { name, date }, labels });
};

describe("printable activities", () => {
  it("every engine has a printable version built from its blueprint", () => {
    for (const k of GAME_KINDS) {
      const d = ready(k);
      expect(printUnavailable(k, printData(d)), k).toBeNull();
      const html = doc(k);
      expect(html, k).toContain(`<h1>Jogo ${k}</h1>`);
      expect(html, k).toContain(`instr-${k}`);
      expect(html).toContain("@page { size: A4 portrait");
      expect(html).not.toMatch(/<button|<input|<script/);
    }
  });

  it("uses the players' answer-free projection (deterministic, no answer keys)", () => {
    for (const k of GAME_KINDS) expect(doc(k)).toBe(doc(k));
    const m = ready("matching");
    const right = toPlayData(m, m.id) as { right: { text: string }[] };
    const html = doc("matching");
    const order = right.right.map((r) => html.indexOf(`class="grow">${r.text}</span></li>`));
    expect(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1]))).toBe(true);
    // quiz: no option is marked; true/false: no value is printed
    expect(doc("quiz")).not.toMatch(/correct|checked|✓/);
    expect(doc("true_false").split("instr-true_false")[1]).not.toMatch(/true|false|verdadeir/i);
    // anagram letters are sorted (never the word itself); cloze hides the bracketed answer
    expect(doc("anagram")).not.toContain(">cat<");
    expect(doc("cloze")).not.toContain("[am]");
    expect(doc("cloze")).not.toMatch(/>am</);
  });

  it("name/date lines: none, name only, date only, both", () => {
    expect(doc("quiz")).not.toContain('class="fields"');
    expect(doc("quiz", true)).toContain("Nome: <span");
    expect(doc("quiz", true)).not.toContain("Data:");
    expect(doc("quiz", false, true)).toContain("Data: <span");
    expect(doc("quiz", false, true)).not.toContain("Nome:");
    const both = doc("quiz", true, true);
    expect(both).toContain("Nome:");
    expect(both).toMatch(/Data: <span class="u d"><\/span> \/ <span class="u d"><\/span> \/ <span class="u y"><\/span>/);
    expect(both).toContain('<div class="brand">');
  });

  it("escapes text and prints only http(s) images", () => {
    const d = { ...ready("matching"), title: "<b>x</b>" } as GameDraft & { id: string };
    (d.content as { pairs: { image_url?: string }[] }).pairs[0].image_url = "javascript:alert(1)";
    (d.content as { pairs: { image_url?: string }[] }).pairs[1].image_url = "https://img.example/cat.png";
    const html = buildPrintDocument({ kind: "matching", title: d.title, description: "", data: printData(d), options: { name: false, date: false }, labels });
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(html).not.toContain("javascript:");
    expect(html).toContain('<img class="pic" src="https://img.example/cat.png"');
  });

  it("games that cannot be printed say why instead of producing empty sheets", () => {
    const noGrid = { ...DRAFTS.crossword, id: "x" };
    expect(printUnavailable("crossword", printData(noGrid))).toBe("layoutMissing");
    expect(printUnavailable("wordsearch", printData({ ...DRAFTS.wordsearch, id: "x" }))).toBe("layoutMissing");
    expect(printUnavailable("quiz", printData({ ...base("quiz", { questions: [] }), id: "x" }))).toBe("empty");
  });

  it("only the play route is immersive", () => {
    expect(isImmersivePlayRoute("/jogos/123/jogar")).toBe(true);
    expect(isImmersivePlayRoute("/jogos/123/jogar/")).toBe(true);
    expect(isImmersivePlayRoute("/jogos/123/editar")).toBe(false);
    expect(isImmersivePlayRoute("/jogos")).toBe(false);
    expect(isImmersivePlayRoute("/jogar/token")).toBe(false);
  });
});

describe("paper never shows the answer order", () => {
  it("word order / anagram / matching keep the neutral order unless it equals the answer", async () => {
    const { unsolvedOrder } = await import("../src/lib/games/print");
    expect(unsolvedOrder(["I", "like", "cats"], ["I", "like", "cats"])).toEqual(["like", "cats", "I"]);
    expect(unsolvedOrder(["cats", "I", "like"], ["I", "like", "cats"])).toEqual(["cats", "I", "like"]);
    expect(unsolvedOrder(["a", "a"], ["a", "a"])).toEqual(["a", "a"]);
    for (let seed = 0; seed < 40; seed++) {
      const d = { ...base("word_order", { sentences: [{ id: "s", text: "I like green apples" }] }), id: `g${seed}` };
      const t = (printData(d) as { sentences: { tokens: string[] }[] }).sentences[0].tokens;
      expect(t.join(" ")).not.toBe("I like green apples");
      expect([...t].sort()).toEqual(["I", "apples", "green", "like"]);
      const a = { ...base("anagram", { words: [{ id: "w", word: "abc" }] }), id: `g${seed}` };
      expect((printData(a) as { words: { letters: string[] }[] }).words[0].letters.join("")).not.toBe("abc");
    }
  });
});
