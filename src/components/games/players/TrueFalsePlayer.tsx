import { useState } from "react";
import { ArrowRight, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { shuffle } from "@/lib/games/random";
import {
  CheckError,
  ChoiceButton,
  EmptyGame,
  Feedback,
  ProgressDots,
  ResultCard,
  useChecker,
  useGamesText,
  type PlayerProps,
} from "../shared";

export function TrueFalsePlayer({ data, check, onRestart }: PlayerProps<"true_false">) {
  const { g } = useGamesText();
  const [statements] = useState(() => shuffle(data.statements));
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<boolean | null>(null);
  const [result, setResult] = useState<{ correct: boolean; solution?: boolean } | null>(null);
  const [score, setScore] = useState(0);
  const checker = useChecker(check);
  if (!statements.length) return <EmptyGame />;
  if (index >= statements.length)
    return <ResultCard correct={score} total={statements.length} onRestart={onRestart} />;
  const s = statements[index];

  const answer = async (value: boolean) => {
    if (result || checker.pending) return;
    setPicked(value);
    const res = await checker.run({ kind: "true_false", statement: s.id, value });
    if (!res) return setPicked(null);
    setResult({
      correct: res.correct,
      solution: typeof res.solution === "boolean" ? res.solution : undefined,
    });
    if (res.correct) setScore((n) => n + 1);
  };
  const stateOf = (value: boolean) =>
    result && picked === value
      ? result.correct
        ? "correct"
        : "wrong"
      : result && result.solution === value
        ? "solution"
        : "idle";

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <ProgressDots index={index} total={statements.length} />
      <p className="rounded-3xl bg-secondary/50 p-6 text-center font-outfit text-xl font-bold sm:text-2xl">
        {s.text}
      </p>
      <div className="grid grid-cols-2 gap-3">
        <ChoiceButton
          state={stateOf(true)}
          disabled={Boolean(result) || checker.pending}
          onClick={() => void answer(true)}
        >
          <span className="flex items-center justify-center gap-2">
            <Check className="h-5 w-5" aria-hidden />
            {g("play.trueLabel")}
          </span>
        </ChoiceButton>
        <ChoiceButton
          state={stateOf(false)}
          disabled={Boolean(result) || checker.pending}
          onClick={() => void answer(false)}
        >
          <span className="flex items-center justify-center gap-2">
            <X className="h-5 w-5" aria-hidden />
            {g("play.falseLabel")}
          </span>
        </ChoiceButton>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Feedback
          correct={result ? result.correct : null}
          answer={
            result && !result.correct && result.solution !== undefined
              ? g(result.solution ? "play.trueLabel" : "play.falseLabel")
              : null
          }
        />
        {result && (
          <Button
            onClick={() => (setIndex((i) => i + 1), setPicked(null), setResult(null))}
            className="rounded-full"
            autoFocus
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
