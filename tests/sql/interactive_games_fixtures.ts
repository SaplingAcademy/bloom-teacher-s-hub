/**
 * Parity fixtures for interactive_game_ready_error (SQL) vs validateGame (TypeScript).
 * Prints SQL rows `(name, kind, content, settings, ts_ok)`; tests/sql/interactive_games.test.sql
 * checks that the database accepts "ready" exactly when the editor does.
 * Run by tests/sql/interactive_games.run.sh with bun. Never touches a real database.
 */
import { generateCrossword } from "../../src/lib/games/crossword";
import { seededRng, shuffle } from "../../src/lib/games/random";
import { prepareDraft, validateGame } from "../../src/lib/games/validate";
import type { GameDraft, GameKind } from "../../src/lib/games/types";

type Case = { name: string; draft: GameDraft; prepare?: boolean };
const d = (kind: GameKind, content: unknown, settings: Record<string, unknown> = {}): GameDraft =>
  ({
    kind,
    title: "Fixture",
    description: "",
    content,
    settings: { reveal_answers: true, ...settings },
  }) as GameDraft;
const cases: Case[] = [];
const add = (name: string, draft: GameDraft, prepare = false) =>
  cases.push({ name, draft, prepare });
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

// ---------- valid baselines (one or more per kind) ----------
const base: Record<GameKind, GameDraft> = {
  crossword: d("crossword", {
    entries: [
      { id: "a", answer: "teacher", clue: "Professor" },
      { id: "b", answer: "each", clue: "Cada" },
      { id: "c", answer: "chair", clue: "Cadeira" },
      { id: "e", answer: "maçã", clue: "Apple" },
    ],
  }),
  wordsearch: d(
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
  matching: d("matching", {
    pairs: [
      { id: "p1", term: "cat", match: "gato" },
      { id: "p2", term: "dog", match: "", image_url: "https://example.com/dog.png" },
    ],
  }),
  memory: d("memory", {
    pairs: [
      { id: "p1", term: "sun", match: "sol" },
      { id: "p2", term: "sun", match: "sol" },
      { id: "p3", term: "moon", match: "lua" },
    ],
  }),
  quiz: d("quiz", {
    questions: [
      { id: "q1", prompt: "Red?", options: ["Azul", "Vermelho", "Verde"], correct: 1 },
      { id: "q2", prompt: "Two?", options: ["2", "3"], correct: 0 },
    ],
  }),
  flashcards: d("flashcards", { cards: [{ id: "k1", front: "hello", back: "olá" }] }),
  wheel: d(
    "wheel",
    {
      items: [
        { id: "a", text: "Sing" },
        { id: "b", text: "Dance" },
      ],
    },
    { remove_after_spin: true },
  ),
  anagram: d("anagram", {
    words: [
      { id: "w1", word: "Coração", hint: "heart" },
      { id: "w2", word: "o'clock", hint: "" },
    ],
  }),
  word_order: d("word_order", { sentences: [{ id: "s1", text: "Where are   you from?" }] }),
  cloze: d("cloze", { sentences: [{ id: "c1", text: "I [am|'m] on the [avião|aviao]." }] }),
  groups: d("groups", {
    groups: [
      { id: "ga", name: "Animals" },
      { id: "gf", name: "Food" },
    ],
    items: [
      { id: "i1", text: "dog", group: "ga" },
      { id: "i2", text: "bread", group: "gf" },
    ],
  }),
  true_false: d("true_false", {
    statements: [{ id: "s1", text: "The sky is green.", value: false }],
  }),
};
for (const [kind, draft] of Object.entries(base)) add(`valid ${kind}`, draft, true);

// ---------- generated layouts across seeds ----------
const vocab = [
  "teacher",
  "student",
  "school",
  "pencil",
  "eraser",
  "ruler",
  "chair",
  "table",
  "board",
  "lesson",
  "homework",
  "notebook",
  "maçã",
  "coração",
  "avião",
  "class",
  "paper",
  "marker",
];
for (let seed = 1; seed <= 25; seed++) {
  const rng = seededRng(seed);
  const words = shuffle(vocab, rng).slice(0, 3 + (seed % 8));
  add(
    `crossword seed ${seed}`,
    d("crossword", {
      entries: words.map((w, i) => ({ id: `e${i}`, answer: w, clue: `clue ${i}` })),
    }),
    true,
  );
  add(
    `wordsearch seed ${seed}`,
    d(
      "wordsearch",
      { words: words.map((w, i) => ({ id: `w${i}`, text: w })) },
      { diagonal: seed % 2 === 0, reverse: seed % 3 === 0, size: seed % 4 === 0 ? 14 : 0 },
    ),
    true,
  );
}

// ---------- invalid mutations ----------
const mut = (name: string, kind: GameKind, fn: (c: any, s: any) => void, prepare = true) => {
  const draft = clone(prepare ? prepareDraft(base[kind], 5).draft : base[kind]);
  fn(draft.content, draft.settings);
  add(name, draft, false);
};
// common
mut("empty list", "quiz", (c) => (c.questions = []));
mut("list not array", "quiz", (c) => (c.questions = { a: 1 }));
mut(
  "too many quiz items",
  "quiz",
  (c) => (c.questions = Array.from({ length: 41 }, (_, i) => ({ ...c.questions[0], id: `q${i}` }))),
);
mut("duplicate ids", "true_false", (c) => c.statements.push({ ...c.statements[0] }));
mut("id with spaces", "wheel", (c) => (c.items[0].id = "a b"));
mut("numeric id", "wheel", (c) => (c.items[0].id = 7));
mut("item not object", "flashcards", (c) => (c.cards[0] = "x"));
mut("bad setting type", "quiz", (_c, s) => (s.reveal_answers = "yes"));
mut("bad size setting", "wordsearch", (_c, s) => (s.size = 40));
// crossword
mut("crossword one letter", "crossword", (c) => (c.entries[0].answer = "a"));
mut("crossword digits", "crossword", (c) => (c.entries[0].answer = "abc1"));
mut("crossword blank clue", "crossword", (c) => (c.entries[1].clue = "  "));
mut("crossword no layout", "crossword", (c) => delete c.layout);
mut("crossword shifted word", "crossword", (c) => (c.layout.placements[1].row += 7));
mut("crossword out of grid", "crossword", (c) => (c.layout.rows = 1));
mut("crossword missing placement", "crossword", (c) => c.layout.placements.pop());
mut("crossword wrong letters", "crossword", (c) => (c.entries[0].answer = "teachar"));
mut("crossword bad dir", "crossword", (c) => (c.layout.placements[0].dir = "diag"));
mut(
  "crossword disconnected",
  "crossword",
  (c) => {
    c.entries = [
      { id: "x", answer: "cat", clue: "x" },
      { id: "y", answer: "dog", clue: "y" },
    ];
    c.layout = {
      rows: 3,
      cols: 3,
      placements: [
        { id: "x", row: 0, col: 0, dir: "across", number: 1 },
        { id: "y", row: 2, col: 0, dir: "across", number: 2 },
      ],
    };
  },
  false,
);
mut(
  "crossword same-direction overlap",
  "crossword",
  (c) => {
    c.entries = [
      { id: "x", answer: "tea", clue: "x" },
      { id: "y", answer: "eat", clue: "y" },
    ];
    c.layout = {
      rows: 1,
      cols: 4,
      placements: [
        { id: "x", row: 0, col: 0, dir: "across", number: 1 },
        { id: "y", row: 0, col: 1, dir: "across", number: 2 },
      ],
    };
  },
  false,
);
// wordsearch
mut("wordsearch word too long", "wordsearch", (c) => (c.words[0].text = "abcdefghijklmnopq"));
mut("wordsearch digits", "wordsearch", (c) => (c.words[0].text = "c4t"));
mut("wordsearch duplicate", "wordsearch", (c) => (c.words[1].text = "CAT"));
mut("wordsearch tampered letter", "wordsearch", (c) => {
  const p = c.layout.placements[0];
  const row = c.layout.rows[p.row];
  row[p.col] = row[p.col] === "Q" ? "Z" : "Q";
});
mut("wordsearch size mismatch", "wordsearch", (c) => (c.layout.size = c.layout.size - 1));
mut("wordsearch diagonal not allowed", "wordsearch", (c, s) => {
  s.diagonal = false;
  c.layout.placements[0].dr = 1;
  c.layout.placements[0].dc = 1;
});
mut("wordsearch zero direction", "wordsearch", (c) => {
  c.layout.placements[0].dr = 0;
  c.layout.placements[0].dc = 0;
});
mut("wordsearch two-letter cell", "wordsearch", (c) => (c.layout.rows[0][0] = "AB"));
// matching / memory
mut("matching blank term", "matching", (c) => (c.pairs[0].term = ""));
mut("matching no match no image", "matching", (c) => (c.pairs[1].image_url = null));
mut("matching http image", "matching", (c) => (c.pairs[1].image_url = "http://example.com/x.png"));
mut("matching one pair", "matching", (c) => c.pairs.pop());
mut(
  "memory too many pairs",
  "memory",
  (c) =>
    (c.pairs = Array.from({ length: 13 }, (_, i) => ({
      id: `p${i}`,
      term: `t${i}`,
      match: `m${i}`,
    }))),
);
mut("memory long match", "memory", (c) => (c.pairs[0].match = "x".repeat(201)));
// quiz
mut("quiz blank prompt", "quiz", (c) => (c.questions[0].prompt = " "));
mut("quiz one option", "quiz", (c) => (c.questions[0].options = ["a"]));
mut(
  "quiz seven options",
  "quiz",
  (c) => (c.questions[0].options = ["a", "b", "c", "d", "e", "f", "g"]),
);
mut("quiz blank option", "quiz", (c) => (c.questions[0].options[2] = ""));
mut("quiz duplicate options", "quiz", (c) => (c.questions[0].options[2] = " azul "));
mut("quiz correct out of range", "quiz", (c) => (c.questions[0].correct = 3));
mut("quiz correct as string", "quiz", (c) => (c.questions[0].correct = "1"));
mut("quiz correct negative", "quiz", (c) => (c.questions[0].correct = -1));
// others
mut("flashcards blank back", "flashcards", (c) => (c.cards[0].back = ""));
mut("wheel one item", "wheel", (c) => c.items.pop());
mut("wheel long text", "wheel", (c) => (c.items[0].text = "x".repeat(121)));
mut("anagram one letter", "anagram", (c) => (c.words[0].word = "a"));
mut("anagram same letters", "anagram", (c) => (c.words[0].word = "aaa"));
mut("anagram long hint", "anagram", (c) => (c.words[0].hint = "x".repeat(201)));
mut("word_order one word", "word_order", (c) => (c.sentences[0].text = "Hello"));
mut("word_order same word", "word_order", (c) => (c.sentences[0].text = "no NO no"));
mut("cloze no blank", "cloze", (c) => (c.sentences[0].text = "No blanks here."));
mut("cloze empty blank", "cloze", (c) => (c.sentences[0].text = "I [ | ] here."));
mut("cloze broken bracket", "cloze", (c) => (c.sentences[0].text = "I [am here."));
mut("cloze stray bracket", "cloze", (c) => (c.sentences[0].text = "I [am] here]."));
mut("groups one group", "groups", (c) => c.groups.pop());
mut("groups unknown group", "groups", (c) => (c.items[1].group = "zz"));
mut("groups duplicate names", "groups", (c) => (c.groups[1].name = " animals"));
mut("groups bad group id", "groups", (c) => (c.groups[0].id = "g a"));
mut("true_false string value", "true_false", (c) => (c.statements[0].value = "false"));
mut("true_false blank text", "true_false", (c) => (c.statements[0].text = ""));

// ---------- crosswords with words that do not cross: separate islands are valid ----------
add(
  "crossword words do not cross",
  d("crossword", {
    entries: [
      { id: "a", answer: "cat", clue: "x" },
      { id: "b", answer: "dog", clue: "y" },
    ],
  }),
  true,
);
add(
  "crossword connected and disconnected words",
  d("crossword", {
    entries: ["teacher", "each", "reach", "dog", "moon", "fizz"].map((answer, i) => ({
      id: `w${i}`,
      answer,
      clue: `c${i}`,
    })),
  }),
  true,
);
add(
  "crossword many words with repeated letters",
  d("crossword", {
    entries: [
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
    ].map((answer, i) => ({ id: `m${i}`, answer, clue: `c${i}` })),
  }),
  true,
);
// sanity: the generator always places every word
if (
  !generateCrossword(
    [
      { id: "a", answer: "cat" },
      { id: "b", answer: "dog" },
    ],
    1,
  ).ok
)
  throw new Error("generator did not place every word");

const q = (v: unknown) => `'${JSON.stringify(v).replaceAll("'", "''")}'::jsonb`;
const rows = cases.map(({ name, draft, prepare }) => {
  const p = prepare ? prepareDraft(draft, 5) : { draft, issue: null };
  const ok = !p.issue && validateGame(p.draft).length === 0;
  return `  ('${name.replaceAll("'", "''")}', '${p.draft.kind}', ${q(p.draft.content)}, ${q(p.draft.settings)}, ${ok})`;
});
console.log(
  "create temp table fx (name text, kind text, content jsonb, settings jsonb, ts_ok boolean);",
);
console.log(`insert into fx values\n${rows.join(",\n")};`);
