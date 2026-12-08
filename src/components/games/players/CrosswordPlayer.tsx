import { useMemo, useRef, useState } from "react";
import { Eye, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { letterList } from "@/lib/games/text";
import { cn } from "@/lib/utils";
import {
  CheckError,
  EmptyGame,
  ResultCard,
  useChecker,
  useGamesText,
  type PlayerProps,
} from "../shared";

type Word = PlayerProps<"crossword">["data"]["words"][number];
const key = (r: number, c: number) => `${r},${c}`;
const cellsOf = (w: Word) =>
  Array.from({ length: w.length }, (_, i) =>
    w.dir === "across" ? key(w.row, w.col + i) : key(w.row + i, w.col),
  );

/**
 * Pick a clue or a square, then type; letters advance inside the selected word, Backspace goes
 * back, arrows move between squares. "Check" sends every word to the checker (server for shared
 * links); correct words turn green.
 */
export function CrosswordPlayer({ data, settings, check, onRestart }: PlayerProps<"crossword">) {
  const { g } = useGamesText();
  const words = data.words;
  const cells = useMemo(() => {
    const map = new Map<
      string,
      { row: number; col: number; across?: number; down?: number; number?: number }
    >();
    words.forEach((w, wi) =>
      cellsOf(w).forEach((k, i) => {
        const [row, col] = k.split(",").map(Number);
        const cell = map.get(k) ?? { row, col };
        cell[w.dir] = wi;
        if (i === 0) cell.number = w.number;
        map.set(k, cell);
      }),
    );
    return map;
  }, [words]);
  const [letters, setLetters] = useState<Record<string, string>>({});
  const [active, setActive] = useState(0);
  const [results, setResults] = useState<Record<
    string,
    { correct: boolean; solution?: string }
  > | null>(null);
  const [gaveUp, setGaveUp] = useState<number | null>(null); // score when the answers were revealed
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const checker = useChecker(check);
  if (!words.length || !data.rows) return <EmptyGame />;

  const activeCells = new Set(cellsOf(words[active]));
  const focus = (k: string) => inputs.current.get(k)?.focus();
  const select = (k: string) => {
    const cell = cells.get(k);
    if (!cell) return;
    const current = words[active];
    if (
      !activeCells.has(k) ||
      (current &&
        cell.across !== undefined &&
        cell.down !== undefined &&
        document.activeElement === inputs.current.get(k))
    ) {
      const prefer = activeCells.has(k) ? (current.dir === "across" ? "down" : "across") : "across";
      setActive(cell[prefer] ?? cell.across ?? cell.down ?? 0);
    }
  };
  const moveInWord = (k: string, delta: number) => {
    const list = cellsOf(words[active]);
    const i = list.indexOf(k);
    const next = list[i + delta];
    if (next) focus(next);
  };
  const type = (k: string, raw: string) => {
    if (gaveUp !== null) return;
    const value = letterList(raw).slice(-1)[0] ?? "";
    setResults(null);
    setLetters((l) => ({ ...l, [k]: value }));
    if (value) moveInWord(k, 1);
  };
  const onKey = (k: string, e: React.KeyboardEvent<HTMLInputElement>) => {
    const [r, c] = k.split(",").map(Number);
    const go = (dr: number, dc: number, dir: "across" | "down") => {
      e.preventDefault();
      const n = key(r + dr, c + dc);
      if (!cells.has(n)) return;
      const cell = cells.get(n)!;
      if (cell[dir] !== undefined) setActive(cell[dir]!);
      focus(n);
    };
    if (e.key === "Backspace" && !letters[k]) {
      e.preventDefault();
      const list = cellsOf(words[active]);
      const prev = list[list.indexOf(k) - 1];
      if (prev) {
        setLetters((l) => ({ ...l, [prev]: "" }));
        focus(prev);
      }
    } else if (e.key === "ArrowRight") go(0, 1, "across");
    else if (e.key === "ArrowLeft") go(0, -1, "across");
    else if (e.key === "ArrowDown") go(1, 0, "down");
    else if (e.key === "ArrowUp") go(-1, 0, "down");
    else if (e.key === "Enter") {
      e.preventDefault();
      void submit();
    }
  };
  const answers = () =>
    words.map((w) => ({
      word: w.id,
      text: cellsOf(w)
        .map((k) => letters[k] || "·")
        .join(""),
    }));
  const toResults = (list: NonNullable<Awaited<ReturnType<typeof check>>["results"]>) =>
    Object.fromEntries(
      list.map((r) => [
        r.id ?? "",
        { correct: r.correct, solution: typeof r.solution === "string" ? r.solution : undefined },
      ]),
    );
  const submit = async () => {
    if (gaveUp !== null) return;
    const res = await checker.run({ kind: "crossword", answers: answers() });
    if (res?.results) setResults(toResults(res.results));
  };
  // Giving up: the server returns the solutions once and ends this play.
  const reveal = async () => {
    const res = await checker.run({ kind: "crossword", answers: answers(), reveal: true });
    if (!res?.results) return;
    const next = toResults(res.results);
    const filled = { ...letters };
    words.forEach((w) => {
      const sol = next[w.id]?.solution;
      if (sol) letterList(sol).forEach((l, i) => (filled[cellsOf(w)[i]] = l));
    });
    setLetters(filled);
    setResults(next);
    setGaveUp(words.filter((w) => next[w.id]?.correct).length);
  };
  const correctCells = new Set(words.filter((w) => results?.[w.id]?.correct).flatMap(cellsOf));
  const score = results ? words.filter((w) => results[w.id]?.correct).length : 0;
  const allDone = Boolean(results) && score === words.length;
  const canReveal = settings.reveal_answers !== false && Boolean(results);
  const size = `min(2.6rem, calc((100vw - 3rem) / ${data.cols}))`;

  const clueList = (dir: "across" | "down") => (
    <div>
      <h4 className="mb-2 font-outfit text-sm font-extrabold uppercase tracking-wide text-[#163020]">
        {g(`play.${dir}`)}
      </h4>
      <ol className="space-y-1">
        {words.map((w, wi) =>
          w.dir === dir ? (
            <li key={w.id}>
              <button
                type="button"
                onClick={() => {
                  setActive(wi);
                  const first = cellsOf(w).find((k) => !letters[k]) ?? cellsOf(w)[0];
                  focus(first);
                }}
                className={cn(
                  "w-full rounded-xl px-2 py-1.5 text-left text-sm transition-colors",
                  wi === active ? "bg-primary/15 font-semibold" : "hover:bg-secondary/60",
                  results?.[w.id]?.correct && "text-emerald-700",
                )}
              >
                <span className="mr-1.5 font-bold">{w.number}.</span>
                {w.clue} <span className="text-muted-foreground">({w.length})</span>
              </button>
            </li>
          ) : null,
        )}
      </ol>
    </div>
  );

  return (
    <div className="space-y-5">
      <p className="text-center text-sm text-muted-foreground">{g("play.selectClue")}</p>
      <div className="flex flex-col items-center gap-6 lg:flex-row lg:items-start lg:justify-center">
        <div className="overflow-x-auto">
          <div
            className="grid gap-0.5 rounded-xl bg-[#163020]/10 p-1"
            style={{ gridTemplateColumns: `repeat(${data.cols}, ${size})` }}
          >
            {Array.from({ length: data.rows * data.cols }, (_, i) => {
              const r = Math.floor(i / data.cols);
              const c = i % data.cols;
              const k = key(r, c);
              const cell = cells.get(k);
              if (!cell) return <div key={k} style={{ width: size, height: size }} />;
              const wrong = results && !correctCells.has(k);
              return (
                <div key={k} className="relative" style={{ width: size, height: size }}>
                  {cell.number ? (
                    <span className="pointer-events-none absolute left-0.5 top-0 text-[0.55rem] font-bold leading-none text-muted-foreground">
                      {cell.number}
                    </span>
                  ) : null}
                  <input
                    ref={(el) => {
                      if (el) inputs.current.set(k, el);
                      else inputs.current.delete(k);
                    }}
                    value={letters[k] ?? ""}
                    onChange={(e) => type(k, e.target.value)}
                    onKeyDown={(e) => onKey(k, e)}
                    onFocus={() => select(k)}
                    onClick={() => select(k)}
                    maxLength={2}
                    readOnly={gaveUp !== null}
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    aria-label={`${r + 1}, ${c + 1}`}
                    className={cn(
                      "h-full w-full rounded-md border text-center text-base font-extrabold uppercase caret-transparent focus:outline-none focus:ring-2 focus:ring-primary sm:text-lg",
                      correctCells.has(k)
                        ? "border-emerald-400 bg-emerald-100 text-emerald-900"
                        : wrong
                          ? "border-rose-300 bg-rose-50"
                          : activeCells.has(k)
                            ? "border-primary/50 bg-primary/10"
                            : "border-border bg-white",
                    )}
                  />
                </div>
              );
            })}
          </div>
        </div>
        <div className="grid w-full max-w-md gap-4 sm:grid-cols-2 lg:grid-cols-1">
          {clueList("across")}
          {clueList("down")}
        </div>
      </div>
      {gaveUp !== null ? (
        <ResultCard correct={gaveUp} total={words.length} onRestart={onRestart}>
          <p className="text-sm text-muted-foreground">{g("play.gaveUp")}</p>
        </ResultCard>
      ) : allDone ? (
        <ResultCard correct={score} total={words.length} onRestart={onRestart} />
      ) : (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {results && (
            <p
              aria-live="polite"
              className="w-full text-center text-sm font-bold text-[#163020]"
            >{`${score} / ${words.length}`}</p>
          )}
          <Button className="rounded-full" onClick={() => void submit()} disabled={checker.pending}>
            {g("play.check")}
          </Button>
          {canReveal && (
            <Button
              variant="outline"
              className="rounded-full"
              onClick={() => void reveal()}
              disabled={checker.pending}
            >
              <Eye className="mr-1.5 h-4 w-4" aria-hidden />
              {g("play.showAnswers")}
            </Button>
          )}
          <Button variant="ghost" className="rounded-full" onClick={onRestart}>
            <RotateCcw className="mr-1.5 h-4 w-4" aria-hidden />
            {g("play.restart")}
          </Button>
        </div>
      )}
      <CheckError show={checker.error} />
    </div>
  );
}
