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

export function AnagramPlayer({ data, check, onRestart }: PlayerProps<"anagram">) {
  const { g } = useGamesText();
  const [words] = useState(() =>
    shuffle(data.words).map((w) => ({ ...w, letters: shuffleChanged(w.letters) })),
  );
  const [index, setIndex] = useState(0);
  const [result, setResult] = useState<{ correct: boolean; solution?: string } | null>(null);
  const [score, setScore] = useState(0);
  const checker = useChecker(check);
  if (!words.length) return <EmptyGame />;
  if (index >= words.length)
    return <ResultCard correct={score} total={words.length} onRestart={onRestart} />;
  const w = words[index];
  const submit = async (answer: string[]) => {
    const res = await checker.run({ kind: "anagram", word: w.id, text: answer.join("") });
    if (!res) return;
    setResult({
      correct: res.correct,
      solution: typeof res.solution === "string" ? res.solution : undefined,
    });
    if (res.correct) setScore((s) => s + 1);
  };
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <ProgressDots index={index} total={words.length} />
      <p className="text-center text-sm text-muted-foreground">{g("play.tapLetters")}</p>
      {w.hint && (
        <p className="flex items-center justify-center gap-2 text-center font-semibold text-[#163020]">
          <Lightbulb className="h-4 w-4 text-amber-500" aria-hidden />
          {w.hint}
        </p>
      )}
      <TileArrange
        key={w.id}
        tiles={w.letters}
        letters
        disabled={Boolean(result) || checker.pending}
        onComplete={(a) => void submit(a)}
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
