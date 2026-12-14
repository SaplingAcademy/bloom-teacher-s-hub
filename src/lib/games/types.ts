/**
 * Interactive games (teacher "Jogos interativos"): stored content per kind. One row per game in
 * public.interactive_games (docs/migrations/20261219120000_interactive_games_manual.sql).
 * Content is the teacher's source of truth; the public link only ever receives the projection
 * built by `toPlayData` (TS, for previews) / `interactive_game_public` (SQL), without answer keys.
 */
export const GAME_KINDS = [
  "crossword",
  "wordsearch",
  "matching",
  "quiz",
  "flashcards",
  "wheel",
  "anagram",
  "word_order",
  "cloze",
  "groups",
  "memory",
  "true_false",
] as const;
export type GameKind = (typeof GAME_KINDS)[number];
export const isGameKind = (v: unknown): v is GameKind =>
  typeof v === "string" && (GAME_KINDS as readonly string[]).includes(v);

export type GameStatus = "draft" | "ready";

export interface CrosswordPlacement {
  id: string;
  row: number;
  col: number;
  dir: "across" | "down";
  number: number;
}
export interface CrosswordLayout {
  rows: number;
  cols: number;
  placements: CrosswordPlacement[];
}
export interface WordsearchPlacement {
  id: string;
  row: number;
  col: number;
  dr: number;
  dc: number;
}
export interface WordsearchLayout {
  size: number;
  rows: string[][];
  placements: WordsearchPlacement[];
}

export interface Pair {
  id: string;
  term: string;
  match: string;
  image_url?: string | null;
}

export interface ContentByKind {
  crossword: {
    entries: { id: string; answer: string; clue: string }[];
    layout?: CrosswordLayout | null;
  };
  wordsearch: { words: { id: string; text: string }[]; layout?: WordsearchLayout | null };
  matching: { pairs: Pair[] };
  memory: { pairs: Pair[] };
  quiz: { questions: { id: string; prompt: string; options: string[]; correct: number }[] };
  flashcards: { cards: { id: string; front: string; back: string }[] };
  wheel: { items: { id: string; text: string }[] };
  anagram: { words: { id: string; word: string; hint?: string }[] };
  word_order: { sentences: { id: string; text: string; hint?: string }[] };
  cloze: { sentences: { id: string; text: string }[] };
  groups: {
    groups: { id: string; name: string }[];
    items: { id: string; text: string; group: string }[];
  };
  true_false: { statements: { id: string; text: string; value: boolean }[] };
}
export type GameContent<K extends GameKind = GameKind> = ContentByKind[K];

export interface GameSettings {
  /** Show the expected answer after a student answers (never before). */
  reveal_answers?: boolean;
  /** Word search: diagonal / reversed words and grid size (0 = automatic). */
  diagonal?: boolean;
  reverse?: boolean;
  size?: number;
  /** Wheel: remove an item once it was drawn. */
  remove_after_spin?: boolean;
}

/** Library metadata (docs/migrations/20261228120000); absent while that migration is not applied. */
export interface GameLibraryFields {
  meta: import("./blueprint").LibraryMeta;
  visibility: import("./blueprint").Visibility;
  published_at: string | null;
  removed: boolean;
  schema_version: number;
  engine_version: number;
  source_game_id: string | null;
}

export interface GameRecord<K extends GameKind = GameKind> {
  /** Present only when the library migration is installed. */
  library?: GameLibraryFields;
  id: string;
  kind: K;
  title: string;
  description: string;
  content: GameContent<K>;
  settings: GameSettings;
  status: GameStatus;
  shared: boolean;
  share_token: string;
  created_at: string;
  updated_at: string;
}

/** Editable draft (no id yet for new games). */
export interface GameDraft<K extends GameKind = GameKind> {
  /** Library metadata to save with the blueprint (only sent when the library is installed). */
  meta?: import("./blueprint").LibraryMeta;
  id?: string;
  kind: K;
  title: string;
  description: string;
  content: GameContent<K>;
  settings: GameSettings;
}

// ---------- public projection (what a shared link receives) ----------
export interface PlayDataByKind {
  crossword: {
    rows: number;
    cols: number;
    words: {
      id: string;
      row: number;
      col: number;
      dir: "across" | "down";
      number: number;
      length: number;
      clue: string;
    }[];
  };
  wordsearch: { rows: string[][]; words: string[] };
  matching: {
    left: { id: string; text: string }[];
    right: { id: string; text: string; image_url?: string | null }[];
  };
  memory: { cards: { id: string; text: string; image_url?: string | null }[] };
  quiz: { questions: { id: string; prompt: string; options: { id: number; text: string }[] }[] };
  flashcards: { cards: { id: string; front: string; back: string }[] };
  wheel: { items: { id: string; text: string }[] };
  anagram: { words: { id: string; letters: string[]; hint: string | null }[] };
  word_order: { sentences: { id: string; tokens: string[]; hint: string | null }[] };
  cloze: { sentences: { id: string; texts: string[]; blanks: number }[] };
  groups: { groups: { id: string; name: string }[]; items: { id: string; text: string }[] };
  true_false: { statements: { id: string; text: string }[] };
}
export type PlayData<K extends GameKind = GameKind> = PlayDataByKind[K];

export interface PlayableGame<K extends GameKind = GameKind> {
  kind: K;
  title: string;
  description: string;
  settings: GameSettings;
  data: PlayData<K>;
}

// ---------- answers checked by the server (or locally in previews) ----------
export type CheckRequest =
  | { kind: "crossword"; answers: { word: string; text: string }[]; reveal?: boolean }
  | { kind: "matching"; left: string; right: string }
  | { kind: "memory"; a: string; b: string }
  | { kind: "quiz"; question: string; option: number }
  | { kind: "anagram"; word: string; text: string }
  | { kind: "word_order"; sentence: string; tokens: string[] }
  | { kind: "cloze"; sentence: string; answers: string[] }
  | { kind: "groups"; item: string; group: string }
  | { kind: "true_false"; statement: string; value: boolean };

export interface CheckResult {
  correct: boolean;
  /** Expected answer, only when the game reveals answers (after the student answered). */
  solution?: unknown;
  /** Per-part results (crossword words, cloze blanks). */
  results?: { id?: string; correct: boolean; solution?: unknown }[];
}

export type Checker = (request: CheckRequest) => Promise<CheckResult>;
