import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Download, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useLanguage } from "@/hooks/use-language";
import { fmt } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { todayLocalDate } from "@/lib/student-start-date";
import { PROGRESS_CRITERIA, type ProgressRecord } from "@/lib/progress-records";
import {
  REPORT_BODY_MAX,
  REPORT_TITLE_MAX,
  buildReportDraft,
  canSaveReport,
  consolidateProgress,
  consolidationFromReport,
  createProgressReport,
  defaultReportPeriod,
  defaultReportTitle,
  isValidPeriod,
  progressReportErrorKind,
  reportFileName,
  updateProgressReport,
  type ProgressReport,
  type ProgressReportCriteria,
  type ReportTextOptions,
} from "@/lib/progress-report";
import { renderProgressReportPdf } from "@/lib/progress-report-pdf";
import { formatLessonDate } from "@/components/bloom/ProgressRecordDialog";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  teacherId: string | undefined;
  studentId: string;
  studentName: string;
  /** Avaliações por aula do aluno (mesma consulta da aba Progresso). */
  records: ProgressRecord[];
  /** Relatório salvo a consultar/revisar; null cria um novo. */
  report: ProgressReport | null;
  onSaved: (report: ProgressReport, created: boolean) => void;
}

/**
 * Gerador do relatório de progresso: o mesmo componente no perfil do aluno e em Recursos e Modelos.
 * Novo relatório: escolhe o período, consolida as avaliações por aula e o professor revisa o texto.
 * Relatório salvo: período e resumo vêm do banco (imutáveis); só título e texto são editáveis.
 */
export function ProgressReportGenerator({
  open,
  onOpenChange,
  teacherId,
  studentId,
  studentName,
  records,
  report,
  onSaved,
}: Props) {
  const { t, lang } = useLanguage();
  const today = todayLocalDate();
  const initialPeriod = useMemo(() => defaultReportPeriod(records, today), [records, today]);
  const [periodStart, setPeriodStart] = useState(report?.period_start ?? initialPeriod.start);
  const [periodEnd, setPeriodEnd] = useState(report?.period_end ?? initialPeriod.end);
  const [title, setTitle] = useState(report?.title ?? "");
  const [body, setBody] = useState(report?.body ?? "");
  const [bodyTouched, setBodyTouched] = useState(Boolean(report));
  const [titleTouched, setTitleTouched] = useState(Boolean(report));
  const [saving, setSaving] = useState(false);
  const [pdfWorking, setPdfWorking] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [savedReport, setSavedReport] = useState<ProgressReport | null>(report);

  const formatDate = (iso: string) => formatLessonDate(iso, lang);
  const formatAverage = (n: number) =>
    n.toLocaleString(lang === "pt" ? "pt-BR" : "en-US", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
  const textOptions: ReportTextOptions = { t, fmt, formatDate, formatAverage, studentName };

  const isSaved = Boolean(savedReport);
  const periodValid = isValidPeriod(periodStart, periodEnd);
  const live = useMemo(
    () => consolidateProgress(records, periodStart, periodEnd),
    [records, periodStart, periodEnd],
  );
  const view = savedReport ? consolidationFromReport(savedReport) : live;
  const criteria: ProgressReportCriteria = view.criteria;

  // Texto e título iniciais acompanham o período enquanto o professor não os editou.
  useEffect(() => {
    if (isSaved || !live.ready) return;
    if (!bodyTouched) setBody(buildReportDraft(live, textOptions));
    if (!titleTouched) setTitle(defaultReportTitle(live, textOptions));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- recalcula só quando a consolidação muda
  }, [live, isSaved, bodyTouched, titleTouched, lang, studentName]);

  const regenerate = () => {
    if (
      bodyTouched &&
      body.trim() &&
      typeof window !== "undefined" &&
      !window.confirm(t("progressReport.regenerateConfirm"))
    )
      return;
    setBody(buildReportDraft(live, textOptions));
    setBodyTouched(false);
  };

  const ready = isSaved || live.ready;
  const canSave =
    !saving &&
    (isSaved
      ? title.trim().length >= 1 &&
        title.trim().length <= REPORT_TITLE_MAX &&
        body.trim().length >= 1 &&
        body.length <= REPORT_BODY_MAX
      : canSaveReport(live, title, body));

  const save = async () => {
    if (!teacherId || !canSave) return;
    setSaving(true);
    setErrorText(null);
    try {
      const result = savedReport
        ? await updateProgressReport(teacherId, savedReport.id, { title, body })
        : await createProgressReport(teacherId, { studentId, periodStart, periodEnd, title, body });
      setSavedReport(result);
      setTitle(result.title);
      setBody(result.body);
      onSaved(result, !savedReport);
      toast.success(t(savedReport ? "progressReport.updated" : "progressReport.saved"));
    } catch (error) {
      setErrorText(t(`progressReport.errors.${progressReportErrorKind(error)}`));
    } finally {
      setSaving(false);
    }
  };

  const downloadPdf = async () => {
    if (!ready || !body.trim()) return;
    setPdfWorking(true);
    try {
      const doc = await renderProgressReportPdf({
        brand: "Bloom",
        heading: t("progressReport.pdfHeading"),
        title: title.trim() || defaultReportTitle(view, textOptions),
        studentLabel: t("progressReport.pdfStudent"),
        studentName,
        periodLabel: t("progressReport.pdfPeriod"),
        periodText: fmt(
          t("progressReport.periodRange"),
          formatDate(view.periodStart),
          formatDate(view.periodEnd),
        ),
        lessonsLabel: t("progressReport.pdfLessons"),
        lessonsText: String(view.evaluatedLessons),
        criteriaTitle: t("progressReport.criteriaTitle"),
        criteriaHeaders: {
          criterion: t("progressReport.colCriterion"),
          average: t("progressReport.colAverage"),
          lessons: t("progressReport.colLessons"),
        },
        criteria: PROGRESS_CRITERIA.map((key) => ({
          label: t(`progress.criteria.${key}`),
          value: criteria[key].average,
          average:
            criteria[key].average === null
              ? t("progressReport.notEvaluated")
              : fmt(t("progressReport.averageOf"), formatAverage(criteria[key].average!)),
          lessons: String(criteria[key].count),
        })),
        bodyTitle: t("progressReport.pdfBody"),
        body,
        footer: fmt(t("progressReport.pdfFooter"), formatDate(today)),
      });
      doc.save(reportFileName(studentName, view.periodEnd));
    } catch {
      toast.error(t("progressReport.pdfError"));
    } finally {
      setPdfWorking(false);
    }
  };

  const lessonsLabel = (n: number) =>
    n === 1 ? t("progressReport.lessonsCountOne") : fmt(t("progressReport.lessonsCount"), n);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[92vh] overflow-y-auto sm:max-w-3xl"
        data-testid="progress-report-generator"
      >
        <DialogHeader>
          <DialogTitle>
            {t(isSaved ? "progressReport.savedTitle" : "progressReport.dialogTitle")}
          </DialogTitle>
          <DialogDescription>
            {fmt(t("progressReport.dialogSubtitle"), studentName)}
          </DialogDescription>
        </DialogHeader>

        {/* Período */}
        <section className="space-y-2 rounded-2xl border border-border bg-card p-4">
          <h3 className="text-sm font-semibold text-foreground">
            {t("progressReport.periodTitle")}
          </h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="progress-report-start">{t("progressReport.periodStart")}</Label>
              <Input
                id="progress-report-start"
                type="date"
                value={periodStart}
                max={periodEnd || undefined}
                disabled={isSaved}
                data-testid="progress-report-start"
                onChange={(e) => setPeriodStart(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="progress-report-end">{t("progressReport.periodEnd")}</Label>
              <Input
                id="progress-report-end"
                type="date"
                value={periodEnd}
                min={periodStart || undefined}
                disabled={isSaved}
                data-testid="progress-report-end"
                onChange={(e) => setPeriodEnd(e.target.value)}
              />
            </div>
          </div>
          {isSaved ? (
            <p className="text-xs text-muted-foreground">{t("progressReport.periodLocked")}</p>
          ) : (
            !periodValid && (
              <p className="text-xs text-destructive" role="alert">
                {t("progressReport.periodInvalid")}
              </p>
            )
          )}
          <p className="text-sm font-medium text-foreground" data-testid="progress-report-count">
            {view.evaluatedLessons === 1
              ? t("progressReport.evaluatedCountOne")
              : fmt(t("progressReport.evaluatedCount"), view.evaluatedLessons)}
          </p>
        </section>

        {!ready && periodValid && (
          <div
            role="alert"
            data-testid="progress-report-threshold"
            className="flex gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100"
          >
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold">{t("progressReport.thresholdTitle")}</p>
              <p className="text-sm">
                {fmt(
                  t(
                    live.remaining === 1
                      ? "progressReport.thresholdBodyOne"
                      : "progressReport.thresholdBody",
                  ),
                  live.evaluatedLessons,
                  live.required,
                  live.remaining,
                )}
              </p>
            </div>
          </div>
        )}

        {/* Consolidação */}
        <section className="space-y-3">
          <h3 className="text-sm font-bold uppercase text-foreground">
            {t("progressReport.criteriaTitle")}
          </h3>
          <div className="overflow-hidden rounded-2xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-secondary/30 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">
                    {t("progressReport.colCriterion")}
                  </th>
                  <th className="px-3 py-2 text-left font-semibold">
                    {t("progressReport.colAverage")}
                  </th>
                  <th className="px-3 py-2 text-right font-semibold">
                    {t("progressReport.colLessons")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {PROGRESS_CRITERIA.map((key) => {
                  const s = criteria[key];
                  return (
                    <tr
                      key={key}
                      className="border-t border-border"
                      data-testid={`progress-report-criterion-${key}`}
                    >
                      <td className="px-3 py-2 text-foreground">{t(`progress.criteria.${key}`)}</td>
                      <td
                        className={
                          s.average === null
                            ? "px-3 py-2 text-muted-foreground"
                            : "px-3 py-2 font-semibold text-foreground"
                        }
                      >
                        {s.average === null
                          ? t("progressReport.notEvaluated")
                          : fmt(t("progressReport.averageOf"), formatAverage(s.average))}
                      </td>
                      <td className="px-3 py-2 text-right text-muted-foreground">
                        {lessonsLabel(s.count)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!isSaved && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border border-border p-3">
                <p className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
                  {t("progressReport.contentsTitle")}
                </p>
                {live.contents.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("progressReport.noContents")}</p>
                ) : (
                  <ul className="space-y-1 text-sm">
                    {live.contents.map((c, i) => (
                      <li key={`${c.date}-${i}`} className="break-words">
                        <span className="font-medium">{formatDate(c.date)}:</span> {c.text}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="rounded-2xl border border-border p-3">
                <p className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
                  {t("progressReport.notesTitle")}
                </p>
                {live.notes.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("progressReport.noNotes")}</p>
                ) : (
                  <ul className="space-y-1 text-sm">
                    {live.notes.map((c, i) => (
                      <li key={`${c.date}-${i}`} className="break-words">
                        <span className="font-medium">{formatDate(c.date)}:</span> {c.text}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Texto final revisável */}
        {ready && (
          <section className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="progress-report-title">{t("progressReport.title")}</Label>
              <Input
                id="progress-report-title"
                value={title}
                maxLength={REPORT_TITLE_MAX}
                data-testid="progress-report-title"
                onChange={(e) => {
                  setTitle(e.target.value);
                  setTitleTouched(true);
                }}
              />
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="progress-report-body">{t("progressReport.body")}</Label>
                {!isSaved && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={regenerate}
                    data-testid="progress-report-regenerate"
                  >
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    {t("progressReport.regenerate")}
                  </Button>
                )}
              </div>
              <Textarea
                id="progress-report-body"
                value={body}
                rows={14}
                maxLength={REPORT_BODY_MAX}
                data-testid="progress-report-body"
                onChange={(e) => {
                  setBody(e.target.value);
                  setBodyTouched(true);
                }}
              />
              <p className="text-xs text-muted-foreground">{t("progressReport.bodyHint")}</p>
            </div>
          </section>
        )}

        {errorText && (
          <p role="alert" className="text-sm text-destructive" data-testid="progress-report-error">
            {errorText}
          </p>
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t("progressReport.close")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!ready || !body.trim() || pdfWorking}
            onClick={() => void downloadPdf()}
            data-testid="progress-report-pdf"
          >
            <Download className="mr-1.5 h-4 w-4" aria-hidden="true" />
            {t(pdfWorking ? "progressReport.pdfWorking" : "progressReport.pdf")}
          </Button>
          <Button
            type="button"
            disabled={!canSave}
            onClick={() => void save()}
            data-testid="progress-report-save"
          >
            {t(
              saving
                ? "progressReport.saving"
                : isSaved
                  ? "progressReport.saveChanges"
                  : "progressReport.save",
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
