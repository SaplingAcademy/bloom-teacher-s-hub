import { Fragment } from "react";
import { Check } from "lucide-react";
import { useLanguage } from "@/hooks/use-language";
import { fmt } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * Indicador em etapas do primeiro diagnóstico: um círculo por aula avaliada, até `total`.
 * Apenas apresentação: recebe a contagem já calculada (aulas distintas com registro).
 */
export function ProgressMilestones({ count, total }: { count: number; total: number }) {
  const { t } = useLanguage();
  const done = Math.min(Math.max(0, count), total);
  const remaining = total - done;
  const complete = done >= total;
  const status = complete
    ? t("progress.milestoneDone")
    : done === 0
      ? t("progress.milestoneNoneBody")
      : fmt(t(remaining === 1 ? "progress.milestoneRemainingOne" : "progress.milestoneRemaining"), remaining);
  const headline = done === 0 ? t("progress.milestoneNoneTitle") : fmt(t("progress.milestoneCount"), done, total);

  return <section className="rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-6" aria-labelledby="progress-milestones-title" data-testid="progress-milestones">
    <h3 id="progress-milestones-title" className="font-display text-lg font-bold text-foreground">{t("progress.milestoneTitle")}</h3>
    <p className="mt-0.5 text-sm text-muted-foreground">{t("progress.milestoneSubtitle")}</p>

    <ol
      className="mt-5 flex max-w-md items-center px-1"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      aria-valuetext={fmt(t("progress.milestoneCount"), done, total)}
      aria-labelledby="progress-milestones-title"
    >
      {Array.from({ length: total }, (_, i) => {
        const step = i + 1;
        const state = step <= done ? "done" : step === done + 1 ? "next" : "todo";
        return <Fragment key={step}>
          {i > 0 && <li aria-hidden="true" className={cn("h-0.5 min-w-3 flex-1 rounded-full transition-colors", step <= done ? "bg-primary" : "bg-border")} />}
          <li data-state={state} className="flex shrink-0 items-center justify-center">
            <span className={cn(
              "flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold transition-colors sm:h-10 sm:w-10",
              state === "done" && "bg-primary text-primary-foreground shadow-sm",
              state === "next" && "border-2 border-primary bg-primary/10 text-primary ring-4 ring-primary/10",
              state === "todo" && "border border-border bg-muted/40 text-muted-foreground",
            )}>
              {state === "done" ? <Check className="h-4 w-4 sm:h-5 sm:w-5" strokeWidth={3} aria-hidden="true" /> : <span aria-hidden="true">{step}</span>}
            </span>
          </li>
        </Fragment>;
      })}
    </ol>

    <div className="mt-5 space-y-0.5" aria-live="polite">
      <p className="text-sm font-semibold text-foreground" data-testid="progress-counter">{headline}</p>
      <p className={cn("text-sm", complete ? "font-medium text-primary" : "text-muted-foreground")}>{status}</p>
    </div>
  </section>;
}
