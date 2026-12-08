import { useState } from "react";
import { ArrowRight, Lightbulb } from "lucide-react";
import { Button } from "@/components/ui/button";
import { shuffle, shuffleChanged } from "@/lib/games/random";
import {
  CheckError,
  EmptyGame,
  Feedback,
  ProgressDots,
  ResultCard,
  useChecker,
  useGamesText,
  type PlayerProps,
} from "../shared";
import { TileArrange } from "./TileArrange";

export function WordOrderPlayer({ data, check, onRestart }: PlayerProps<"word_order">) {
  const { g } = useGamesText();
  const [sentences] = useState(() =>
    shuffle(data.sentences).map((s) => ({ ...s, tokens: shuffleChanged(s.tokens) })),
  );
  const [index, setIndex] = useState(0);
  const [result, setResult] = useState<{ correct: boolean; solution?: string } | null>(null);
  const [score, setScore] = useState(0);
  const checker = useChecker(check);
  if (!sentences.length) return <EmptyGame />;
  if (index >= sentences.length)
    return <ResultCard correct={score} total={sentences.length} onRestart={onRestart} />;
  const s = sentences[index];
  const submit = async (tokens: string[]) => {
    const res = await checker.run({ kind: "word_order", sentence: s.id, tokens });
    if (!res) return;
    setResult({
      correct: res.correct,
      solution: typeof res.solution === "string" ? res.solution : undefined,
    });
    if (res.correct) setScore((n) => n + 1);
  };
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <ProgressDots index={index} total={sentences.length} />
      <p className="text-center text-sm text-muted-foreground">{g("play.tapWords")}</p>
      {s.hint && (
        <p className="flex items-center justify-center gap-2 font-semibold text-[#163020]">
          <Lightbulb className="h-4 w-4 text-amber-500" aria-hidden />
          {s.hint}
        </p>
      )}
      <TileArrange
        key={s.id}
        tiles={s.tokens}
        letters={false}
        disabled={Boolean(result) || checker.pending}
        onComplete={(t) => void submit(t)}
        feedback={result ? result.correct : null}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Feedback
          correct={result ? result.correct : null}
          answer={result && !result.correct ? result.solution : null}
        />
        {result && (
          <Button
            className="rounded-full"
            autoFocus
            onClick={() => (setIndex((i) => i + 1), setResult(null))}
          >
            {g("play.next")}
            <ArrowRight className="ml-1.5 h-4 w-4" aria-hidden />
          </Button>
        )}
      </div>
      <CheckError show={checker.error} />
    </div>
  );
}
