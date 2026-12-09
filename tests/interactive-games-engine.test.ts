import { describe, expect, it } from "vitest";
import { emptyDraft } from "../src/lib/games/catalog";
import { blankAccepts, clozeError, parseCloze } from "../src/lib/games/cloze";
import {
  CROSSWORD_ATTEMPTS,
  crosswordSolution,
  generateCrossword,
  verifyCrossword,
} from "../src/lib/games/crossword";
import { checkAnswer, toPlayData } from "../src/lib/games/play";
import { seededRng, shuffle, shuffleChanged } from "../src/lib/games/random";
import { letterList, letters, normAnswer, tokens } from "../src/lib/games/text";
import { mainItems, prepareDraft, validateGame } from "../src/lib/games/validate";
import { generateWordsearch, lineCells, matchSelection } from "../src/lib/games/wordsearch";
import {
  GAME_KINDS,
  type GameContent,
  type GameDraft,
  type GameKind,
} from "../src/lib/games/types";

const draft = <K extends GameKind>(kind: K, content: GameContent<K>, settings = {}): GameDraft => ({
  kind,
  title: "Teste",
  description: "",
  content,
  settings: { reveal_answers: true, ...settings },
});
const ready = (d: GameDraft) => {
  const p = prepareDraft(d, 7);
  return { draft: p.draft, issues: [...(p.issue ? [p.issue] : []), ...validateGame(p.draft)] };
};
const SECRET = "game-1";

/** One valid example per kind (English + accented content). */
const examples: Record<GameKind, GameDraft> = {
  crossword: draft("crossword", {
    entries: [
      { id: "a", answer: "teacher", clue: "Professor" },
      { id: "b", answer: "each", clue: "Cada" },
      { id: "c", answer: "chair", clue: "Cadeira" },
      { id: "d", answer: "maçã", clue: "Apple" },
    ],
  }),
  wordsearch: draft(
    "wordsearch",
    {
      words: [
        { id: "a", text: "cat" },
        { id: "b", text: "ice cream" },
        { id: "c", text: "avião" },
      ],
    },
    { diagonal: true, reverse: true, size: 0 },
  ),
  matching: draft("matching", {
    pairs: [
      { id: "p1", term: "cat", match: "gato" },
      { id: "p2", term: "dog", match: "cachorro" },
    ],
  }),
  memory: draft("memory", {
    pairs: [
      { id: "p1", term: "sun", match: "sol" },
      { id: "p2", term: "sun", match: "sol" },
      { id: "p3", term: "moon", match: "lua" },
    ],
  }),
  quiz: draft("quiz", {
    questions: [{ id: "q1", prompt: "Red?", options: ["Azul", "Vermelho", "Verde"], correct: 1 }],
  }),
  flashcards: draft("flashcards", { cards: [{ id: "k1", front: "hello", back: "olá" }] }),
  wheel: draft("wheel", {
    items: [
      { id: "a", text: "Sing" },
      { id: "b", text: "Dance" },
    ],
  }),
  anagram: draft("anagram", { words: [{ id: "w1", word: "Coração", hint: "heart" }] }),
  word_order: draft("word_order", { sentences: [{ id: "s1", text: "Where are you from?" }] }),
  cloze: draft("cloze", { sentences: [{ id: "c1", text: "I [am|'m] on the [avião|aviao]." }] }),
  groups: draft("groups", {
    groups: [
      { id: "ga", name: "Animals" },
      { id: "gf", name: "Food" },
    ],
    items: [
      { id: "i1", text: "dog", group: "ga" },
      { id: "i2", text: "bread", group: "gf" },
    ],
  }),
  true_false: draft("true_false", {
    statements: [{ id: "s1", text: "The sky is green.", value: false }],
  }),
};

describe("text rules", () => {
  it("normalizes answers (case, spaces, NFC) but keeps accents", () => {
    expect(normAnswer("  Avião   Grande ")).toBe("avião grande");
    expect(normAnswer("Avião")).toBe(normAnswer("Avião")); // decomposed input
    expect(normAnswer("aviao")).not.toBe(normAnswer("avião"));
    expect(letters("ice-cream o'clock")).toBe("ICECREAMOCLOCK");
    expect(letterList("maçã")).toEqual(["M", "A", "Ç", "Ã"]);
    expect(tokens("  Where   are you from? ")).toEqual(["Where", "are", "you", "from?"]);
  });

  it("shuffles really and avoids the original order when possible", () => {
    const rng = seededRng(3);
    const list = [1, 2, 3, 4, 5, 6];
    expect(shuffle(list, rng).sort()).toEqual(list);
    for (let i = 0; i < 50; i++)
      expect(shuffleChanged(["a", "b", "c"], Object.is, seededRng(i))).not.toEqual(["a", "b", "c"]);
    expect(shuffleChanged(["x", "x"])).toEqual(["x", "x"]); // nothing else exists
    const firsts = new Set(
      Array.from({ length: 40 }, (_, i) => shuffle([1, 2, 3, 4], seededRng(i))[0]),
    );
    expect(firsts.size).toBeGreaterThan(2); // no fixed position for the answer
  });
});

describe("crossword", () => {
  it("builds a connected grid when every word shares letters with another", () => {
    const entries = (examples.crossword.content as GameContent<"crossword">).entries;
    for (let seed = 1; seed < 15; seed++) {
      const result = generateCrossword(entries, seed);
      expect(result.ok).toBe(true);
      expect(verifyCrossword(entries, result.layout)).toBe(true);
      const grid = crosswordSolution(entries, result.layout!);
      expect(grid.flat().filter(Boolean).length).toBeLessThan(
        entries.reduce((n, e) => n + letterList(e.answer).length, 0),
      ); // crossings share cells
    }
  });

  /**
   * Legibility of a layout: every horizontal/vertical run of 2+ letters is exactly one placed word
   * (no accidental words from touching words), every entry is placed once and the grid is compact.
   */
  const assertLegible = (entries: { id: string; answer: string }[], seed: number) => {
    const result = generateCrossword(entries, seed);
    expect(result.ok).toBe(true);
    const layout = result.layout!;
    expect(verifyCrossword(entries, layout)).toBe(true);
    expect(layout.placements.map((p) => p.id).sort()).toEqual(entries.map((e) => e.id).sort());
    const grid = crosswordSolution(entries, layout);
    const words = new Set(
      layout.placements.map((p) => {
        const e = entries.find((x) => x.id === p.id)!;
        return `${p.dir}:${p.row}:${p.col}:${letterList(e.answer).join("")}`;
      }),
    );
    for (const dir of ["across", "down"] as const) {
      const outer = dir === "across" ? layout.rows : layout.cols;
      const inner = dir === "across" ? layout.cols : layout.rows;
      for (let o = 0; o < outer; o++) {
        let run = "";
        let start = 0;
        for (let i = 0; i <= inner; i++) {
          const cell = i < inner ? (dir === "across" ? grid[o][i] : grid[i][o]) : null;
          if (cell) {
            if (!run) start = i;
            run += cell;
          } else {
            if (run.length >= 2) {
              const [r, c] = dir === "across" ? [o, start] : [start, o];
              expect(words.has(`${dir}:${r}:${c}:${run}`)).toBe(true);
            }
            run = "";
          }
        }
      }
    }
    const letters = entries.reduce((n, e) => n + letterList(e.answer).length, 0);
    // compact: no huge empty areas between groups of words
    expect(layout.rows * layout.cols).toBeLessThanOrEqual(Math.max(30, letters * 4));
    return result;
  };

  it("crosses words that share letters", () => {
    const entries = ["teacher", "each", "reach", "cheat"].map((answer, i) => ({
      id: `w${i}`,
      answer,
    }));
    for (let seed = 1; seed < 10; seed++) expect(assertLegible(entries, seed).islands).toBe(0);
  });

  it("places words with no letters in common as separate islands (all words, all clues)", () => {
    const entries = [
      { id: "a", answer: "cat" },
      { id: "b", answer: "dog" },
      { id: "c", answer: "fizz" },
    ];
    for (let seed = 1; seed < 10; seed++) expect(assertLegible(entries, seed).islands).toBe(2);
    const { draft: d, issues } = ready(
      draft("crossword", {
        entries: [
          { id: "a", answer: "cat", clue: "x" },
          { id: "b", answer: "dog", clue: "y" },
        ],
      }),
    );
    expect(issues).toEqual([]);
    const play = toPlayData(d, SECRET) as { words: { clue: string }[] };
    expect(play.words.map((w) => w.clue).sort()).toEqual(["x", "y"]);
  });

  it("mixes connected and disconnected words, crossing as many as possible", () => {
    const entries = ["teacher", "each", "reach", "dog", "moon", "fizz"].map((answer, i) => ({
      id: `w${i}`,
      answer,
    }));
    for (let seed = 1; seed < 10; seed++) {
      // teacher/each/reach cross; dog/moon cross (o); fizz alone ⇒ at most 2 islands
      expect(assertLegible(entries, seed).islands).toBeLessThanOrEqual(2);
    }
  });

  it("handles many words and repeated letters", () => {
    const answers = [
      "banana",
      "anagram",
      "llama",
      "letter",
      "settee",
      "bookkeeper",
      "mississippi",
      "coffee",
      "jazz",
      "fuzz",
      "pizza",
      "lynx",
      "rhythm",
      "queue",
      "kiwi",
      "vodka",
      "glyph",
      "crypt",
      "nymph",
      "wombat",
    ];
    const entries = answers.map((answer, i) => ({ id: `m${i}`, answer }));
    const t0 = Date.now();
    for (let seed = 1; seed < 4; seed++) assertLegible(entries, seed);
    expect(Date.now() - t0).toBeLessThan(6000);
    const twins = [
      { id: "a", answer: "aaa" },
      { id: "b", answer: "aa" },
      { id: "c", answer: "zz" },
    ];
    for (let seed = 1; seed < 6; seed++) assertLegible(twins, seed);
  });

  it("verify catches tampered layouts and the generator stays bounded", () => {
    const entries = [
      { id: "a", answer: "teacher" },
      { id: "b", answer: "each" },
    ];
    const ok = generateCrossword(entries, 2).layout!;
    expect(
      verifyCrossword(entries, {
        ...ok,
        placements: ok.placements.map((p) => ({ ...p, row: p.row + 5 })),
      }),
    ).toBe(false);
    expect(verifyCrossword(entries, { ...ok, placements: [ok.placements[0]] })).toBe(false);
    const many = Array.from({ length: 20 }, (_, i) => ({
      id: `w${i}`,
      answer: "abcdefghijklmno".slice(0, 3 + (i % 10)),
    }));
    const t0 = Date.now();
    generateCrossword(many, 9);
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(CROSSWORD_ATTEMPTS).toBeLessThanOrEqual(60);
  });
});

describe("word search", () => {
  it("places every word in allowed directions and fills the grid", () => {
    const words = [
      { id: "a", text: "cat" },
      { id: "b", text: "ice cream" },
      { id: "c", text: "avião" },
    ];
    const r = generateWordsearch(words, { diagonal: false, reverse: false }, 4);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(
      r.layout.rows.every(
        (row) => row.length === r.layout.size && row.every((c) => c.length === 1),
      ),
    ).toBe(true);
    for (const p of r.layout.placements) {
      expect(p.dc >= 0 && p.dr >= 0 && !(p.dr && p.dc)).toBe(true);
      const w = letterList(words.find((x) => x.id === p.id)!.text);
      expect(w.map((_, i) => r.layout.rows[p.row + p.dr * i][p.col + p.dc * i]).join("")).toBe(
        w.join(""),
      );
    }
  });

  it("rejects words longer than the grid and impossible inputs without looping", () => {
    const tooLong = generateWordsearch([{ id: "a", text: "extraordinarily" }], { size: 8 }, 1);
    expect(tooLong).toEqual({ ok: false, error: { code: "wordTooLong", id: "a" } });
    const crowded = Array.from({ length: 15 }, (_, i) => ({
      id: `w${i}`,
      text: "QWXZYKJVBP".slice(0, 6) + String.fromCharCode(65 + i).repeat(2),
    }));
    const t0 = Date.now();
    const r = generateWordsearch(crowded, { size: 6 }, 1);
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(r.ok).toBe(false);
    const { issues } = ready(
      draft(
        "wordsearch",
        {
          words: [
            { id: "a", text: "extraordinarily" },
            { id: "b", text: "cat" },
          ],
        },
        { size: 8 },
      ),
    );
    expect(issues.map((i) => i.key)).toContain("wordsearch_wordTooLong");
  });

  it("reads selections in both directions and only straight lines", () => {
    const rows = [
      ["C", "A", "T"],
      ["X", "O", "Y"],
      ["Q", "W", "G"],
    ];
    expect(lineCells([0, 0], [2, 2])).toEqual([
      [0, 0],
      [1, 1],
      [2, 2],
    ]);
    expect(lineCells([0, 0], [1, 2])).toBeNull();
    expect(matchSelection(rows, lineCells([0, 2], [0, 0])!, ["dog", "cat"], new Set())).toBe(1);
    expect(matchSelection(rows, lineCells([0, 0], [2, 2])!, ["COG"], new Set())).toBe(0);
    expect(matchSelection(rows, lineCells([0, 0], [0, 2])!, ["cat"], new Set([0]))).toBe(-1);
  });
});

describe("validation", () => {
  it("accepts one valid example of each of the 12 kinds", () => {
    for (const kind of GAME_KINDS) {
      const { issues } = ready(examples[kind]);
      expect({ kind, issues }).toEqual({ kind, issues: [] });
    }
  });

  it("empty templates are never ready (but can be drafts)", () => {
    for (const kind of GAME_KINDS) {
      const { issues } = ready({ ...emptyDraft(kind), title: "x" });
      expect(issues.length, kind).toBeGreaterThan(0);
    }
  });

  it("reports the specific problems teachers can fix", () => {
    const keys = (d: GameDraft) => ready(d).issues.map((i) => i.key);
    expect(keys(draft("matching", { pairs: [{ id: "a", term: "cat", match: "gato" }] }))).toContain(
      "notEnoughItems",
    );
    expect(
      keys(
        draft("quiz", { questions: [{ id: "q", prompt: "x", options: ["a", "A "], correct: 0 }] }),
      ),
    ).toContain("optionsDuplicate");
    expect(
      keys(
        draft("quiz", { questions: [{ id: "q", prompt: "x", options: ["a", "b"], correct: 5 }] }),
      ),
    ).toContain("correctRequired");
    expect(keys(draft("cloze", { sentences: [{ id: "c", text: "No blanks here." }] }))).toContain(
      "noBlank",
    );
    expect(keys(draft("cloze", { sentences: [{ id: "c", text: "Bad [bracket." }] }))).toContain(
      "brackets",
    );
    expect(keys(draft("word_order", { sentences: [{ id: "s", text: "Hello" }] }))).toContain(
      "sentenceWords",
    );
    expect(keys(draft("anagram", { words: [{ id: "w", word: "aaa" }] }))).toContain(
      "anagramSameLetters",
    );
    expect(
      keys(
        draft("groups", {
          groups: [{ id: "g", name: "A" }],
          items: [
            { id: "i", text: "x", group: "g" },
            { id: "j", text: "y", group: "zz" },
          ],
        }),
      ),
    ).toEqual(expect.arrayContaining(["groupsCount", "groupRequired"]));
    expect(
      keys(
        draft("matching", {
          pairs: [
            { id: "a", term: "x", match: "", image_url: "http://insecure" },
            { id: "b", term: "y", match: "z" },
          ],
        }),
      ),
    ).toContain("imageUrlInvalid");
    expect(keys({ ...examples.quiz, title: "  " })).toContain("titleRequired");
    expect(mainItems("groups", examples.groups.content)).toHaveLength(2);
  });
});

describe("validation robustness (same rules as interactive_game_ready_error)", () => {
  it("never crashes on content edited outside the editor and flags ids/settings", () => {
    const bad: GameDraft[] = [
      draft("quiz", { questions: { a: 1 } } as never),
      draft("flashcards", { cards: ["x"] } as never),
      draft("quiz", { questions: [{ id: "q", prompt: "x", options: "ab", correct: 0 }] } as never),
      draft("wheel", {
        items: [
          { id: "a b", text: "x" },
          { id: "b", text: "y" },
        ],
      }),
      draft("true_false", {
        statements: [
          { id: "s", text: "x", value: true },
          { id: "s", text: "y", value: false },
        ],
      }),
    ];
    for (const d of bad) expect(() => validateGame(d)).not.toThrow();
    for (const d of bad) expect(validateGame(d).length).toBeGreaterThan(0);
    expect(
      validateGame(
        draft("wheel", {
          items: [
            { id: "a b", text: "x" },
            { id: "b", text: "y" },
          ],
        }),
      ).map((i) => i.key),
    ).toContain("itemIds");
    expect(
      validateGame({ ...examples.quiz, settings: { reveal_answers: "yes" as never } }).map(
        (i) => i.key,
      ),
    ).toContain("settings");
  });
});

describe("public projection never carries answer keys", () => {
  const play = (kind: GameKind) => JSON.stringify(toPlayData(ready(examples[kind]).draft, SECRET));
  it("hides correct options, values, pairings, blanks, groups and words", () => {
    expect(play("quiz")).not.toContain("correct");
    expect(play("true_false")).not.toMatch(/value|false|true/);
    expect(play("cloze")).not.toMatch(/avião|aviao|"am"/);
    expect(
      JSON.stringify((toPlayData(examples.groups, SECRET) as { items: unknown }).items),
    ).not.toContain("group");
    expect(play("crossword")).not.toMatch(/TEACHER|teacher|answer/);
    expect(play("anagram")).not.toContain("CORAÇÃO");
    const order = toPlayData(examples.word_order, SECRET) as { sentences: { tokens: string[] }[] };
    expect(order.sentences[0].tokens.join(" ")).not.toBe("Where are you from?");
    expect(order.sentences[0].tokens.sort()).toEqual(["Where", "are", "from?", "you"].sort());
    const m = toPlayData(examples.matching, SECRET) as { right: { id: string }[] };
    expect(m.right.map((r) => r.id)).not.toContain("p1");
  });

  it("keeps cloze text around blanks", () => {
    expect(parseCloze("I [am|'m] on the [avião|aviao].")).toEqual({
      texts: ["I ", " on the ", "."],
      blanks: [
        ["am", "'m"],
        ["avião", "aviao"],
      ],
    });
    expect(clozeError("[ ]")).toBe("emptyBlank");
  });
});

describe("answer checking (mirrors interactive_game_check)", () => {
  const c = (kind: GameKind, req: Parameters<typeof checkAnswer>[2]) =>
    checkAnswer(ready(examples[kind]).draft, SECRET, req);
  it("grades every checked kind and reveals the answer only after answering", () => {
    expect(c("quiz", { kind: "quiz", question: "q1", option: 1 })).toEqual({
      correct: true,
      solution: 1,
    });
    expect(c("quiz", { kind: "quiz", question: "q1", option: 0 }).correct).toBe(false);
    expect(
      checkAnswer({ ...examples.quiz, settings: { reveal_answers: false } }, SECRET, {
        kind: "quiz",
        question: "q1",
        option: 0,
      }).solution,
    ).toBeUndefined();
    expect(c("true_false", { kind: "true_false", statement: "s1", value: false }).correct).toBe(
      true,
    );
    expect(c("anagram", { kind: "anagram", word: "w1", text: "coração" }).correct).toBe(true);
    expect(c("anagram", { kind: "anagram", word: "w1", text: "coracao" }).correct).toBe(false);
    expect(
      c("word_order", {
        kind: "word_order",
        sentence: "s1",
        tokens: ["Where", "are", "you", "from?"],
      }).correct,
    ).toBe(true);
    expect(
      c("word_order", {
        kind: "word_order",
        sentence: "s1",
        tokens: ["are", "Where", "you", "from?"],
      }).correct,
    ).toBe(false);
    expect(c("groups", { kind: "groups", item: "i1", group: "gf" })).toEqual({
      correct: false,
      solution: "ga",
    });
  });

  it("cloze accepts alternatives, case and spaces; empty blanks fail", () => {
    expect(c("cloze", { kind: "cloze", sentence: "c1", answers: [" AM ", "Avião"] }).correct).toBe(
      true,
    );
    expect(c("cloze", { kind: "cloze", sentence: "c1", answers: ["'m", "aviao"] }).correct).toBe(
      true,
    );
    expect(
      c("cloze", { kind: "cloze", sentence: "c1", answers: ["", "avião"] }).results?.map(
        (r) => r.correct,
      ),
    ).toEqual([false, true]);
    expect(blankAccepts(["Brazil"], "brazil ")).toBe(true);
  });

  it("matching and memory use opaque ids; repeated memory pairs match each other", () => {
    const right = (id: string) =>
      (
        toPlayData(examples.matching, SECRET) as { right: { id: string; text: string }[] }
      ).right.find((r) => r.text === id)!.id;
    expect(c("matching", { kind: "matching", left: "p1", right: right("gato") }).correct).toBe(
      true,
    );
    expect(c("matching", { kind: "matching", left: "p1", right: right("cachorro") }).correct).toBe(
      false,
    );
    const cards = (toPlayData(examples.memory, SECRET) as { cards: { id: string; text: string }[] })
      .cards;
    const suns = cards.filter((x) => x.text === "sun").map((x) => x.id);
    const sols = cards.filter((x) => x.text === "sol").map((x) => x.id);
    const lua = cards.find((x) => x.text === "lua")!.id;
    expect(c("memory", { kind: "memory", a: suns[0], b: sols[1] }).correct).toBe(true);
    expect(c("memory", { kind: "memory", a: suns[1], b: sols[0] }).correct).toBe(true);
    expect(c("memory", { kind: "memory", a: suns[0], b: suns[1] }).correct).toBe(false);
    expect(c("memory", { kind: "memory", a: suns[0], b: lua }).correct).toBe(false);
    expect(c("memory", { kind: "memory", a: suns[0], b: suns[0] }).correct).toBe(false);
  });

  it("crossword grades word by word and reveals only when the student gives up", () => {
    const answers = [
      { word: "a", text: "TEACHER" },
      { word: "b", text: "eech" },
    ];
    const res = c("crossword", { kind: "crossword", answers });
    expect(res.correct).toBe(false);
    expect(res.results).toEqual([
      { id: "a", correct: true },
      { id: "b", correct: false },
    ]);
    // an empty "Verificar" must not leak the grid
    expect(
      JSON.stringify(c("crossword", { kind: "crossword", answers: [{ word: "a", text: "" }] })),
    ).not.toContain("TEACHER");
    expect(c("crossword", { kind: "crossword", answers, reveal: true }).results).toEqual([
      { id: "a", correct: true, solution: "TEACHER" },
      { id: "b", correct: false, solution: "EACH" },
    ]);
    const hidden = { ...ready(examples.crossword).draft, settings: { reveal_answers: false } };
    expect(
      JSON.stringify(checkAnswer(hidden, SECRET, { kind: "crossword", answers, reveal: true })),
    ).not.toContain("solution");
  });
});
