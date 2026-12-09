/**
 * Crossword generator: words are placed crossing an already placed word on a shared letter
 * whenever possible; words never touch side by side (no accidental words), never overlap in the
 * same direction and always have empty cells before/after. A word that cannot cross any placed
 * word becomes a separate "island": it goes into the free spot that keeps the whole grid smallest
 * and closest to square, with a one-cell empty margin all around (so it never touches other
 * words), and later words may still cross it. Every word is always placed; among a fixed number
 * of attempts over shuffled orders the layout with the fewest islands, then the smallest area,
 * wins.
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

  /** True when the word and the ring of cells around it (diagonals included) are all empty. */
  free(len: number, row: number, col: number, dir: Dir): boolean {
    const [dr, dc] = step(dir);
    const r1 = row + dr * (len - 1);
    const c1 = col + dc * (len - 1);
    for (let r = row - 1; r <= r1 + 1; r++)
      for (let c = col - 1; c <= c1 + 1; c++) if (this.cells.has(key(r, c))) return false;
    return true;
  }

  /** Places a word that crosses nothing where the grid grows least and stays closest to square. */
  island(id: string, word: string[], rng: Rng) {
    const b = this.bounds();
    const len = word.length;
    let best: { row: number; col: number; dir: Dir; value: number } | null = null;
    for (const dir of ["across", "down"] as Dir[]) {
      const [dr, dc] = step(dir);
      const h = dr * (len - 1) + 1;
      const w = dc * (len - 1) + 1;
      // candidates inside the current box or just outside it (one empty cell of margin)
      for (let row = b.minR - h - 1; row <= b.minR + b.rows + 1; row++) {
        for (let col = b.minC - w - 1; col <= b.minC + b.cols + 1; col++) {
          if (!this.free(len, row, col, dir)) continue;
          const rows = Math.max(b.minR + b.rows, row + h) - Math.min(b.minR, row);
          const cols = Math.max(b.minC + b.cols, col + w) - Math.min(b.minC, col);
          const side = Math.max(rows, cols);
          const value = rows * cols + side * side * 0.25 + rng() * 0.1;
          if (!best || value < best.value) best = { row, col, dir, value };
        }
      }
    }
    // the outer ring of candidates is always free, so `best` is always found
    this.put(id, word, best!.row, best!.col, best!.dir);
    this.islands++;
  }

  islands = 0;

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

/** Best crossing placement for a word, or null when it crosses nothing placed so far. */
function crossing(grid: Grid, word: string[], rng: Rng) {
  let best: { row: number; col: number; dir: Dir; score: number } | null = null;
  for (const p of grid.placed) {
    const dir: Dir = p.dir === "across" ? "down" : "across";
    const [pdr, pdc] = step(p.dir);
    const [dr, dc] = step(dir);
    for (let i = 0; i < p.word.length; i++) {
      for (let j = 0; j < word.length; j++) {
        if (p.word[i] !== word[j]) continue;
        const row = p.row + pdr * i - dr * j;
        const col = p.col + pdc * i - dc * j;
        const s = grid.score(word, row, col, dir);
        if (s < 1) continue;
        // prefer more crossings, then a random tie-break for variety
        const value = s + rng() * 0.5;
        if (!best || value > best.score) best = { row, col, dir, score: value };
      }
    }
  }
  return best;
}

function attempt(words: { id: string; word: string[] }[], rng: Rng): Grid {
  const grid = new Grid();
  const [first, ...rest] = words;
  grid.put(first.id, first.word, 0, 0, "across");
  let pending = rest;
  while (pending.length) {
    // a word that does not cross now may cross after others are placed: repeat while progress happens
    let progress = true;
    while (progress && pending.length) {
      progress = false;
      const still: typeof pending = [];
      for (const w of pending) {
        const best = crossing(grid, w.word, rng);
        if (best) (grid.put(w.id, w.word, best.row, best.col, best.dir), (progress = true));
        else still.push(w);
      }
      pending = still;
    }
    if (!pending.length) break;
    // nothing else crosses: start an island with the word that has most letters in common with
    // the remaining ones (so the next words can cross it), longest first on ties
    const common = (w: string[]) =>
      pending.reduce(
        (n, o) => n + (o.word === w ? 0 : o.word.filter((l) => w.includes(l)).length),
        0,
      );
    const next = pending.reduce((a, b) =>
      common(b.word) > common(a.word) ||
      (common(b.word) === common(a.word) && b.word.length > a.word.length)
        ? b
        : a,
    );
    grid.island(next.id, next.word, rng);
    pending = pending.filter((w) => w !== next);
  }
  return grid;
}

export interface CrosswordResult {
  ok: boolean;
  layout: CrosswordLayout | null;
  /** Number of words placed apart because they cross nothing (0 = fully connected grid). */
  islands: number;
}

export const CROSSWORD_ATTEMPTS = 40;

export function generateCrossword(entries: CrosswordEntry[], seed = Date.now()): CrosswordResult {
  const words = entries
    .map((e) => ({ id: e.id, word: letterList(e.answer) }))
    .filter((w) => w.word.length > 0);
  if (words.length < 2) return { ok: false, layout: null, islands: 0 };
  const rng = seededRng(seed);
  let best: Grid | null = null;
  for (let a = 0; a < CROSSWORD_ATTEMPTS; a++) {
    // first attempt: longest first (usual best), then shuffled orders
    const order =
      a === 0 ? words.slice().sort((x, y) => y.word.length - x.word.length) : shuffle(words, rng);
    const grid = attempt(order, rng);
    if (!best || grid.islands < best.islands) best = grid;
    else if (grid.islands === best.islands) {
      const g = grid.bounds();
      const b = best.bounds();
      if (g.rows * g.cols < b.rows * b.cols) best = grid;
    }
    if (best.islands === 0 && a >= 8) break;
  }
  const grid = best!;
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
  return { ok: true, layout: { rows, cols, placements }, islands: grid.islands };
}

/**
 * Independent check of a stored layout (used before saving as "ready" and in tests): every entry
 * placed once inside the grid, letters agree on shared cells and no same-direction overlaps. Words
 * do not need to be connected: words without letters in common are valid separate islands.
 */
export function verifyCrossword(
  entries: CrosswordEntry[],
  layout: CrosswordLayout | null | undefined,
): boolean {
  if (!layout || !Array.isArray(layout.placements)) return false;
  const byId = new Map(entries.map((e) => [e.id, letterList(e.answer)]));
  if (layout.placements.length !== entries.length || byId.size !== entries.length) return false;
  const cells = new Map<string, { letter: string; dirs: Dir[] }>();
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
        cell.dirs.push(p.dir);
      } else cells.set(key(r, c), { letter: word[i], dirs: [p.dir] });
    }
  }
  if (new Set(layout.placements.map((p) => p.id)).size !== layout.placements.length) return false;
  return entries.length >= 2;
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
