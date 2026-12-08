/**
 * Word search generator. Directions: → ↓ (always), ↘ ↗ (diagonal), and their reverses when
 * enabled. Words longer than the grid are rejected up front; placement is bounded (random tries
 * per word, a fixed number of full restarts), so impossible inputs fail fast instead of looping.
 */
import { letterList } from "./text";
import { randomInt, seededRng, shuffle, type Rng } from "./random";
import type { WordsearchLayout, WordsearchPlacement } from "./types";

export const WORDSEARCH_MIN = 6;
export const WORDSEARCH_MAX = 16;

export interface WordsearchOptions {
  size?: number; // 0/undefined = automatic
  diagonal?: boolean;
  reverse?: boolean;
}
export type WordsearchError =
  { code: "wordTooLong"; id: string } | { code: "cannotPlace"; id: string } | { code: "empty" };

export function directions(opts: WordsearchOptions): [number, number][] {
  const base: [number, number][] = [
    [0, 1],
    [1, 0],
  ];
  if (opts.diagonal) base.push([1, 1], [-1, 1]);
  return opts.reverse ? [...base, ...base.map(([r, c]) => [-r, -c] as [number, number])] : base;
}

export function autoSize(words: string[][], opts: WordsearchOptions): number {
  if (opts.size && opts.size >= WORDSEARCH_MIN) return Math.min(WORDSEARCH_MAX, opts.size);
  const longest = Math.max(0, ...words.map((w) => w.length));
  const total = words.reduce((s, w) => s + w.length, 0);
  return Math.min(
    WORDSEARCH_MAX,
    Math.max(WORDSEARCH_MIN + 2, longest, Math.ceil(Math.sqrt(total * 2.2))),
  );
}

const FILL = Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ");

export function generateWordsearch(
  words: { id: string; text: string }[],
  opts: WordsearchOptions,
  seed = Date.now(),
): { ok: true; layout: WordsearchLayout } | { ok: false; error: WordsearchError } {
  const list = words
    .map((w) => ({ id: w.id, letters: letterList(w.text) }))
    .filter((w) => w.letters.length);
  if (!list.length) return { ok: false, error: { code: "empty" } };
  const size = autoSize(
    list.map((w) => w.letters),
    opts,
  );
  const tooLong = list.find((w) => w.letters.length > size);
  if (tooLong) return { ok: false, error: { code: "wordTooLong", id: tooLong.id } };
  const dirs = directions(opts);
  const rng = seededRng(seed);
  const ordered = list.slice().sort((a, b) => b.letters.length - a.letters.length);
  let failedId = ordered[0].id;
  for (let restart = 0; restart < 30; restart++) {
    const grid: (string | null)[][] = Array.from({ length: size }, () => Array(size).fill(null));
    const placements: WordsearchPlacement[] = [];
    let failed = false;
    for (const w of ordered) {
      const spot = place(grid, w.letters, dirs, rng);
      if (!spot) {
        failed = true;
        failedId = w.id;
        break;
      }
      placements.push({ id: w.id, ...spot });
    }
    if (failed) continue;
    // fill with letters from the words (accents included) plus A–Z, so accents give nothing away
    const pool = [...new Set([...FILL, ...list.flatMap((w) => w.letters)])];
    const rows = grid.map((row) => row.map((cell) => cell ?? pool[randomInt(pool.length, rng)]));
    return { ok: true, layout: { size, rows, placements } };
  }
  return { ok: false, error: { code: "cannotPlace", id: failedId } };
}

function place(grid: (string | null)[][], word: string[], dirs: [number, number][], rng: Rng) {
  const size = grid.length;
  for (let tryNo = 0; tryNo < 250; tryNo++) {
    const [dr, dc] = dirs[randomInt(dirs.length, rng)];
    const row = randomInt(size, rng);
    const col = randomInt(size, rng);
    const endR = row + dr * (word.length - 1);
    const endC = col + dc * (word.length - 1);
    if (endR < 0 || endR >= size || endC < 0 || endC >= size) continue;
    let ok = true;
    for (let i = 0; i < word.length && ok; i++) {
      const cell = grid[row + dr * i][col + dc * i];
      if (cell !== null && cell !== word[i]) ok = false;
    }
    if (!ok) continue;
    word.forEach((l, i) => (grid[row + dr * i][col + dc * i] = l));
    return { row, col, dr, dc };
  }
  return null;
}

export type Cell = [number, number];

/** Cells of a straight selection (horizontal, vertical or 45°), or null. */
export function lineCells(a: Cell, b: Cell): Cell[] | null {
  const dr = Math.sign(b[0] - a[0]);
  const dc = Math.sign(b[1] - a[1]);
  const lr = Math.abs(b[0] - a[0]);
  const lc = Math.abs(b[1] - a[1]);
  if (lr !== 0 && lc !== 0 && lr !== lc) return null;
  const n = Math.max(lr, lc) + 1;
  return Array.from({ length: n }, (_, i) => [a[0] + dr * i, a[1] + dc * i] as Cell);
}

/** Index of the pending word read along the selection (either direction), or -1. */
export function matchSelection(
  rows: string[][],
  cells: Cell[],
  words: string[],
  found: Set<number>,
): number {
  const read = cells.map(([r, c]) => rows[r]?.[c] ?? "").join("");
  const back = Array.from(read).reverse().join("");
  return words.findIndex((w, i) => {
    if (found.has(i)) return false;
    const target = letterList(w).join("");
    return target === read || target === back;
  });
}
