import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  teacherPortalApi,
  type TeacherQuestion,
  type TeacherSubmission,
} from "@/lib/student-portal/api";
import { usePortalText } from "../use-student-portal";
import {
  teacherKeys,
  useInvalidatePortal,
  usePortalErrorToast,
  useRoster,
  useTeacherId,
} from "./shared";

export function TeacherSubmissions({ activityId }: { activityId: string }) {
  const { t, tf, fmtDateTime } = usePortalText();
  const tid = useTeacherId();
  const roster = useRoster();
  const submissions = useQuery({
    queryKey: teacherKeys.submissions(tid, activityId),
    queryFn: () => teacherPortalApi.submissions(activityId),
    enabled: Boolean(tid),
  });
  const questions = useQuery({
    queryKey: teacherKeys.activity(tid, activityId),
    queryFn: () => teacherPortalApi.questions(activityId),
    enabled: Boolean(tid),
  });
  const [grading, setGrading] = useState<TeacherSubmission | null>(null);
  if (submissions.isPending || questions.isPending || roster.isPending)
    return <Skeleton className="h-32 w-full" />;
  const names = new Map((roster.data?.students ?? []).map((s) => [s.id, s.full_name]));
  const list = submissions.data ?? [];
  if (!list.length)
    return (
      <p className="text-sm text-muted-foreground">
        {t("studentPortal.teacher.activities.noSubmissions")}
      </p>
    );
  return (
    <>
      <ul className="divide-y rounded-2xl border">
        {list.map((s) => (
          <li key={s.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{names.get(s.student_id) ?? "—"}</p>
              <p className="text-xs text-muted-foreground">
                {fmtDateTime(s.submitted_at)} ·{" "}
                {s.status === "graded"
                  ? tf("studentPortal.teacher.activities.scoreLine", {
                      score: Number(s.score),
                      max: Number(s.max_score),
                    })
                  : t("studentPortal.teacher.activities.pendingReview")}
                {" · "}
                {t(
                  s.feedback_released
                    ? "studentPortal.teacher.activities.released"
                    : "studentPortal.teacher.activities.notReleased",
                )}
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="rounded-full"
              onClick={() => setGrading(s)}
            >
              {t("studentPortal.teacher.activities.grade")}
            </Button>
          </li>
        ))}
      </ul>
      {grading && (
        <GradeDialog
          submission={grading}
          questions={questions.data ?? []}
          studentName={names.get(grading.student_id) ?? "—"}
          onClose={() => setGrading(null)}
        />
      )}
    </>
  );
}

function answerText(q: TeacherQuestion, value: unknown, t: (k: string) => string) {
  if (value === undefined || value === null || value === "")
    return t("studentPortal.teacher.activities.noAnswer");
  if (q.kind === "multiple_choice" && typeof value === "number")
    return q.options?.[value] ?? String(value);
  if (q.kind === "true_false" || q.kind === "external_link")
    return t(value === true ? "studentPortal.activity.true" : "studentPortal.activity.false");
  return String(value);
}

function GradeDialog({
  submission,
  questions,
  studentName,
  onClose,
}: {
  submission: TeacherSubmission;
  questions: TeacherQuestion[];
  studentName: string;
  onClose: () => void;
}) {
  const { t, tf } = usePortalText();
  const invalidate = useInvalidatePortal();
  const onError = usePortalErrorToast();
  const [scores, setScores] = useState<Record<string, string>>(
    Object.fromEntries(
      Object.entries(submission.manual_scores ?? {}).map(([k, v]) => [k, String(v)]),
    ),
  );
  const [feedback, setFeedback] = useState(submission.feedback ?? "");
  const [release, setRelease] = useState(submission.feedback_released);
  const save = useMutation({
    mutationFn: () => {
      const manual: Record<string, number> = {};
      for (const [id, raw] of Object.entries(scores)) {
        if (raw.trim() === "") continue;
        const n = Number(raw.replace(",", "."));
        if (!Number.isFinite(n)) throw new Error("invalid_scores");
        manual[id] = n;
      }
      return teacherPortalApi.grade(submission.id, manual, feedback, release);
    },
    onSuccess: () => {
      toast.success(t("studentPortal.common.saved"));
      void invalidate();
      onClose();
    },
    onError,
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {tf("studentPortal.teacher.activities.gradeTitle", { name: studentName })}
          </DialogTitle>
          <DialogDescription>
            {submission.score !== null && submission.max_score !== null
              ? tf("studentPortal.teacher.activities.scoreLine", {
                  score: Number(submission.score),
                  max: Number(submission.max_score),
                })
              : t("studentPortal.teacher.activities.pendingReview")}
          </DialogDescription>
        </DialogHeader>
        <ol className="space-y-3">
          {questions.map((q, i) => {
            const result = submission.question_results?.[q.id];
            const manual = q.kind === "open" || q.kind === "short_text";
            return (
              <li key={q.id} className="rounded-xl border p-3">
                <p className="text-sm font-semibold">
                  {i + 1}. {q.prompt}
                </p>
                <p className="mt-1 whitespace-pre-line text-sm">
                  <span className="text-muted-foreground">
                    {t("studentPortal.teacher.activities.answerLabel")}:{" "}
                  </span>
                  {answerText(q, submission.answers?.[q.id], t)}
                </p>
                {result?.correct !== null && result?.correct !== undefined && (
                  <p
                    className={`mt-1 text-xs font-semibold ${result.correct ? "text-emerald-700" : "text-red-700"}`}
                  >
                    {t(
                      result.correct
                        ? "studentPortal.activity.correct"
                        : "studentPortal.activity.incorrect",
                    )}
                  </p>
                )}
                {manual && (
                  <div className="mt-2 flex items-center gap-2">
                    <Label htmlFor={`score-${q.id}`} className="text-xs">
                      {tf("studentPortal.teacher.activities.manualScore", {
                        max: Number(q.points),
                      })}
                    </Label>
                    <Input
                      id={`score-${q.id}`}
                      inputMode="decimal"
                      className="h-8 w-24"
                      value={scores[q.id] ?? ""}
                      onChange={(e) => setScores({ ...scores, [q.id]: e.target.value })}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ol>
        <div className="space-y-1.5">
          <Label htmlFor="grade-feedback">
            {t("studentPortal.teacher.activities.feedbackLabel")}
          </Label>
          <Textarea
            id="grade-feedback"
            rows={4}
            maxLength={8000}
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
          />
        </div>
        <div className="flex items-center gap-3">
          <Switch id="grade-release" checked={release} onCheckedChange={setRelease} />
          <Label htmlFor="grade-release">{t("studentPortal.teacher.activities.release")}</Label>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("studentPortal.common.cancel")}
          </Button>
          <Button disabled={save.isPending} onClick={() => save.mutate()}>
            {t("studentPortal.teacher.activities.saveGrade")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
