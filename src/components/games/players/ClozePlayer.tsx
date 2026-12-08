import { Fragment, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { shuffle } from "@/lib/games/random";
import { cn } from "@/lib/utils";
import {
  CheckError,
  EmptyGame,
  ProgressDots,
  ResultCard,
  useChecker,
  useGamesText,
  type PlayerProps,
} from "../shared";

/** One sentence per screen; every blank is a text field; Enter checks. Score counts blanks. */
export function ClozePlayer({ data, check, onRestart }: PlayerProps<"cloze">) {
  const { g, gf } = useGamesText();
  const [sentences] = useState(() => shuffle(data.sentences.filter((s) => s.blanks > 0)));
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<string[]>([]);
  const [results, setResults] = useState<{ correct: boolean; solution?: unknown }[] | null>(null);
  const [score, setScore] = useState(0);
  const total = sentences.reduce((n, s) => n + s.blanks, 0);
  const checker = useChecker(check);
  const first = useRef<HTMLInputElement>(null);
  if (!sentences.length) return <EmptyGame />;
  if (index >= sentences.length)
    return <ResultCard correct={score} total={total} onRestart={onRestart} />;
  const s = sentences[index];
  const submit = async () => {
    if (results || checker.pending) return;
    const res = await checker.run({
      kind: "cloze",
      sentence: s.id,
      answers: Array.from({ length: s.blanks }, (_, i) => answers[i] ?? ""),
    });
    if (!res?.results) return;
    setResults(res.results);
    setScore((n) => n + res.results!.filter((r) => r.correct).length);
  };
  const next = () => {
    setIndex((i) => i + 1);
    setAnswers([]);
    setResults(null);
    setTimeout(() => first.current?.focus(), 0);
  };
  const allRight = results?.every((r) => r.correct);

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <ProgressDots index={index} total={sentences.length} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        className="rounded-3xl bg-secondary/40 p-6 text-lg leading-[3rem] sm:text-xl"
      >
        {s.texts.map((text, i) => (
          <Fragment key={i}>
            <span className="whitespace-pre-wrap">{text}</span>
            {i < s.blanks && (
              <span className="inline-flex flex-col align-middle">
                <input
                  ref={i === 0 ? first : undefined}
                  autoFocus={i === 0}
                  value={answers[i] ?? ""}
                  disabled={Boolean(results)}
                  aria-label={gf("play.itemOf", { n: i + 1, total: s.blanks })}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  onChange={(e) =>
                    setAnswers((a) => Object.assign([...a], { [i]: e.target.value }))
                  }
                  className={cn(
                    "mx-1 h-11 w-36 rounded-xl border-2 bg-card px-3 text-center text-base font-bold focus:outline-none focus:ring-4 focus:ring-primary/30 sm:w-44",
                    !results && "border-primary/40",
                    results?.[i]?.correct === true &&
                      "border-emerald-500 bg-emerald-50 text-emerald-900",
                    results?.[i]?.correct === false && "border-rose-400 bg-rose-50 text-rose-900",
                  )}
                />
                {results?.[i] && !results[i].correct && typeof results[i].solution === "string" ? (
                  <span className="-mt-2 text-center text-xs font-bold leading-5 text-emerald-700">
                    {results[i].solution as string}
                  </span>
                ) : null}
              </span>
            )}
          </Fragment>
        ))}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p
          aria-live="polite"
          className={cn("text-sm font-bold", allRight ? "text-emerald-700" : "text-rose-700")}
        >
          {results
            ? allRight
              ? g("play.correct")
              : gf("play.score", {
                  correct: results.filter((r) => r.correct).length,
                  total: results.length,
                })
            : ""}
        </p>
        {results ? (
          <Button className="rounded-full" autoFocus onClick={next}>
            {g("play.next")}
            <ArrowRight className="ml-1.5 h-4 w-4" aria-hidden />
          </Button>
        ) : (
          <Button className="rounded-full" onClick={() => void submit()} disabled={checker.pending}>
            {g("play.check")}
          </Button>
        )}
      </div>
      <CheckError show={checker.error} />
    </div>
  );
}
