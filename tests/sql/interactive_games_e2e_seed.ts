/**
 * Seed for the interactive games end-to-end run (tests/sql/interactive_games_e2e.run.sh).
 * `bun interactive_games_e2e_seed.ts sql`  → INSERTs (ready + shared) for the disposable database
 * `bun interactive_games_e2e_seed.ts json` → the same games for the Playwright driver
 * Layouts come from the real generators (prepareDraft), exactly like the editor saves them.
 */
import { prepareDraft, validateGame } from "../../src/lib/games/validate";
import type { GameDraft, GameKind } from "../../src/lib/games/types";

const d = (
  kind: GameKind,
  title: string,
  content: unknown,
  settings: Record<string, unknown> = {},
): GameDraft =>
  ({
    kind,
    title,
    description: "",
    content,
    settings: { reveal_answers: true, ...settings },
  }) as GameDraft;

const drafts: GameDraft[] = [
  d("crossword", "Cruzadinha E2E", {
    entries: [
      { id: "e1", answer: "teacher", clue: "Pessoa que ensina" },
      { id: "e2", answer: "each", clue: "Cada" },
      { id: "e3", answer: "chair", clue: "Cadeira" },
      // no letters in common with the others: placed as a separate island
      { id: "e4", answer: "fuzz", clue: "Penugem" },
    ],
  }),
  d(
    "wordsearch",
    "Caça-palavras E2E",
    {
      words: [
        { id: "w1", text: "cat" },
        { id: "w2", text: "dog" },
        { id: "w3", text: "sun" },
      ],
    },
    { diagonal: false, reverse: false, size: 0 },
  ),
  d("matching", "Pares E2E", {
    pairs: [
      { id: "p1", term: "cat", match: "gato" },
      { id: "p2", term: "dog", match: "cachorro" },
      { id: "p3", term: "sun", match: "sol" },
    ],
  }),
  d("memory", "Memória E2E", {
    pairs: [
      { id: "p1", term: "red", match: "vermelho" },
      { id: "p2", term: "blue", match: "azul" },
      { id: "p3", term: "green", match: "verde" },
    ],
  }),
  d("quiz", "Quiz E2E", {
    questions: [
      {
        id: "q1",
        prompt: "Yesterday I ___ to school.",
        options: ["go", "went", "gone"],
        correct: 1,
      },
      { id: "q2", prompt: "Qual é a cor do céu?", options: ["Verde", "Azul", "Rosa"], correct: 1 },
    ],
  }),
  d("flashcards", "Flashcards E2E", {
    cards: [
      { id: "k1", front: "Good morning", back: "Bom dia" },
      { id: "k2", front: "See you", back: "Até logo" },
    ],
  }),
  d(
    "wheel",
    "Roleta E2E",
    {
      items: [
        { id: "i1", text: "Your weekend" },
        { id: "i2", text: "Favorite food" },
        { id: "i3", text: "Dream trip" },
      ],
    },
    { remove_after_spin: true },
  ),
  d("anagram", "Anagrama E2E", {
    words: [
      { id: "w1", word: "sol", hint: "sun" },
      { id: "w2", word: "casa", hint: "house" },
    ],
  }),
  d("word_order", "Frases E2E", {
    sentences: [
      { id: "s1", text: "I like green apples." },
      { id: "s2", text: "Where are you from?" },
    ],
  }),
  d("cloze", "Lacunas E2E", {
    sentences: [
      { id: "c1", text: "I [am|'m] a teacher." },
      { id: "c2", text: "She [is] from [Brasil|Brazil]." },
    ],
  }),
  d("groups", "Grupos E2E", {
    groups: [
      { id: "ga", name: "Animals" },
      { id: "gf", name: "Food" },
    ],
    items: [
      { id: "i1", text: "dog", group: "ga" },
      { id: "i2", text: "bread", group: "gf" },
      { id: "i3", text: "horse", group: "ga" },
      { id: "i4", text: "rice", group: "gf" },
    ],
  }),
  d("true_false", "V ou F E2E", {
    statements: [
      { id: "s1", text: "The sky is green.", value: false },
      { id: "s2", text: "London is in England.", value: true },
    ],
  }),
];

const games = drafts.map((draft, i) => {
  const p = prepareDraft(draft, 11 + i);
  const issues = [...(p.issue ? [p.issue] : []), ...validateGame(p.draft)];
  if (issues.length) throw new Error(`${draft.kind}: ${JSON.stringify(issues)}`);
  const token = `e2e${draft.kind.replace("_", "")}`.padEnd(64, "x");
  return { ...p.draft, token };
});

if (process.argv[2] === "json") console.log(JSON.stringify(games));
else {
  const q = (v: unknown) => `'${JSON.stringify(v).replaceAll("'", "''")}'::jsonb`;
  const s = (v: string) => `'${v.replaceAll("'", "''")}'`;
  console.log(
    "insert into public.interactive_games (kind, title, status, shared, share_token, content, settings) values",
  );
  console.log(
    games
      .map(
        (g) =>
          `  (${s(g.kind)}, ${s(g.title)}, 'ready', true, ${s(g.token)}, ${q(g.content)}, ${q(g.settings)})`,
      )
      .join(",\n") + ";",
  );
}
