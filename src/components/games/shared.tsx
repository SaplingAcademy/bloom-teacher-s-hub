import { useCallback, useState, type ReactNode } from "react";
import { Check, RotateCcw, Trophy, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/hooks/use-language";
import { cn } from "@/lib/utils";
import type {
  CheckRequest,
  CheckResult,
  Checker,
  GameSettings,
  PlayData,
  GameKind,
} from "@/lib/games/types";

const K = "interactiveGames";

/** `t` scoped to interactiveGames plus `{param}` interpolation. */
export function useGamesText() {
  const { t, lang } = useLanguage();
  const g = useCallback((key: string) => t(`${K}.${key}`), [t]);
  const gf = useCallback(
    (key: string, params: Record<string, string | number>) =>
      Object.entries(params).reduce(
        (s, [k, v]) => s.split(`{${k}}`).join(String(v)),
        t(`${K}.${key}`),
      ),
    [t],
  );
  return { g, gf, lang };
}

export interface PlayerProps<KK extends GameKind> {
  data: PlayData<KK>;
  settings: GameSettings;
  check: Checker;
  onRestart: () => void;
}

export type CheckErrorKind = false | "failed" | "rate_limited" | "limit";

/** Wraps the checker with pending/error state (no answer is assumed when the check fails). */
export function useChecker(check: Checker) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<CheckErrorKind>(false);
  const run = useCallback(
    async (req: CheckRequest): Promise<CheckResult | null> => {
      setPending(true);
      setError(false);
      try {
        return await check(req);
      } catch (e) {
        const code = (e as { code?: string } | null)?.code;
        setError(code === "rate_limited" || code === "limit" ? code : "failed");
        return null;
      } finally {
        setPending(false);
      }
    },
    [check],
  );
  return { run, pending, error };
}

export function CheckError({ show }: { show: CheckErrorKind | boolean }) {
  const { g } = useGamesText();
  if (!show) return null;
  const key =
    show === "rate_limited"
      ? "play.rateLimited"
      : show === "limit"
        ? "play.limitReached"
        : "play.checkError";
  return (
    <p role="alert" className="text-center text-sm font-semibold text-rose-700">
      {g(key)}
    </p>
  );
}

/** Immediate feedback line (announced to screen readers). */
export function Feedback({ correct, answer }: { correct: boolean | null; answer?: string | null }) {
  const { g, gf } = useGamesText();
  return (
    <div aria-live="polite" className="min-h-[1.75rem]">
      {correct !== null && (
        <p
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-bold",
            correct ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800",
          )}
        >
          {correct ? (
            <Check className="h-4 w-4" aria-hidden />
          ) : (
            <X className="h-4 w-4" aria-hidden />
          )}
          {correct ? g("play.correct") : g("play.wrong")}
          {!correct && answer ? (
            <span className="font-medium"> · {gf("play.answerWas", { answer })}</span>
          ) : null}
        </p>
      )}
    </div>
  );
}

export function ResultCard({
  correct,
  total,
  onRestart,
  children,
}: {
  correct?: number;
  total?: number;
  onRestart: () => void;
  children?: ReactNode;
}) {
  const { g, gf } = useGamesText();
  const pct = total ? Math.round(((correct ?? 0) / total) * 100) : null;
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 rounded-3xl border border-emerald-200 bg-emerald-50/70 p-8 text-center motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95">
      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-white text-amber-500 shadow-sm">
        <Trophy className="h-8 w-8" aria-hidden />
      </span>
      <h3 className="font-outfit text-2xl font-extrabold text-[#163020]">{g("play.finished")}</h3>
      {total !== undefined && (
        <p className="text-lg font-bold text-[#163020]" data-testid="game-score">
          {gf("play.score", { correct: correct ?? 0, total })}
          {pct !== null && (
            <span className="ml-2 text-sm font-semibold text-muted-foreground">({pct}%)</span>
          )}
        </p>
      )}
      {children}
      <Button onClick={onRestart} className="rounded-full">
        <RotateCcw className="mr-1.5 h-4 w-4" aria-hidden />
        {g("play.restart")}
      </Button>
    </div>
  );
}

export function ProgressDots({ index, total }: { index: number; total: number }) {
  const { gf } = useGamesText();
  return (
    <div className="flex items-center gap-3">
      <div
        className="h-2 flex-1 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={index}
      >
        <div
          className="h-full rounded-full bg-primary transition-all"
          style={{ width: `${total ? (index / total) * 100 : 0}%` }}
        />
      </div>
      <span className="shrink-0 text-xs font-semibold text-muted-foreground">
        {gf("play.itemOf", { n: Math.min(index + 1, total), total })}
      </span>
    </div>
  );
}

export function EmptyGame() {
  const { g } = useGamesText();
  return (
    <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">
      {g("play.empty")}
    </p>
  );
}

/** Big, friendly answer button used by quiz / true-false. */
export function ChoiceButton({
  children,
  state,
  disabled,
  onClick,
}: {
  children: ReactNode;
  state: "idle" | "correct" | "wrong" | "solution";
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "min-h-14 w-full rounded-2xl border-2 px-4 py-3 text-left text-base font-semibold transition-all focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30 disabled:cursor-default",
        state === "idle" &&
          "border-border bg-card hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-sm",
        state === "correct" && "border-emerald-500 bg-emerald-50 text-emerald-900",
        state === "wrong" && "border-rose-400 bg-rose-50 text-rose-900",
        state === "solution" &&
          "border-emerald-400 border-dashed bg-emerald-50/60 text-emerald-900",
      )}
    >
      {children}
    </button>
  );
}
