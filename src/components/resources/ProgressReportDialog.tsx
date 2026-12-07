import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, ClipboardCheck, ExternalLink, LineChart } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { StudentProgressSection } from "@/components/bloom/StudentProgressSection";
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { useStudentsQuery } from "@/hooks/use-students-query";
import { fmt } from "@/lib/i18n";
import {
  FIRST_REPORT_THRESHOLD,
  countEvaluatedLessons,
  fetchProgressForStudent,
  progressQueryKey,
} from "@/lib/progress-records";

/** Students who are no longer taught still keep their history, so they stay listed after the rest. */
const INACTIVE = new Set(["Inactive", "Archived"]);

/**
 * "Novo Relatório de Progresso" from Recursos e Modelos. It is only an entry point: after choosing
 * a student it renders the existing Progress module (StudentProgressSection, the same component as
 * the student profile's Progress tab), so records are created, edited and read through the same
 * code, query cache and RLS-scoped table (`lesson_progress_records`, teacher_id = auth.uid()).
 */
export function ProgressReportDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, lang } = useLanguage();
  const { user } = useAuth();
  const P = (k: string) => t(`progressLauncher.${k}`);
  const { students, isLoading, error, refetch } = useStudentsQuery(user?.id, lang);
  const [studentId, setStudentId] = useState("");

  // A fresh choice each time the dialog opens.
  useEffect(() => {
    if (open) setStudentId("");
  }, [open]);

  const options = useMemo(
    () =>
      [...students].sort(
        (a, b) =>
          Number(INACTIVE.has(a.status)) - Number(INACTIVE.has(b.status)) ||
          a.name.localeCompare(b.name, lang === "pt" ? "pt-BR" : "en"),
      ),
    [students, lang],
  );
  const student = options.find((s) => s.id === studentId) ?? null;

  // Same query (key and fetcher) as StudentProgressSection, so this read is shared from the cache.
  const recordsQuery = useQuery({
    queryKey: progressQueryKey(user?.id, student?.id),
    queryFn: () => fetchProgressForStudent(user!.id, student!.id),
    enabled: Boolean(user?.id && student),
    retry: false,
  });
  const evaluated = recordsQuery.data ? countEvaluatedLessons(recordsQuery.data) : null;
  // Guidance only: the existing rule (FIRST_REPORT_THRESHOLD) is unchanged and still enforced
  // by the generator and the database.
  const needsEvaluations =
    student !== null && evaluated !== null && evaluated < FIRST_REPORT_THRESHOLD;
  const remaining = evaluated === null ? 0 : Math.max(0, FIRST_REPORT_THRESHOLD - evaluated);

  const openProfileLink = (variant: "inline" | "cta") =>
    student && (
      <Link
        to="/students"
        search={{ studentId: student.id, tab: "Progress" }}
        onClick={() => onOpenChange(false)}
        data-testid="progress-report-open-profile"
        className={
          variant === "cta"
            ? "inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground shadow-sm hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            : "inline-flex items-center gap-1 rounded-md text-xs font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        }
      >
        {variant === "cta" ? (
          <>
            {P("openProfile")} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </>
        ) : (
          <>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> {P("openProfile")}
          </>
        )}
      </Link>
    );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className="flex h-[100dvh] max-h-[100dvh] w-full max-w-3xl flex-col gap-0 overflow-hidden p-0 sm:h-auto sm:max-h-[92vh] sm:rounded-2xl"
      >
        <DialogHeader className="shrink-0 space-y-1 border-b border-border px-5 py-3.5 pr-12 text-left">
          <DialogTitle className="flex items-center gap-2 font-display text-lg font-bold">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <LineChart className="h-4 w-4" aria-hidden="true" />
            </span>
            {P("title")}
          </DialogTitle>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain bg-muted/20 px-5 py-5">
          <div className="space-y-1.5 rounded-2xl border border-border bg-card p-4 shadow-sm">
            <Label
              htmlFor="progress-report-student"
              className="text-sm font-semibold text-foreground"
            >
              {P("student")}
            </Label>
            {isLoading ? (
              <p role="status" className="text-xs text-muted-foreground">
                {P("loading")}
              </p>
            ) : error ? (
              <div className="flex flex-wrap items-center gap-2">
                <p role="alert" className="text-xs text-destructive">
                  {P("error")}
                </p>
                <Button type="button" variant="outline" size="sm" onClick={() => void refetch()}>
                  {P("retry")}
                </Button>
              </div>
            ) : options.length === 0 ? (
              <p className="text-xs text-muted-foreground">{P("empty")}</p>
            ) : (
              <Select value={studentId} onValueChange={setStudentId}>
                <SelectTrigger
                  id="progress-report-student"
                  data-testid="progress-report-student"
                  className="h-10 w-full rounded-xl text-sm sm:w-96"
                >
                  <SelectValue placeholder={P("studentPlaceholder")} />
                </SelectTrigger>
                <SelectContent>
                  {options.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {INACTIVE.has(s.status) ? `${s.name} · ${P("inactive")}` : s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <p className="text-[11px] text-muted-foreground">{P("pickHint")}</p>
            {!needsEvaluations && openProfileLink("inline")}
          </div>

          {needsEvaluations && student && (
            <section
              role="status"
              aria-labelledby="progress-report-threshold-heading"
              data-testid="progress-report-needs-evaluations"
              className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-950 shadow-sm dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-50"
            >
              <div className="flex gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-900/60 dark:text-amber-200">
                  <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0 space-y-1">
                  <p
                    id="progress-report-threshold-heading"
                    className="text-sm font-semibold leading-snug"
                  >
                    {fmt(P("thresholdHeading"), student.name, FIRST_REPORT_THRESHOLD)}
                  </p>
                  <p className="text-sm" data-testid="progress-report-needs-count">
                    {fmt(P("thresholdCount"), evaluated, FIRST_REPORT_THRESHOLD)}{" "}
                    <strong className="font-semibold" data-testid="progress-report-needs-remaining">
                      {remaining === 1
                        ? P("thresholdRemainingOne")
                        : fmt(P("thresholdRemaining"), remaining)}
                    </strong>
                  </p>
                </div>
              </div>
              <div
                className="flex gap-1.5"
                role="img"
                aria-label={fmt(P("thresholdProgress"), evaluated, FIRST_REPORT_THRESHOLD)}
              >
                {Array.from({ length: FIRST_REPORT_THRESHOLD }, (_, i) => (
                  <span
                    key={i}
                    className={`h-1.5 flex-1 rounded-full ${i < (evaluated ?? 0) ? "bg-amber-500" : "bg-amber-200 dark:bg-amber-900"}`}
                  />
                ))}
              </div>
              <div className="space-y-1 rounded-xl bg-white/70 p-3 text-sm dark:bg-black/20">
                <p className="font-medium">{P("thresholdTogether")}</p>
                <p className="text-xs text-amber-900/80 dark:text-amber-100/80">
                  {P("thresholdNextStep")}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">{openProfileLink("cta")}</div>
            </section>
          )}

          {student && (
            <StudentProgressSection
              key={student.id}
              studentId={student.id}
              studentName={student.name}
            />
          )}
        </div>

        <footer className="flex shrink-0 justify-start border-t border-border bg-card px-5 py-3">
          <Button
            type="button"
            variant="outline"
            className="h-9 gap-1.5 rounded-xl text-xs font-semibold"
            onClick={() => onOpenChange(false)}
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> {P("back")}
          </Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
