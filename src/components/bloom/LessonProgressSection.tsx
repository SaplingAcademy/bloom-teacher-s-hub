import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, LineChart } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useLanguage } from "@/hooks/use-language";
import { Button } from "@/components/ui/button";
import { fetchCalendarClassAttendance } from "@/lib/calendar-class-attendance";
import { fetchProgressForEvent, progressErrorKind, progressQueryKey, type ProgressRecord } from "@/lib/progress-records";
import { ProgressRecordDialog } from "@/components/bloom/ProgressRecordDialog";

interface Participant { student_id: string; student_name: string }

/**
 * "Registrar progresso" no painel da aula. Aula individual: um botão para o aluno da aula.
 * Aula em dupla/turma: um botão por membro ativo, cada um com a sua avaliação. Aula cancelada: nada a registrar.
 * Registrar é opcional e não interfere no encerramento da aula.
 */
export function LessonProgressSection({ teacherId, eventId, lessonDate, cancelled, studentId, studentName, classId }: {
  teacherId: string | undefined; eventId: string; lessonDate: string; cancelled: boolean;
  studentId?: string | null; studentName?: string; classId?: string | null;
}) {
  const { t } = useLanguage();
  const queryClient = useQueryClient();
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [records, setRecords] = useState<ProgressRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [editing, setEditing] = useState<Participant | null>(null);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    if (cancelled) { setLoading(false); return; }
    const request = ++requestRef.current;
    setLoading(true);
    setError("");
    try {
      if (!teacherId) throw new Error("Missing teacher");
      const [people, saved] = await Promise.all([
        classId
          ? fetchCalendarClassAttendance(teacherId, classId, eventId).then((r) => r.members)
          : Promise.resolve(studentId ? [{ student_id: studentId, student_name: studentName || "" }] : []),
        fetchProgressForEvent(teacherId, eventId),
      ]);
      if (request !== requestRef.current) return;
      setParticipants(people);
      setRecords(saved);
    } catch (e) {
      if (request !== requestRef.current) return;
      setError(t(progressErrorKind(e) === "not_deployed" ? "progress.errors.not_deployed" : "progress.errors.load"));
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [teacherId, eventId, classId, studentId, studentName, cancelled, t]);

  useEffect(() => { void load(); }, [load, retry]);

  const onSaved = (record: ProgressRecord, created: boolean) => {
    setRecords((rows) => [...rows.filter((r) => r.id !== record.id && r.student_id !== record.student_id), record]);
    void queryClient.invalidateQueries({ queryKey: progressQueryKey(teacherId, record.student_id) });
    toast.success(t(created ? "progress.saved" : "progress.updated"));
  };

  if (!classId && !studentId) return null;
  const editingRecord = editing ? records.find((r) => r.student_id === editing.student_id) ?? null : null;

  return <section className="space-y-2 border-b border-border/60 pb-4" aria-labelledby={`progress-section-${eventId}`} aria-busy={loading} data-testid="lesson-progress-section">
    <h5 id={`progress-section-${eventId}`} className="flex items-center gap-1.5 font-bold text-xs uppercase text-foreground">
      <LineChart className="h-4 w-4 text-primary" aria-hidden="true" />{t("progress.sectionTitle")}
    </h5>
    {cancelled && <p className="text-xs text-muted-foreground">{t("progress.sectionCancelled")}</p>}
    {!cancelled && loading && <p className="text-xs text-muted-foreground" role="status">{t("progress.sectionLoading")}</p>}
    {!cancelled && error && <div className="space-y-2">
      <p role="alert" className="text-xs text-destructive">{error}</p>
      <Button type="button" variant="outline" size="sm" onClick={() => setRetry((n) => n + 1)}>{t("progress.errors.retry")}</Button>
    </div>}
    {!cancelled && !loading && !error && classId && participants.length > 0 && <p className="text-[0.6875rem] text-muted-foreground">{t("progress.classHint")}</p>}
    {!cancelled && !loading && !error && classId && participants.length === 0 && <p className="text-xs text-muted-foreground">{t("progress.noMembers")}</p>}
    {!cancelled && !loading && !error && participants.map((person) => {
      const record = records.find((r) => r.student_id === person.student_id);
      return <div key={person.student_id} className="flex flex-col gap-2 py-1 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-2">
          {classId && <span className="min-w-0 break-words text-xs font-semibold text-foreground">{person.student_name || t("calendarUi.classAttendanceUnnamed")}</span>}
          <span className={record ? "inline-flex items-center gap-1 text-[0.6875rem] font-semibold text-success" : "text-[0.6875rem] text-muted-foreground"}>
            {record && <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />}{record ? t("progress.recorded") : t("progress.notRecorded")}
          </span>
        </div>
        <Button type="button" size="sm" variant={record ? "outline" : "default"} className="w-full sm:w-auto"
          data-testid={`progress-open-${person.student_id}`} onClick={() => setEditing(person)}>
          {record ? t("progress.edit") : t("progress.record")}
        </Button>
      </div>;
    })}
    {editing && <ProgressRecordDialog
      open={Boolean(editing)}
      onOpenChange={(open) => { if (!open) setEditing(null); }}
      teacherId={teacherId}
      eventId={eventId}
      studentId={editing.student_id}
      studentName={editing.student_name || studentName || ""}
      lessonDate={lessonDate}
      existing={editingRecord}
      onSaved={onSaved}
    />}
  </section>;
}
