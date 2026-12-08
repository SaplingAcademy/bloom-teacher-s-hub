import { useRef, useState } from "react";
import { Check } from "lucide-react";
import { lineCells, matchSelection, type Cell } from "@/lib/games/wordsearch";
import { cn } from "@/lib/utils";
import { EmptyGame, ResultCard, useGamesText, type PlayerProps } from "../shared";

const HUES = [
  "bg-emerald-200",
  "bg-amber-200",
  "bg-sky-200",
  "bg-rose-200",
  "bg-violet-200",
  "bg-lime-200",
  "bg-orange-200",
  "bg-teal-200",
];
const key = ([r, c]: Cell) => `${r},${c}`;

/**
 * Select a word by dragging (mouse/touch) or by tapping its first and last letter; keyboard users
 * move with Tab/arrows and press Enter/Space on the first and last letter. The word list is part of
 * the game, so matching happens locally against the letters read along the selection.
 */
export function WordsearchPlayer({ data, onRestart }: PlayerProps<"wordsearch">) {
  const { g, gf } = useGamesText();
  const rows = data.rows;
  const [found, setFound] = useState<Map<number, Cell[]>>(new Map());
  const [start, setStart] = useState<Cell | null>(null);
  const [hover, setHover] = useState<Cell | null>(null);
  const [miss, setMiss] = useState(false);
  const dragging = useRef(false);
  const moved = useRef(false);
  const justStarted = useRef(false); // this press set the start cell (its click must not cancel it)
  const grid = useRef<HTMLDivElement>(null);
  if (!rows.length || !data.words.length) return <EmptyGame />;
  const size = rows.length;
  if (found.size === data.words.length)
    return (
      <ResultCard correct={found.size} total={data.words.length} onRestart={onRestart}>
        <ul className="flex flex-wrap justify-center gap-1.5">
          {data.words.map((w) => (
            <li
              key={w}
              className="rounded-full bg-white px-3 py-1 text-sm font-semibold text-emerald-800"
            >
              {w}
            </li>
          ))}
        </ul>
      </ResultCard>
    );

  const preview = start && hover ? lineCells(start, hover) : start ? [start] : null;
  const previewKeys = new Set((preview ?? []).map(key));
  const foundColor = new Map<string, string>();
  [...found.entries()].forEach(([wi, cells]) =>
    cells.forEach((c) => foundColor.set(key(c), HUES[wi % HUES.length])),
  );

  const finish = (a: Cell, b: Cell) => {
    setStart(null);
    setHover(null);
    const cells = lineCells(a, b);
    if (!cells || cells.length < 2) return;
    const index = matchSelection(rows, cells, data.words, new Set(found.keys()));
    if (index >= 0) setFound((f) => new Map(f).set(index, cells));
    else {
      setMiss(true);
      setTimeout(() => setMiss(false), 500);
    }
  };
  const tap = (cell: Cell) => {
    if (!start) setStart(cell);
    else if (key(start) === key(cell)) setStart(null);
    else finish(start, cell);
  };
  const cellFromPoint = (x: number, y: number): Cell | null => {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    const r = el?.dataset?.r;
    const c = el?.dataset?.c;
    return r !== undefined && c !== undefined ? [Number(r), Number(c)] : null;
  };
  const onKey = (e: React.KeyboardEvent, [r, c]: Cell) => {
    const moves: Record<string, Cell> = {
      ArrowUp: [r - 1, c],
      ArrowDown: [r + 1, c],
      ArrowLeft: [r, c - 1],
      ArrowRight: [r, c + 1],
    };
    const to = moves[e.key];
    if (to && to[0] >= 0 && to[1] >= 0 && to[0] < size && to[1] < size) {
      e.preventDefault();
      grid.current
        ?.querySelector<HTMLButtonElement>(`[data-r="${to[0]}"][data-c="${to[1]}"]`)
        ?.focus();
      if (start) setHover(to);
    }
  };
  const cellSize = `min(2.5rem, calc((100vw - 3rem) / ${size}))`;

  return (
    <div className="flex flex-col items-center gap-5 lg:flex-row lg:items-start lg:justify-center">
      <div className="space-y-2">
        <p className="text-center text-sm text-muted-foreground">{g("play.selectHint")}</p>
        <div
          ref={grid}
          className={cn(
            "grid touch-none select-none gap-0.5 rounded-2xl bg-[#163020]/5 p-1.5 transition-colors",
            miss && "bg-rose-100",
          )}
          style={{ gridTemplateColumns: `repeat(${size}, ${cellSize})` }}
          onPointerMove={(e) => {
            if (!dragging.current || !start) return;
            const cell = cellFromPoint(e.clientX, e.clientY);
            if (cell && (!hover || key(cell) !== key(hover))) {
              moved.current = moved.current || key(cell) !== key(start);
              setHover(cell);
            }
          }}
          onPointerUp={(e) => {
            if (!dragging.current) return;
            dragging.current = false;
            const cell = cellFromPoint(e.clientX, e.clientY);
            if (moved.current && start && cell) finish(start, cell);
          }}
          onPointerLeave={() => {
            if (dragging.current && moved.current) {
              dragging.current = false;
              setStart(null);
              setHover(null);
            }
          }}
        >
          {rows.map((row, r) =>
            row.map((letter, c) => (
              <button
                key={`${r},${c}`}
                type="button"
                data-r={r}
                data-c={c}
                aria-label={`${letter} ${r + 1},${c + 1}`}
                aria-pressed={previewKeys.has(`${r},${c}`)}
                onPointerDown={(e) => {
                  e.preventDefault();
                  (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
                  dragging.current = true;
                  moved.current = false;
                  justStarted.current = !start;
                  if (!start) {
                    setStart([r, c]);
                    setHover([r, c]);
                  }
                }}
                onClick={(e) => {
                  // pointer taps: first tap sets the start (pointerdown), second tap finishes
                  if (moved.current) return;
                  if (e.detail === 0) return tap([r, c]); // keyboard activation
                  if (justStarted.current) {
                    justStarted.current = false; // first tap: keep the start, wait for the last letter
                    return;
                  }
                  if (start && key(start) !== `${r},${c}`) finish(start, [r, c]);
                  else if (start) setStart(null); // second tap on the first letter cancels
                }}
                onKeyDown={(e) => onKey(e, [r, c])}
                style={{ width: cellSize, height: cellSize }}
                className={cn(
                  "flex items-center justify-center rounded-md text-sm font-extrabold uppercase transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:text-base",
                  previewKeys.has(`${r},${c}`)
                    ? "bg-primary text-primary-foreground"
                    : (foundColor.get(`${r},${c}`) ?? "bg-white hover:bg-secondary"),
                )}
              >
                {letter}
              </button>
            )),
          )}
        </div>
      </div>
      <div className="w-full max-w-xs space-y-2">
        <h4 className="font-outfit text-sm font-extrabold uppercase tracking-wide text-[#163020]">
          {g("play.words")}
        </h4>
        <p className="text-sm font-semibold text-muted-foreground" aria-live="polite">
          {gf("play.found", { n: found.size, total: data.words.length })}
        </p>
        <ul className="flex flex-wrap gap-1.5 lg:flex-col">
          {data.words.map((w, i) => (
            <li
              key={`${w}-${i}`}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold",
                found.has(i)
                  ? `${HUES[i % HUES.length]} text-[#163020] line-through`
                  : "bg-secondary/60",
              )}
            >
              {found.has(i) && <Check className="h-3.5 w-3.5" aria-hidden />}
              {w}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
