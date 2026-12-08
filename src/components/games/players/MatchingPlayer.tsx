import { useState } from "react";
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

/** Pick a left item, then its match (or the other way round). Wrong picks flash and count. */
export function MatchingPlayer({ data, check, onRestart }: PlayerProps<"matching">) {
  const { g, gf } = useGamesText();
  const [left] = useState(() => shuffle(data.left));
  const [right] = useState(() => shuffle(data.right));
  const [selLeft, setSelLeft] = useState<string | null>(null);
  const [selRight, setSelRight] = useState<string | null>(null);
  const [matched, setMatched] = useState<Record<string, string>>({}); // left id -> right id
  const [wrong, setWrong] = useState<string[]>([]);
  const [missed, setMissed] = useState<Set<string>>(new Set());
  const [attempts, setAttempts] = useState(0);
  const checker = useChecker(check);
  if (!left.length) return <EmptyGame />;
  const matchedRight = new Set(Object.values(matched));
  if (Object.keys(matched).length === left.length)
    return (
      <ResultCard correct={left.length - missed.size} total={left.length} onRestart={onRestart}>
        <p className="text-sm text-muted-foreground">{gf("play.attempts", { n: attempts })}</p>
      </ResultCard>
    );

  const tryPair = async (l: string, r: string) => {
    setAttempts((n) => n + 1);
    const res = await checker.run({ kind: "matching", left: l, right: r });
    setSelLeft(null);
    setSelRight(null);
    if (!res) return;
    if (res.correct) setMatched((m) => ({ ...m, [l]: r }));
    else {
      setMissed((s) => new Set(s).add(l));
      setWrong([l, r]);
      setTimeout(() => setWrong([]), 700);
    }
  };
  const pickLeft = (id: string) => {
    if (matched[id] || checker.pending) return;
    if (selRight) void tryPair(id, selRight);
    else setSelLeft(id === selLeft ? null : id);
  };
  const pickRight = (id: string) => {
    if (matchedRight.has(id) || checker.pending) return;
    if (selLeft) void tryPair(selLeft, id);
    else setSelRight(id === selRight ? null : id);
  };
  const tile = (active: boolean, done: boolean, bad: boolean) =>
    cn(
      "flex min-h-14 w-full items-center gap-3 rounded-2xl border-2 px-4 py-3 text-left font-semibold transition-all focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30",
      done && "border-emerald-400 bg-emerald-50 text-emerald-900",
      !done && active && "border-primary bg-primary/10 shadow-sm",
      !done && !active && "border-border bg-card hover:border-primary/40",
      bad && "border-rose-400 bg-rose-50 motion-safe:animate-pulse",
    );

  return (
    <div className="space-y-4">
      <p className="text-center text-sm text-muted-foreground">{g("play.pairsHint")}</p>
      <div className="grid grid-cols-2 gap-3 sm:gap-6">
        <ul className="space-y-2">
          {left.map((l) => (
            <li key={l.id}>
              <button
                type="button"
                aria-pressed={selLeft === l.id}
                disabled={Boolean(matched[l.id])}
                className={tile(selLeft === l.id, Boolean(matched[l.id]), wrong.includes(l.id))}
                onClick={() => pickLeft(l.id)}
              >
                {l.text}
              </button>
            </li>
          ))}
        </ul>
        <ul className="space-y-2">
          {right.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                aria-pressed={selRight === r.id}
                disabled={matchedRight.has(r.id)}
                className={tile(selRight === r.id, matchedRight.has(r.id), wrong.includes(r.id))}
                onClick={() => pickRight(r.id)}
              >
                {r.image_url ? (
                  <img
                    src={r.image_url}
                    alt={r.text || ""}
                    className="h-12 w-12 shrink-0 rounded-lg object-cover"
                    loading="lazy"
                    referrerPolicy="no-referrer"
                  />
                ) : null}
                <span>{r.text}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <p className="text-center text-xs font-semibold text-muted-foreground">
        {gf("play.attempts", { n: attempts })}
      </p>
      <CheckError show={checker.error} />
    </div>
  );
}
