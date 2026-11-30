import { useMemo, useState } from "react";
import { CheckCircle2, LineChart, Pencil, Star } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { fmt } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { todayLocalDate } from "@/lib/student-start-date";
import {
  countEvaluatedLessons, fetchProgressForStudent, fetchStudentEvaluableLessons, firstReportProgress,
  progressErrorKind, progressQueryKey, ratedCriteria, type ProgressRecord,
} from "@/lib/progress-records";
import { ProgressRecordDialog, formatLessonDate } from "@/components/bloom/ProgressRecordDialog";

/** Área "Progresso" do perfil do aluno: contador do primeiro relatório, registros e edição. */
export function StudentProgressSection({ studentId, studentName }: { studentId: string; studentName: string }) {
  const { t, lang } = useLanguage();
  const { user } = useAuth();
  const teacherId = user?.id;
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<{ eventId: string; lessonDate: string } | null>(null);

  const recordsQuery = useQuery({
    queryKey: progressQueryKey(teacherId, studentId),
    queryFn: () => fetchProgressForStudent(teacherId!, studentId),
    enabled: Boolean(teacherId && studentId),
    refetchOnMount: "always",
    retry: false,
  });
  const lessonsQuery = useQuery({
    queryKey: [...progressQueryKey(teacherId, studentId), "lessons"],
    queryFn: () => fetchStudentEvaluableLessons(teacherId!, studentId, todayLocalDate()),
    enabled: Boolean(teacherId && studentId),
    refetchOnMount: "always",
    retry: false,
  });

  const records = recordsQuery.data ?? [];
  const byEvent = useMemo(() => new Map(records.map((r) => [r.event_id, r])), [records]);
  const progress = firstReportProgress(countEvaluatedLessons(records));
  const lessons = lessonsQuery.data ?? [];

  const onSaved = (record: ProgressRecord, created: boolean) => {
    queryClient.setQueryData<ProgressRecord[]>(progressQueryKey(teacherId, studentId), (rows = []) =>
      [record, ...rows.filter((r) => r.id !== record.id && r.event_id !== record.event_id)]
        .sort((a, b) => b.lesson_date.localeCompare(a.lesson_date)));
    toast.success(t(created ? "progress.saved" : "progress.updated"));
  };

  const loadError = recordsQuery.error;

  return <div className="space-y-5" data-testid="student-progress">
    {/* Contador do primeiro relatório */}
    <div className="rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-5">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><LineChart className="h-5 w-5" aria-hidden="true" /></span>
        <div className="min-w-0 flex-1 space-y-2">
          {progress.available
            ? <p className="flex items-center gap-1.5 font-bold text-foreground" data-testid="progress-counter"><CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />{t("progress.firstReportAvailable")}</p>
            : <p className="font-bold text-foreground" data-testid="progress-counter">{fmt(t("progress.counter"), progress.done, progress.total)}</p>}
          <Progress value={(progress.done / progress.total) * 100} className="h-2" aria-label={fmt(t("progress.counter"), progress.done, progress.total)} />
          <p className="text-xs text-muted-foreground">{progress.available ? t("progress.reportSoon") : t("progress.counterHint")}</p>
        </div>
      </div>
    </div>

    {/* Registrar a partir de uma aula realizada */}
    <div className="rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-5">
      <label htmlFor="progress-lesson-picker" className="mb-2 block text-sm font-semibold text-foreground">{t("progress.chooseLesson")}</label>
      {lessonsQuery.isLoading
        ? <p className="text-xs text-muted-foreground" role="status">{t("progress.sectionLoading")}</p>
        : lessonsQuery.error
          ? <p className="text-xs text-destructive" role="alert">{t("progress.errors.load")}</p>
          : lessons.length === 0
            ? <p className="text-xs text-muted-foreground">{t("progress.noLessons")}</p>
            : <Select value="" onValueChange={(eventId) => {
                const lesson = lessons.find((l) => l.event_id === eventId);
                if (lesson) setEditing({ eventId: lesson.event_id, lessonDate: lesson.date });
              }}>
                <SelectTrigger id="progress-lesson-picker" className="w-full sm:w-96" data-testid="progress-lesson-picker"><SelectValue placeholder={t("progress.chooseLessonPlaceholder")} /></SelectTrigger>
                <SelectContent>
                  {lessons.map((lesson) => {
                    const label = fmt(t(lesson.class_id ? "progress.lessonOptionClass" : "progress.lessonOption"), formatLessonDate(lesson.date, lang));
                    return <SelectItem key={lesson.event_id} value={lesson.event_id}>
                      {byEvent.has(lesson.event_id) ? `${label} · ${t("progress.alreadyRecorded")}` : label}
                    </SelectItem>;
                  })}
                </SelectContent>
              </Select>}
    </div>

    {/* Registros */}
    <div className="space-y-3">
      <h3 className="text-sm font-bold uppercase text-foreground">{t("progress.historyTitle")}</h3>
      {recordsQuery.isLoading && <p className="text-xs text-muted-foreground" role="status">{t("progress.sectionLoading")}</p>}
      {loadError && <div className="space-y-2">
        <p role="alert" className="text-sm text-destructive">{t(progressErrorKind(loadError) === "not_deployed" ? "progress.errors.not_deployed" : "progress.errors.load")}</p>
        <Button type="button" variant="outline" size="sm" onClick={() => void recordsQuery.refetch()}>{t("progress.errors.retry")}</Button>
      </div>}
      {!recordsQuery.isLoading && !loadError && records.length === 0 && <div className="rounded-2xl border border-dashed border-border p-6 text-center">
        <p className="font-semibold text-foreground">{t("progress.emptyTitle")}</p>
        <p className="mt-1 text-sm text-muted-foreground">{t("progress.emptyBody")}</p>
      </div>}
      {records.map((record) => <article key={record.id} className="rounded-2xl border border-border bg-card p-4 shadow-sm" data-testid="progress-record">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-bold text-foreground">{formatLessonDate(record.lesson_date, lang)}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing({ eventId: record.event_id, lessonDate: record.lesson_date })}>
            <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />{t("progress.edit")}
          </Button>
        </div>
        <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
          {ratedCriteria(record).map((criterion) => <li key={criterion} className="flex items-center justify-between gap-2 rounded-lg bg-secondary/20 px-3 py-1.5 text-sm">
            <span className="min-w-0 text-foreground">{t(`progress.criteria.${criterion}`)}</span>
            <span className="flex shrink-0 items-center gap-0.5" aria-label={`${record[criterion]}/5 · ${t(`progress.scale.${record[criterion]}`)}`}>
              {[1, 2, 3, 4, 5].map((n) => <Star key={n} aria-hidden="true" className={n <= (record[criterion] ?? 0) ? "h-3.5 w-3.5 fill-amber-400 text-amber-400" : "h-3.5 w-3.5 text-muted-foreground/30"} />)}
            </span>
          </li>)}
        </ul>
        {(record.content_covered || record.notes) && <dl className="mt-3 space-y-2 text-sm">
          {record.content_covered && <div><dt className="text-xs font-semibold uppercase text-muted-foreground">{t("progress.contentCovered")}</dt><dd className="whitespace-pre-wrap break-words text-foreground">{record.content_covered}</dd></div>}
          {record.notes && <div><dt className="text-xs font-semibold uppercase text-muted-foreground">{t("progress.notes")}</dt><dd className="whitespace-pre-wrap break-words text-foreground">{record.notes}</dd></div>}
        </dl>}
      </article>)}
    </div>

    {editing && <ProgressRecordDialog
      open
      onOpenChange={(open) => { if (!open) setEditing(null); }}
      teacherId={teacherId}
      eventId={editing.eventId}
      studentId={studentId}
      studentName={studentName}
      lessonDate={editing.lessonDate}
      existing={byEvent.get(editing.eventId) ?? null}
      onSaved={onSaved}
    />}
  </div>;
}
