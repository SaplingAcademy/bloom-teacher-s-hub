import { currentLanguage, reportUserError, toUserMessage } from "@/lib/user-error";
import { t as i18nT } from "@/lib/i18n";
import React, { useEffect, useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Plus, Trash2, AlertCircle, CheckCircle2, Info, BookOpen } from "lucide-react";
import { toast } from "sonner";
import { ClassWithDetails } from "@/lib/class-sync";
import {
  LessonPlan,
  OccurrenceSlot,
  generateOccurrences,
  generateClassLessonPlan,
  getScheduleAdvisoryWarnings,
} from "@/lib/lesson-plans";
import {
  TeacherAvailabilitySnapshot,
  getTeacherAvailability,
  findRecurringConflicts,
} from "@/lib/teacher-availability";
import { LessonCountPresetPicker, type LessonCountSelection } from "@/components/bloom/LessonCountPresetPicker";
import { calculateEndTime } from "@/lib/calendar-sync";

import { useLanguage } from "@/hooks/use-language";
import { InsufficientLessonPeriodError, validateLessonPeriod, type LessonPlanQuantity } from "@/lib/lesson-plan-quantity";
import { LessonPlanQuantityDialog } from "./LessonPlanQuantityDialog";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  cls: ClassWithDetails;
  teacherId: string;
  isPt: boolean;
  packageLessonCount?: number;
  onSuccess: (plans: LessonPlan[]) => void;
}

interface ScheduleRow {
  id?: string;
  weekday: string;
  startTime: string;
  endTime: string;
  duration: number;
}

const WEEKDAYS = [
  { value: "Monday", pt: "Segunda-feira", en: "Monday" },
  { value: "Tuesday", pt: "Terça-feira", en: "Tuesday" },
  { value: "Wednesday", pt: "Quarta-feira", en: "Wednesday" },
  { value: "Thursday", pt: "Quinta-feira", en: "Thursday" },
  { value: "Friday", pt: "Sexta-feira", en: "Friday" },
  { value: "Saturday", pt: "Sábado", en: "Saturday" },
  { value: "Sunday", pt: "Domingo", en: "Sunday" },
];

function minutesBetween(start: string, end: string): number {
  const [sh, sm] = (start || "00:00").split(":").map(Number);
  const [eh, em] = (end || "00:00").split(":").map(Number);
  const diff = eh * 60 + em - (sh * 60 + sm);
  return diff > 0 ? diff : 60;
}

export function GenerateClassLessonPlanModal({
  isOpen,
  onClose,
  cls,
  teacherId,
  isPt,
  packageLessonCount,
  onSuccess,
}: Props) {
  const { t } = useLanguage();
  const [endDate, setEndDate] = useState("");
  const [shortage, setShortage] = useState<LessonPlanQuantity | null>(null);
  const [resetVersion, setResetVersion] = useState(0);
  const periodRef = React.useRef<HTMLInputElement>(null);
  const countRef = React.useRef<HTMLDivElement>(null);
  const submitting = React.useRef(false);
  const focusPeriod = () => requestAnimationFrame(() => periodRef.current?.focus());
  const edit = () => { setShortage(null); focusPeriod(); };
  const restart = () => {
    setResetVersion((version) => version + 1);
    setShortage(null); setQuantityType("custom"); setCustomQuantity(0); setCustomCountInvalid(true);
    setStartDate(""); setEndDate(""); setRows([]); setErrorMessage(null);
    requestAnimationFrame(() => { countRef.current?.scrollIntoView({ block: "nearest" }); countRef.current?.querySelector<HTMLInputElement>("input")?.focus(); });
  };
  const [quantityType, setQuantityType] = useState<LessonCountSelection>(20);
  const [customQuantity, setCustomQuantity] = useState<number>(packageLessonCount || 20);
  const [customCountInvalid, setCustomCountInvalid] = useState(false);
  const [startDate, setStartDate] = useState<string>(
    cls.start_date || new Date().toISOString().split("T")[0]
  );
  const [rows, setRows] = useState<ScheduleRow[]>([]);
  const [availability, setAvailability] = useState<TeacherAvailabilitySnapshot | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [conflictWarnings, setConflictWarnings] = useState<string[]>([]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setErrorMessage(null);
    setEndDate("");
    setStartDate(cls.start_date || new Date().toISOString().split("T")[0]);

    // class_schedules is canonical: start_time + duration, end derived.
    const existing = (cls.schedules || []).map((s) => {
      const startTime = (s.start_time || "19:00").slice(0, 5);
      const duration = s.duration && s.duration > 0 ? s.duration : minutesBetween(startTime, (s.end_time || "").slice(0, 5));
      return { id: s.id, weekday: s.weekday || "Monday", startTime, duration, endTime: calculateEndTime(startTime, duration) };
    });

    setRows(
      existing.length > 0
        ? existing
        : [{ weekday: "Monday", startTime: "19:00", endTime: "20:00", duration: 60 }]
    );

    setAvailability(null);
    if (teacherId) getTeacherAvailability(teacherId, { force: true }).then((value) => { if (!cancelled) setAvailability(value); })
      .catch(() => { if (!cancelled) setErrorMessage(t("lessonPlanGeneration.loadError")); });
    return () => { cancelled = true; };
  }, [isOpen, cls.id, cls.schedules, cls.start_date, teacherId]);

  const targetCount = useMemo(() => {
    return quantityType === "custom" ? Number(customQuantity) : quantityType;
  }, [quantityType, customQuantity, packageLessonCount]);

  const slots: OccurrenceSlot[] = useMemo(
    () =>
      rows.map((r) => ({
        weekday: r.weekday,
        startTime: r.startTime,
        duration: r.duration,
        scheduleId: r.id || null,
        deliveryMode: "Online" as const,
      })),
    [rows]
  );

  const expectedEndDate = useMemo(() => {
    if (!startDate || slots.length === 0 || targetCount <= 0) return "";
    try {
      return generateOccurrences(startDate, slots, targetCount, availability?.timeOff || [], availability, endDate)
        .slice(0, targetCount).at(-1)?.date || "";
    } catch { return ""; }
  }, [startDate, endDate, slots, targetCount, availability]);

  const advisoryWarnings = useMemo(
    () => getScheduleAdvisoryWarnings(startDate, slots, availability),
    [startDate, slots, availability]
  );

  useEffect(() => {
    if (!isOpen || !teacherId || slots.length === 0) {
      setConflictWarnings([]);
      return;
    }
    let cancelled = false;
    const run = async () => {
      const found: string[] = [];
      for (const slot of slots) {
        const end = calculateEndTime(slot.startTime, slot.duration || 60);
        const list = await findRecurringConflicts(teacherId, slot.weekday, slot.startTime, end);
        for (const c of list) {
          if (c.name.includes(cls.name)) continue;
          found.push(`${slot.weekday} ${slot.startTime}–${end}: ${c.name} (${c.timeRange})`);
        }
      }
      if (!cancelled) setConflictWarnings(found);
    };
    const timer = setTimeout(run, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, teacherId, slots, cls.name]);

  const addRow = () =>
    setRows((prev) => [...prev, { weekday: "Friday", startTime: "19:00", endTime: "20:00", duration: 60 }]);

  const removeRow = (index: number) => {
    if (rows.length <= 1) {
      toast.error(t("lessonPlanGeneration.emptySchedule"));
      return;
    }
    setRows((prev) => prev.filter((_, i) => i !== index));
  };

  // Start keeps the duration (end follows); editing end updates the duration.
  const updateRow = (index: number, field: "weekday" | "startTime" | "endTime", value: string) =>
    setRows((prev) =>
      prev.map((r, i) => {
        if (i !== index) return r;
        if (field === "startTime") return { ...r, startTime: value, endTime: calculateEndTime(value, r.duration) };
        if (field === "endTime") return { ...r, endTime: value, duration: minutesBetween(r.startTime, value) };
        return { ...r, weekday: value };
      })
    );

  const handleGenerate = async () => {
    if (submitting.current) return;
    setErrorMessage(null);
    try { validateLessonPeriod(startDate, endDate); }
    catch { setErrorMessage(t("lessonPlanGeneration.invalidPeriod")); focusPeriod(); return; }
    if (!slots.length) { setErrorMessage(t("lessonPlanGeneration.emptySchedule")); return; }
    if ((quantityType === "custom" && customCountInvalid) || !Number.isSafeInteger(targetCount) || targetCount <= 0) {
      setErrorMessage(t("lessonPlanGeneration.quantityRequired")); return;
    }
    submitting.current = true; setIsGenerating(true);
    try {
      const plans = await generateClassLessonPlan(teacherId, { id: cls.id, name: cls.name, level: cls.level },
        { startDate, endDate, slots, totalOccurrences: targetCount, availability });
      toast.success(t("lessonPlanGeneration.success").replace("{count}", String(targetCount)).replace("{name}", cls.name));
      onSuccess(plans); onClose();
    } catch (error) {
      if (error instanceof InsufficientLessonPeriodError) setShortage(error.quantity);
      else { setErrorMessage(t("lessonPlanGeneration.saveError")); toast.error(t("lessonPlanGeneration.saveError")); }
    } finally { submitting.current = false; setIsGenerating(false); }
  };

  const lessonsLabel = (n: number | string) => t("students.lessonsCountPlural").replace("{count}", String(n));

  return (
    <>
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open && !submitting.current && !shortage) onClose(); }}>
      <DialogContent closeLabel={t("common.close")} onInteractOutside={(e) => { if (isGenerating || shortage) e.preventDefault(); }} onEscapeKeyDown={(e) => { if (isGenerating || shortage) e.preventDefault(); }} className="w-[calc(100%-1rem)] max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl p-6 bg-card border-border shadow-lg">
        <DialogHeader className="space-y-2 pb-3 border-b border-border/60">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-primary/10 text-primary">
              <BookOpen className="w-5 h-5" />
            </div>
            <div>
              <DialogTitle className="text-lg font-bold text-foreground">
                {t("lessonPlanGeneration.classTitle")}
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                {t("lessonPlanGeneration.classSubtitle").replace("{name}", cls.name)}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {errorMessage && (
          <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-destructive text-xs flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">{t("students.generationErrorTitle")}</p>
              <p>{errorMessage}</p>
            </div>
          </div>
        )}

        <fieldset disabled={isGenerating} className="space-y-6 py-2 min-w-0">
          {/* STEP 1 — NUMBER OF LESSONS */}
          <div ref={countRef} className="space-y-3">
            <Label className="text-xs font-semibold text-foreground flex items-center justify-between">
              <span>{t("students.modalStepLessons")}</span>
              <span className="text-muted-foreground font-normal">{lessonsLabel(targetCount)}</span>
            </Label>

            <LessonCountPresetPicker
              key={resetVersion}
              selected={quantityType}
              onSelect={setQuantityType}
              customQuantity={customQuantity}
              onCustomQuantityChange={setCustomQuantity}
              onCustomValidityChange={setCustomCountInvalid}
              inputId="class-custom-qty"
              customLabel={t("students.modalEnterCustomQty")}
            />
          </div>

          {/* STEP 2 — START DATE */}
          <div className="space-y-2">
            <Label htmlFor="class-start-date" className="text-xs font-semibold text-foreground flex items-center justify-between">
              <span>{t("students.modalStepStartDate")}</span>
              <span className="text-muted-foreground font-normal text-[0.6875rem]">
                {t("students.modalFirstLessonDate")}
              </span>
            </Label>
            <Input
              ref={periodRef}
              id="class-start-date"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="h-10 text-sm font-mono bg-background border-border"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="class-end-date">{t("lessonPlanGeneration.endDate")}</Label>
            <Input id="class-end-date" type="date" value={endDate} min={startDate || undefined} onChange={(e) => setEndDate(e.target.value)} />
          </div>
          {/* STEP 3 — WEEKLY SCHEDULE */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-semibold text-foreground">
                {t("lessonPlanGeneration.classSchedule")}
              </Label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={addRow}
                className="h-7 text-xs text-primary hover:bg-primary/10 gap-1"
              >
                <Plus className="w-3 h-3" />
                {t("students.modalAddScheduleRow")}
              </Button>
            </div>

            <div className="space-y-2 border border-border/80 rounded-xl p-3 bg-muted/20">
              {rows.map((row, idx) => (
                <div
                  key={`class-sched-${idx}`}
                  className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:flex items-center gap-2 bg-card p-2 rounded-lg border border-border/60 shadow-2xs"
                >
                  <Select value={row.weekday} onValueChange={(val) => updateRow(idx, "weekday", val)}>
                    <SelectTrigger className="h-9 text-xs flex-1 col-span-3 min-w-0 bg-background border-border">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {WEEKDAYS.map((d) => (
                        <SelectItem key={d.value} value={d.value}>
                          {t(`weekdays.${d.value}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <div className="w-full sm:w-28 min-w-0">
                    <Input
                      type="time"
                      aria-label={t("lessonPlanGeneration.slotStart").replace("{number}", String(idx + 1))}
                      value={row.startTime}
                      onChange={(e) => updateRow(idx, "startTime", e.target.value)}
                      className="h-9 text-xs font-mono bg-background border-border"
                    />
                  </div>
                  <div className="w-full sm:w-28 min-w-0">
                    <Input
                      type="time"
                      aria-label={t("lessonPlanGeneration.slotEnd").replace("{number}", String(idx + 1))}
                      value={row.endTime}
                      onChange={(e) => updateRow(idx, "endTime", e.target.value)}
                      className="h-9 text-xs font-mono bg-background border-border"
                    />
                  </div>

                  <Button
                    type="button" variant="ghost" size="icon" aria-label={t("students.modalRemoveRow")}
                    onClick={() => removeRow(idx)}
                    className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                    title={t("students.modalRemoveRow")}
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              ))}
            </div>

            <div className="flex items-start gap-2 text-[0.6875rem] text-muted-foreground">
              <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                {t("lessonPlanGeneration.advisory")}
              </span>
            </div>

            {(advisoryWarnings.length > 0 || conflictWarnings.length > 0) && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[0.6875rem] space-y-1.5">
                <div className="flex items-center gap-2 font-semibold text-amber-700 dark:text-amber-400">
                  <AlertCircle className="w-3.5 h-3.5" />
                  <span>{t("lessonPlanGeneration.warnings")}</span>
                </div>
                <ul className="list-disc pl-5 space-y-0.5 text-amber-800/90 dark:text-amber-300/90">
                  {advisoryWarnings.map((w, i) => (
                    <li key={`adv-${i}`}>{w}</li>
                  ))}
                  {conflictWarnings.map((w, i) => (
                    <li key={`conf-${i}`}>
                      {t("lessonPlanGeneration.conflictWith") + " "}
                      {w}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* STEP 4 — REVIEW */}
          <div className="p-4 rounded-xl bg-primary/5 border border-primary/20 space-y-2 text-xs">
            <div className="flex items-center gap-2 font-semibold text-primary">
              <CheckCircle2 className="w-4 h-4" />
              <span>{t("students.modalReviewTitle")}</span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-foreground/90 pt-1">
              <div>
                <span className="text-muted-foreground">{t("lessonPlanGeneration.classLabel")}</span>{" "}
                <span className="font-semibold">{cls.name}</span>
              </div>
              <div>
                <span className="text-muted-foreground">{t("students.modalReviewTotal")}</span>{" "}
                <span className="font-semibold">{lessonsLabel(targetCount)}</span>
              </div>
              <div>
                <span className="text-muted-foreground">{t("students.modalReviewStartDate")}</span>{" "}
                <span className="font-mono font-semibold">{startDate}</span>
              </div>
              <div>
                <span className="text-muted-foreground">{t("students.modalReviewEndDate")}</span>{" "}
                <span className="font-mono font-semibold text-primary">
                  {expectedEndDate || (t("students.modalCalculating"))}
                </span>
              </div>
              <div className="col-span-2">
                <span className="text-muted-foreground">{t("lessonPlanGeneration.timezone")}</span>{" "}
                <span className="font-semibold">{availability?.timezone || "—"}</span>
              </div>
            </div>
          </div>
        </fieldset>

        <DialogFooter className="gap-2 pt-3 border-t border-border/60">
          <Button type="button" variant="outline" onClick={() => { if (!submitting.current && !shortage) onClose(); }} disabled={isGenerating || Boolean(shortage)} className="h-10 text-xs">
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            onClick={handleGenerate}
            disabled={isGenerating}
            className="h-10 text-xs font-semibold gap-2 bg-primary text-primary-foreground hover:bg-primary/90"
          >
            <BookOpen className={`w-4 h-4 ${isGenerating ? "animate-spin" : ""}`} />
            {isGenerating
              ? t("students.modalGenerating")
              : t("students.modalGenerateBtn").replace("{count}", String(targetCount))}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <LessonPlanQuantityDialog quantity={shortage} onEdit={edit} onRestart={restart} />
    </>
  );
}