/**
 * Crossword generator: every word after the first must CROSS an already placed word on a shared
 * letter; words never touch side by side (no accidental words), never overlap in the same
 * direction and always have empty cells before/after. Bounded work: a fixed number of attempts
 * over shuffled orders, each one O(words² × letters²). A layout that does not place every word is
 * reported as failure (the editor lists the words that do not cross), never "stacked" words.
 */
import { letterList } from "./text";
import { seededRng, shuffle, type Rng } from "./random";
import type { CrosswordLayout, CrosswordPlacement } from "./types";

export interface CrosswordEntry {
  id: string;
  answer: string;
}
type Dir = "across" | "down";
interface Placed {
  id: string;
  row: number;
  col: number;
  dir: Dir;
  word: string[];
}

const key = (r: number, c: number) => `${r},${c}`;
const step = (dir: Dir) => (dir === "across" ? [0, 1] : [1, 0]);

class Grid {
  cells = new Map<string, { letter: string; dirs: Set<Dir> }>();
  placed: Placed[] = [];

  letter(r: number, c: number) {
    return this.cells.get(key(r, c))?.letter;
  }

  /** Number of crossings if the placement is valid, otherwise -1. */
  score(word: string[], row: number, col: number, dir: Dir): number {
    const [dr, dc] = step(dir);
    if (this.letter(row - dr, col - dc) !== undefined) return -1;
    if (this.letter(row + dr * word.length, col + dc * word.length) !== undefined) return -1;
    let crossings = 0;
    for (let i = 0; i < word.length; i++) {
      const r = row + dr * i;
      const c = col + dc * i;
      const cell = this.cells.get(key(r, c));
      if (cell) {
        if (cell.letter !== word[i] || cell.dirs.has(dir)) return -1;
        crossings++;
      } else {
        // perpendicular neighbours of a new cell must be empty
        const [pr, pc] = dir === "across" ? [1, 0] : [0, 1];
        if (this.letter(r + pr, c + pc) !== undefined || this.letter(r - pr, c - pc) !== undefined)
          return -1;
      }
    }
    return crossings;
  }

  put(id: string, word: string[], row: number, col: number, dir: Dir) {
    const [dr, dc] = step(dir);
    word.forEach((letter, i) => {
      const k = key(row + dr * i, col + dc * i);
      const cell = this.cells.get(k) ?? { letter, dirs: new Set<Dir>() };
      cell.dirs.add(dir);
      this.cells.set(k, cell);
    });
    this.placed.push({ id, row, col, dir, word });
  }

  bounds() {
    let minR = Infinity;
    let minC = Infinity;
    let maxR = -Infinity;
    let maxC = -Infinity;
    for (const k of this.cells.keys()) {
      const [r, c] = k.split(",").map(Number);
      minR = Math.min(minR, r);
      minC = Math.min(minC, c);
      maxR = Math.max(maxR, r);
      maxC = Math.max(maxC, c);
    }
    return { minR, minC, rows: maxR - minR + 1, cols: maxC - minC + 1 };
  }
}

function attempt(words: { id: string; word: string[] }[], rng: Rng): Grid {
  const grid = new Grid();
  const [first, ...rest] = words;
  grid.put(first.id, first.word, 0, 0, "across");
  let pending = rest;
  // a word that does not fit now may fit after others are placed: repeat while progress happens
  for (let pass = 0; pass < 3 && pending.length; pass++) {
    const still: typeof pending = [];
    for (const w of pending) {
      let best: { row: number; col: number; dir: Dir; score: number } | null = null;
      for (const p of grid.placed) {
        const dir: Dir = p.dir === "across" ? "down" : "across";
        const [pdr, pdc] = step(p.dir);
        const [dr, dc] = step(dir);
        for (let i = 0; i < p.word.length; i++) {
          for (let j = 0; j < w.word.length; j++) {
            if (p.word[i] !== w.word[j]) continue;
            const row = p.row + pdr * i - dr * j;
            const col = p.col + pdc * i - dc * j;
            const s = grid.score(w.word, row, col, dir);
            if (s < 1) continue;
            // prefer more crossings, then a random tie-break for variety
            const value = s + rng() * 0.5;
            if (!best || value > best.score) best = { row, col, dir, score: value };
          }
        }
      }
      if (best) grid.put(w.id, w.word, best.row, best.col, best.dir);
      else still.push(w);
    }
    if (still.length === pending.length) break;
    pending = still;
  }
  return grid;
}

export interface CrosswordResult {
  ok: boolean;
  layout: CrosswordLayout | null;
  /** Entry ids that could not be crossed with the others. */
  unplaced: string[];
}

export const CROSSWORD_ATTEMPTS = 40;

export function generateCrossword(entries: CrosswordEntry[], seed = Date.now()): CrosswordResult {
  const words = entries
    .map((e) => ({ id: e.id, word: letterList(e.answer) }))
    .filter((w) => w.word.length > 0);
  if (words.length < 2) return { ok: false, layout: null, unplaced: words.map((w) => w.id) };
  const rng = seededRng(seed);
  let best: Grid | null = null;
  for (let a = 0; a < CROSSWORD_ATTEMPTS; a++) {
    // first attempt: longest first (usual best), then shuffled orders
    const order =
      a === 0 ? words.slice().sort((x, y) => y.word.length - x.word.length) : shuffle(words, rng);
    const grid = attempt(order, rng);
    if (!best || grid.placed.length > best.placed.length) best = grid;
    else if (grid.placed.length === best.placed.length) {
      const g = grid.bounds();
      const b = best.bounds();
      if (g.rows * g.cols < b.rows * b.cols) best = grid;
    }
    if (best.placed.length === words.length && a >= 8) break;
  }
  const grid = best!;
  const placedIds = new Set(grid.placed.map((p) => p.id));
  const unplaced = words.filter((w) => !placedIds.has(w.id)).map((w) => w.id);
  const { minR, minC, rows, cols } = grid.bounds();
  // numbering: reading order of start cells; a cell starting two words shares its number
  const starts = [...new Set(grid.placed.map((p) => key(p.row - minR, p.col - minC)))]
    .map((k) => k.split(",").map(Number) as [number, number])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const numberAt = new Map(starts.map(([r, c], i) => [key(r, c), i + 1]));
  const placements: CrosswordPlacement[] = grid.placed.map((p) => ({
    id: p.id,
    row: p.row - minR,
    col: p.col - minC,
    dir: p.dir,
    number: numberAt.get(key(p.row - minR, p.col - minC))!,
  }));
  return { ok: unplaced.length === 0, layout: { rows, cols, placements }, unplaced };
}

/**
 * Independent check of a stored layout (used before saving as "ready" and in tests): every entry
 * placed once inside the grid, letters agree on shared cells, no same-direction overlaps and all
 * words connected through crossings.
 */
export function verifyCrossword(
  entries: CrosswordEntry[],
  layout: CrosswordLayout | null | undefined,
): boolean {
  if (!layout || !Array.isArray(layout.placements)) return false;
  const byId = new Map(entries.map((e) => [e.id, letterList(e.answer)]));
  if (layout.placements.length !== entries.length || byId.size !== entries.length) return false;
  const cells = new Map<string, { letter: string; owners: string[]; dirs: Dir[] }>();
  for (const p of layout.placements) {
    const word = byId.get(p.id);
    if (!word || word.length === 0 || (p.dir !== "across" && p.dir !== "down")) return false;
    const [dr, dc] = step(p.dir);
    for (let i = 0; i < word.length; i++) {
      const r = p.row + dr * i;
      const c = p.col + dc * i;
      if (r < 0 || c < 0 || r >= layout.rows || c >= layout.cols) return false;
      const cell = cells.get(key(r, c));
      if (cell) {
        if (cell.letter !== word[i] || cell.dirs.includes(p.dir)) return false;
        cell.owners.push(p.id);
        cell.dirs.push(p.dir);
      } else cells.set(key(r, c), { letter: word[i], owners: [p.id], dirs: [p.dir] });
    }
  }
  if (new Set(layout.placements.map((p) => p.id)).size !== layout.placements.length) return false;
  // connectivity through shared cells
  const links = new Map<string, Set<string>>(entries.map((e) => [e.id, new Set<string>()]));
  for (const cell of cells.values())
    for (const a of cell.owners) for (const b of cell.owners) if (a !== b) links.get(a)!.add(b);
  const seen = new Set<string>([entries[0].id]);
  const queue = [entries[0].id];
  while (queue.length)
    for (const n of links.get(queue.shift()!)!) if (!seen.has(n)) (seen.add(n), queue.push(n));
  return seen.size === entries.length && entries.length >= 2;
}

/** Letters of the solved grid (null = black cell); for previews and tests. */
export function crosswordSolution(
  entries: CrosswordEntry[],
  layout: CrosswordLayout,
): (string | null)[][] {
  const grid: (string | null)[][] = Array.from({ length: layout.rows }, () =>
    Array(layout.cols).fill(null),
  );
  const byId = new Map(entries.map((e) => [e.id, letterList(e.answer)]));
  for (const p of layout.placements) {
    const [dr, dc] = step(p.dir);
    byId.get(p.id)?.forEach((l, i) => (grid[p.row + dr * i][p.col + dc * i] = l));
  }
  return grid;
}
