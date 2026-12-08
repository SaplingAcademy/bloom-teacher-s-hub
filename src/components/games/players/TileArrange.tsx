import { useEffect, useRef, useState } from "react";
import { Delete, Eraser } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useGamesText } from "../shared";

/**
 * Tap tiles to build the answer (letters for anagrams, words for sentences); tap a placed tile to
 * send it back. Keyboard: typing a letter picks the first unused matching tile (anagram),
 * Backspace removes the last tile, Enter checks.
 */
export function TileArrange({
  tiles,
  disabled,
  onComplete,
  letters,
  feedback,
  solution,
}: {
  tiles: string[];
  disabled: boolean;
  onComplete: (answer: string[]) => void;
  letters: boolean;
  feedback: boolean | null;
  solution?: string | null;
}) {
  const { g } = useGamesText();
  const [placed, setPlaced] = useState<number[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const used = new Set(placed);
  const full = placed.length === tiles.length;
  useEffect(() => box.current?.focus(), []);

  const add = (i: number) => !disabled && !used.has(i) && setPlaced((p) => [...p, i]);
  const remove = (pos: number) => !disabled && setPlaced((p) => p.filter((_, k) => k !== pos));
  const onKey = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (e.key === "Backspace") {
      e.preventDefault();
      setPlaced((p) => p.slice(0, -1));
    } else if (e.key === "Enter" && full) {
      e.preventDefault();
      onComplete(placed.map((i) => tiles[i]));
    } else if (letters && e.key.length === 1) {
      const target = e.key.toLocaleUpperCase("pt-BR");
      const i = tiles.findIndex((t, k) => !used.has(k) && t === target);
      if (i >= 0) add(i);
    }
  };
  const tileCls = letters
    ? "h-12 min-w-12 px-3 text-xl font-extrabold sm:h-14 sm:min-w-14 sm:text-2xl"
    : "min-h-11 px-4 py-2 text-base font-bold";

  return (
    <div className="space-y-4">
      <div
        ref={box}
        tabIndex={0}
        onKeyDown={onKey}
        aria-label={g("play.answerArea")}
        className={cn(
          "flex min-h-20 flex-wrap items-center justify-center gap-2 rounded-3xl border-2 border-dashed p-3 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30",
          feedback === true && "border-emerald-400 bg-emerald-50",
          feedback === false && "border-rose-300 bg-rose-50",
          feedback === null && "border-primary/30 bg-primary/5",
        )}
      >
        {placed.map((i, pos) => (
          <button
            key={`${i}-${pos}`}
            type="button"
            onClick={() => remove(pos)}
            className={cn(
              "rounded-xl bg-[#163020] text-white shadow-sm transition-transform hover:-translate-y-0.5",
              tileCls,
            )}
          >
            {tiles[i]}
          </button>
        ))}
      </div>
      {solution ? (
        <p className="text-center text-sm font-semibold text-emerald-800">{solution}</p>
      ) : null}
      <div className="flex flex-wrap justify-center gap-2">
        {tiles.map((t, i) => (
          <button
            key={i}
            type="button"
            disabled={used.has(i) || disabled}
            onClick={() => add(i)}
            className={cn(
              "rounded-xl border-2 border-border bg-card shadow-sm transition-all hover:-translate-y-0.5 hover:border-primary/50 disabled:opacity-25 disabled:hover:translate-y-0",
              tileCls,
            )}
          >
            {t}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setPlaced((p) => p.slice(0, -1))}
          disabled={disabled || !placed.length}
        >
          <Delete className="mr-1.5 h-4 w-4" aria-hidden />
          {g("play.backspace")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setPlaced([])}
          disabled={disabled || !placed.length}
        >
          <Eraser className="mr-1.5 h-4 w-4" aria-hidden />
          {g("play.clear")}
        </Button>
        <Button
          className="rounded-full"
          onClick={() => onComplete(placed.map((i) => tiles[i]))}
          disabled={disabled || !full}
        >
          {g("play.check")}
        </Button>
      </div>
    </div>
  );
}
