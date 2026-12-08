import { useState } from "react";
import { ArrowRight } from "lucide-react";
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

/** One question at a time; questions and options are shuffled on every round. */
export function QuizPlayer({ data, check, onRestart }: PlayerProps<"quiz">) {
  const { g } = useGamesText();
  const [questions] = useState(() =>
    shuffle(data.questions).map((q) => ({ ...q, options: shuffle(q.options) })),
  );
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [result, setResult] = useState<{ correct: boolean; solution?: number } | null>(null);
  const [score, setScore] = useState(0);
  const checker = useChecker(check);
  if (!questions.length) return <EmptyGame />;
  if (index >= questions.length)
    return <ResultCard correct={score} total={questions.length} onRestart={onRestart} />;
  const q = questions[index];

  const answer = async (option: number) => {
    if (result || checker.pending) return;
    setPicked(option);
    const res = await checker.run({ kind: "quiz", question: q.id, option });
    if (!res) return setPicked(null);
    setResult({
      correct: res.correct,
      solution: typeof res.solution === "number" ? res.solution : undefined,
    });
    if (res.correct) setScore((s) => s + 1);
  };
  const next = () => {
    setIndex((i) => i + 1);
    setPicked(null);
    setResult(null);
  };
  const solutionText =
    result && !result.correct && result.solution !== undefined
      ? q.options.find((o) => o.id === result.solution)?.text
      : null;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <ProgressDots index={index} total={questions.length} />
      <h3 className="text-center font-outfit text-xl font-bold text-foreground sm:text-2xl">
        {q.prompt}
      </h3>
      <div className="grid gap-3 sm:grid-cols-2">
        {q.options.map((o) => (
          <ChoiceButton
            key={o.id}
            disabled={Boolean(result) || checker.pending}
            onClick={() => void answer(o.id)}
            state={
              result && picked === o.id
                ? result.correct
                  ? "correct"
                  : "wrong"
                : result && result.solution === o.id
                  ? "solution"
                  : "idle"
            }
          >
            {o.text}
          </ChoiceButton>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Feedback correct={result ? result.correct : null} answer={solutionText} />
        {result && (
          <Button onClick={next} className="rounded-full" autoFocus>
            {g("play.next")}
            <ArrowRight className="ml-1.5 h-4 w-4" aria-hidden />
          </Button>
        )}
      </div>
      <CheckError show={checker.error} />
    </div>
  );
}
