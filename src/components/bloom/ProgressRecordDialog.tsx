import { useEffect, useState } from "react";
import { Star, X } from "lucide-react";
import { useLanguage } from "@/hooks/use-language";
import { fmt } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  PROGRESS_CRITERIA, PROGRESS_SCALE, PROGRESS_TEXT_MAX, canSaveDraft, draftFromRecord, progressErrorKind, ratedCriteria,
  saveProgressRecord, type ProgressCriterion, type ProgressDraft, type ProgressRating, type ProgressRecord,
} from "@/lib/progress-records";

export function formatLessonDate(date: string, lang: string) {
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return date;
  return new Date(y, m - 1, d).toLocaleDateString(lang === "pt" ? "pt-BR" : "en-US", { day: "2-digit", month: "short", year: "numeric" });
}

export function StarRatingRow({ criterion, value, onChange, disabled }: {
  criterion: ProgressCriterion; value: ProgressRating | null; onChange: (value: ProgressRating | null) => void; disabled?: boolean;
}) {
  const { t } = useLanguage();
  const label = t(`progress.criteria.${criterion}`);
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover ?? value ?? 0;
  return <div className="flex flex-col gap-1.5 border-b border-border/50 py-2.5 last:border-0 sm:flex-row sm:items-center sm:justify-between" data-testid={`progress-row-${criterion}`}>
    <div className="min-w-0">
      <p id={`progress-label-${criterion}`} className="text-sm font-semibold text-foreground">{label}</p>
      <p className="text-xs text-muted-foreground" aria-live="polite">{value ? `${value}/5 · ${t(`progress.scale.${value}`)}` : t("progress.notRated")}</p>
    </div>
    <div className="flex items-center gap-1" role="group" aria-labelledby={`progress-label-${criterion}`} onMouseLeave={() => setHover(null)}>
      {PROGRESS_SCALE.map((n) => <button
        key={n}
        type="button"
        disabled={disabled}
        aria-pressed={value === n}
        aria-label={fmt(t("progress.starLabel"), label, n, t(`progress.scale.${n}`))}
        title={t(`progress.scale.${n}`)}
        onMouseEnter={() => setHover(n)}
        onFocus={() => setHover(n)}
        onBlur={() => setHover(null)}
        onClick={() => onChange(value === n ? null : n)}
        className="flex h-10 w-10 items-center justify-center rounded-lg transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 sm:h-9 sm:w-9"
      >
        <Star className={cn("h-6 w-6 sm:h-5 sm:w-5", n <= shown ? "fill-amber-400 text-amber-400" : "text-muted-foreground/40")} aria-hidden="true" />
      </button>)}
      <button
        type="button"
        disabled={disabled || value === null}
        aria-label={fmt(t("progress.clearLabel"), label)}
        title={t("progress.clear")}
        onClick={() => onChange(null)}
        className={cn("ml-1 flex h-10 w-10 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9 sm:w-9", value === null && "invisible")}
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  </div>;
}

export function ProgressLegend() {
  const { t } = useLanguage();
  return <div className="rounded-xl bg-secondary/30 p-3 text-xs" data-testid="progress-legend">
    <p className="mb-1.5 font-bold uppercase text-foreground">{t("progress.legendTitle")}</p>
    <ul className="grid grid-cols-1 gap-1 sm:grid-cols-5 sm:gap-2">
      {PROGRESS_SCALE.map((n) => <li key={n} className="flex items-center gap-1.5 text-muted-foreground">
        <span className="inline-flex items-center gap-0.5 font-semibold text-foreground">{n}<Star className="h-3 w-3 fill-amber-400 text-amber-400" aria-hidden="true" /></span>
        <span>{t(`progress.scale.${n}`)}</span>
      </li>)}
    </ul>
    <p className="mt-2 text-muted-foreground">{t("progress.legendHint")}</p>
  </div>;
}

/**
 * Cria ou edita a avaliação de UM aluno em UMA aula. Nada vem pré-preenchido numa avaliação nova;
 * ao editar, mostra exatamente o que foi salvo. Salvar exige pelo menos um critério.
 */
export function ProgressRecordDialog({ open, onOpenChange, teacherId, eventId, studentId, studentName, lessonDate, existing, onSaved }: {
  open: boolean; onOpenChange: (open: boolean) => void; teacherId: string | undefined; eventId: string; studentId: string;
  studentName: string; lessonDate: string; existing: ProgressRecord | null | undefined; onSaved: (record: ProgressRecord, created: boolean) => void;
}) {
  const { t, lang } = useLanguage();
  const [draft, setDraft] = useState<ProgressDraft>(() => draftFromRecord(existing));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) { setDraft(draftFromRecord(existing)); setError(""); }
    // Recomeça só ao abrir ou trocar de aula/aluno, nunca no meio da edição.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, eventId, studentId, existing?.id]);

  const ratedCount = ratedCriteria(draft.ratings).length;
  const valid = canSaveDraft(draft);

  const submit = async () => {
    if (!teacherId || !valid || saving) return;
    setSaving(true);
    setError("");
    try {
      const record = await saveProgressRecord(teacherId, eventId, studentId, draft);
      onSaved(record, !existing);
      onOpenChange(false);
    } catch (e) {
      setError(t(`progress.errors.${progressErrorKind(e)}`));
    } finally {
      setSaving(false);
    }
  };

  return <Dialog open={open} onOpenChange={(next) => { if (!saving) onOpenChange(next); }}>
    <DialogContent className="max-h-[92dvh] w-[calc(100vw-1.5rem)] max-w-2xl overflow-y-auto rounded-2xl p-4 sm:p-6" data-testid="progress-dialog">
      <DialogHeader>
        <DialogTitle>{existing ? t("progress.edit") : t("progress.dialogTitle")}</DialogTitle>
        <DialogDescription>{fmt(t("progress.dialogSubtitle"), studentName, formatLessonDate(lessonDate, lang))}</DialogDescription>
      </DialogHeader>

      <ProgressLegend />

      <div>
        {PROGRESS_CRITERIA.map((criterion) => <StarRatingRow
          key={criterion}
          criterion={criterion}
          value={draft.ratings[criterion]}
          disabled={saving}
          onChange={(value) => setDraft((d) => ({ ...d, ratings: { ...d.ratings, [criterion]: value } }))}
        />)}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="progress-content">{t("progress.contentCovered")} <span className="font-normal text-muted-foreground">({t("progress.optional")})</span></Label>
          <Textarea id="progress-content" rows={3} maxLength={PROGRESS_TEXT_MAX} disabled={saving} placeholder={t("progress.contentPlaceholder")}
            value={draft.contentCovered} onChange={(e) => setDraft((d) => ({ ...d, contentCovered: e.target.value }))} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="progress-notes">{t("progress.notes")} <span className="font-normal text-muted-foreground">({t("progress.optional")})</span></Label>
          <Textarea id="progress-notes" rows={3} maxLength={PROGRESS_TEXT_MAX} disabled={saving} placeholder={t("progress.notesPlaceholder")}
            value={draft.notes} onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))} />
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between sm:space-x-0">
        <p className={cn("text-xs", valid ? "text-muted-foreground" : "text-amber-700 dark:text-amber-400")} data-testid="progress-rated-count">
          {valid ? fmt(t("progress.ratedCount"), ratedCount) : t("progress.needOne")}
        </p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button type="button" variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>{t("progress.cancel")}</Button>
          <Button type="button" disabled={!valid || saving || !teacherId} onClick={() => void submit()}>{saving ? t("progress.saving") : t("progress.save")}</Button>
        </div>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
