import { useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { shuffle } from "@/lib/games/random";
import { cn } from "@/lib/utils";
import {
  CheckError,
  EmptyGame,
  ResultCard,
  useChecker,
  useGamesText,
  type PlayerProps,
} from "../shared";

/** Cards face down; two at a time; pairs stay visible; attempts counted. */
export function MemoryPlayer({ data, check, onRestart }: PlayerProps<"memory">) {
  const { gf } = useGamesText();
  const [cards] = useState(() => shuffle(data.cards));
  const [open, setOpen] = useState<string[]>([]);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [attempts, setAttempts] = useState(0);
  const checker = useChecker(check);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!cards.length) return <EmptyGame />;
  if (done.size === cards.length)
    return (
      <ResultCard onRestart={onRestart}>
        <p className="font-semibold text-[#163020]">{gf("play.attempts", { n: attempts })}</p>
      </ResultCard>
    );

  const flip = async (id: string) => {
    if (checker.pending || done.has(id) || open.includes(id) || open.length === 2) return;
    const next = [...open, id];
    setOpen(next);
    if (next.length < 2) return;
    setAttempts((n) => n + 1);
    const res = await checker.run({ kind: "memory", a: next[0], b: next[1] });
    if (res?.correct) {
      setDone((s) => new Set([...s, ...next]));
      setOpen([]);
    } else timer.current = setTimeout(() => setOpen([]), 900);
  };
  const cols =
    cards.length <= 8
      ? "grid-cols-2 sm:grid-cols-4"
      : cards.length <= 12
        ? "grid-cols-3 sm:grid-cols-4"
        : "grid-cols-3 sm:grid-cols-6";

  return (
    <div className="space-y-4">
      <p className="text-center text-sm font-semibold text-muted-foreground" aria-live="polite">
        {gf("play.attempts", { n: attempts })}
      </p>
      <div className={cn("mx-auto grid max-w-3xl gap-2 sm:gap-3", cols)}>
        {cards.map((c, i) => {
          const visible = open.includes(c.id) || done.has(c.id);
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => void flip(c.id)}
              aria-label={visible ? c.text || `#${i + 1}` : `#${i + 1}`}
              className={cn(
                "flex aspect-[4/3] items-center justify-center rounded-2xl border-2 p-2 text-center text-sm font-bold transition-all duration-300 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30 sm:text-base",
                !visible && "border-[#163020]/20 bg-[#163020] text-white hover:-translate-y-0.5",
                visible &&
                  !done.has(c.id) &&
                  "border-primary bg-card motion-safe:animate-in motion-safe:zoom-in-95",
                done.has(c.id) && "border-emerald-400 bg-emerald-50 text-emerald-900",
              )}
            >
              {visible ? (
                <span className="flex flex-col items-center gap-1">
                  {c.image_url ? (
                    <img
                      src={c.image_url}
                      alt=""
                      className="h-12 w-12 rounded-lg object-cover"
                      loading="lazy"
                      referrerPolicy="no-referrer"
                    />
                  ) : null}
                  <span className="break-words">{c.text}</span>
                </span>
              ) : (
                <Sparkles className="h-6 w-6 opacity-70" aria-hidden />
              )}
            </button>
          );
        })}
      </div>
      <CheckError show={checker.error} />
    </div>
  );
}
