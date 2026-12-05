import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, ExternalLink, X } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  portalErrorKey,
  studentApi,
  type Answers,
  type AnswerValue,
  type StudentQuestion,
} from "@/lib/student-portal/api";
import { PortalCard, PortalError, PortalLoading, StatusPill } from "./PortalStates";
import {
  studentKeys,
  usePortalText,
  useStudentActivity,
  useStudentSession,
} from "./use-student-portal";

export function StudentActivityPage({ activityId }: { activityId: string }) {
  const { t, tf, fmtDateTime } = usePortalText();
  const { userId } = useStudentSession();
  const query = useStudentActivity(activityId);
  const queryClient = useQueryClient();
  const [answers, setAnswers] = useState<Answers>({});
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    if (query.data?.submission?.answers) setAnswers(query.data.submission.answers);
  }, [query.data?.submission?.answers]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: studentKeys.all(userId) });
  const onError = (error: unknown) =>
    toast.error(t(`studentPortal.errors.${portalErrorKey(error)}`));
  const save = useMutation({
    mutationFn: () => studentApi.saveAnswers(activityId, answers),
    onSuccess: () => {
      toast.success(t("studentPortal.activity.draftSaved"));
      void refresh();
    },
    onError,
  });
  const submit = useMutation({
    mutationFn: () => studentApi.submit(activityId, answers),
    onSuccess: () => {
      toast.success(t("studentPortal.activity.submitted"));
      setConfirmOpen(false);
      void refresh();
    },
    onError: (e) => {
      setConfirmOpen(false);
      onError(e);
    },
  });

  const questions = useMemo(() => query.data?.questions ?? [], [query.data]);
  const unanswered = useMemo(
    () => questions.filter((q) => answers[q.id] === undefined || answers[q.id] === "").length,
    [questions, answers],
  );

  if (query.isPending) return <PortalLoading rows={4} />;
  if (query.isError)
    return <PortalError message={t(`studentPortal.errors.${portalErrorKey(query.error)}`)} />;

  const { activity, submission } = query.data;
  const editable = !submission || submission.status === "in_progress";
  const released = Boolean(submission?.feedback_released);
  const status = submission?.status ?? "not_started";

  return (
    <div className="space-y-5">
      <Link
        to="/aluno/atividades"
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#2F6B4F] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden /> {t("studentPortal.activity.back")}
      </Link>
      <PortalCard>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="font-outfit text-2xl font-extrabold text-[#163020]">{activity.title}</h1>
          <StatusPill status={status} label={t(`studentPortal.activities.status.${status}`)} />
        </div>
        {activity.due_at && (
          <p className="mt-1 text-sm text-muted-foreground">
            {tf("studentPortal.activities.due", { date: fmtDateTime(activity.due_at) })}
          </p>
        )}
        {activity.instructions && (
          <p className="mt-4 whitespace-pre-line text-sm text-foreground/85">
            {activity.instructions}
          </p>
        )}
      </PortalCard>

      {!editable && !released && (
        <div className="rounded-3xl bg-sky-50 p-4 text-sm text-sky-900" role="status">
          {t("studentPortal.activity.waitingFeedback")}
        </div>
      )}
      {released && (
        <PortalCard className="border-emerald-200 bg-emerald-50/60">
          <h2 className="font-outfit text-lg font-bold text-[#163020]">
            {t("studentPortal.activity.feedback")}
          </h2>
          {submission?.score !== null && submission?.max_score !== null && (
            <p className="mt-1 text-sm font-semibold text-[#2F6B4F]">
              {tf("studentPortal.activity.score", {
                score: Number(submission?.score),
                max: Number(submission?.max_score),
              })}
            </p>
          )}
          {submission?.feedback && (
            <p className="mt-3 whitespace-pre-line text-sm text-foreground/85">
              {submission.feedback}
            </p>
          )}
        </PortalCard>
      )}

      <ol className="space-y-4">
        {questions.map((q, index) => (
          <li key={q.id}>
            <QuestionCard
              question={q}
              index={index}
              value={answers[q.id]}
              editable={editable}
              released={released}
              onChange={(value) => setAnswers((prev) => ({ ...prev, [q.id]: value }))}
            />
          </li>
        ))}
      </ol>

      {editable && (
        <div className="sticky bottom-20 z-10 flex flex-col gap-2 rounded-3xl border border-[#163020]/10 bg-white/95 p-3 shadow-lg backdrop-blur sm:flex-row sm:justify-end md:bottom-4">
          <Button
            variant="outline"
            className="rounded-full"
            disabled={save.isPending || submit.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending
              ? t("studentPortal.common.saving")
              : t("studentPortal.activity.saveDraft")}
          </Button>
          <Button
            className="rounded-full bg-[#163020] hover:bg-[#163020]/90"
            disabled={save.isPending || submit.isPending}
            onClick={() => setConfirmOpen(true)}
          >
            {t("studentPortal.activity.submit")}
          </Button>
        </div>
      )}

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("studentPortal.activity.submitConfirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("studentPortal.activity.submitConfirmBody")}
              {unanswered > 0 && (
                <span className="mt-2 block font-semibold text-amber-800">
                  {tf("studentPortal.activity.unanswered", { count: unanswered })}
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={submit.isPending}>
              {t("studentPortal.common.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={submit.isPending}
              onClick={(e) => {
                e.preventDefault();
                submit.mutate();
              }}
              className="bg-[#163020] hover:bg-[#163020]/90"
            >
              {submit.isPending
                ? t("studentPortal.common.saving")
                : t("studentPortal.activity.submit")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function QuestionCard({
  question: q,
  index,
  value,
  editable,
  released,
  onChange,
}: {
  question: StudentQuestion;
  index: number;
  value: AnswerValue | undefined;
  editable: boolean;
  released: boolean;
  onChange: (value: AnswerValue) => void;
}) {
  const { t, tf } = usePortalText();
  const name = `q-${q.id}`;
  const result = released ? q.result : null;
  return (
    <PortalCard>
      <fieldset disabled={!editable} className="space-y-3">
        <legend className="w-full">
          <span className="flex items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wide text-[#2F6B4F]">
            {tf("studentPortal.activity.question", { n: index + 1 })}
            {q.kind !== "external_link" && (
              <span className="normal-case text-muted-foreground">
                {tf("studentPortal.common.points", { points: Number(q.points) })}
              </span>
            )}
          </span>
          <span className="mt-1 block whitespace-pre-line font-semibold text-[#163020]">
            {q.prompt}
          </span>
        </legend>

        {q.kind === "multiple_choice" && (
          <div className="space-y-2" role="radiogroup">
            {(q.options ?? []).map((option, i) => {
              const isKey = released && q.answer_key?.index === i;
              return (
                <label
                  key={i}
                  className={cn(
                    "flex cursor-pointer items-center gap-3 rounded-2xl border p-3 text-sm transition-colors",
                    value === i
                      ? "border-[#163020] bg-[#F4EBE1]/60"
                      : "border-[#163020]/15 hover:bg-[#F4EBE1]/30",
                    isKey && "border-emerald-500 bg-emerald-50",
                    !editable && "cursor-default",
                  )}
                >
                  <input
                    type="radio"
                    name={name}
                    className="h-4 w-4 accent-[#163020]"
                    checked={value === i}
                    onChange={() => onChange(i)}
                  />
                  <span className="flex-1">{option}</span>
                  {isKey && (
                    <Check
                      className="h-4 w-4 text-emerald-700"
                      aria-label={t("studentPortal.activity.correctAnswer")}
                    />
                  )}
                </label>
              );
            })}
          </div>
        )}

        {q.kind === "true_false" && (
          <div className="grid grid-cols-2 gap-2" role="radiogroup">
            {[true, false].map((option) => (
              <label
                key={String(option)}
                className={cn(
                  "flex cursor-pointer items-center justify-center gap-2 rounded-2xl border p-3 text-sm font-semibold",
                  value === option ? "border-[#163020] bg-[#F4EBE1]/60" : "border-[#163020]/15",
                  released && q.answer_key?.value === option && "border-emerald-500 bg-emerald-50",
                )}
              >
                <input
                  type="radio"
                  name={name}
                  className="sr-only"
                  checked={value === option}
                  onChange={() => onChange(option)}
                />
                {t(option ? "studentPortal.activity.true" : "studentPortal.activity.false")}
              </label>
            ))}
          </div>
        )}

        {q.kind === "short_text" && (
          <Input
            aria-label={t("studentPortal.activity.typeAnswer")}
            placeholder={t("studentPortal.activity.typeAnswer")}
            maxLength={500}
            value={typeof value === "string" ? value : ""}
            onChange={(e) => onChange(e.target.value)}
            className="rounded-2xl"
          />
        )}

        {q.kind === "open" && (
          <Textarea
            aria-label={t("studentPortal.activity.writeAnswer")}
            placeholder={t("studentPortal.activity.writeAnswer")}
            maxLength={10000}
            rows={5}
            value={typeof value === "string" ? value : ""}
            onChange={(e) => onChange(e.target.value)}
            className="rounded-2xl"
          />
        )}

        {q.kind === "external_link" && q.url && (
          <div className="flex flex-wrap items-center gap-3">
            <a
              href={q.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => editable && onChange(true)}
              className="inline-flex items-center gap-2 rounded-full bg-[#163020] px-4 py-2 text-sm font-semibold text-[#F4EBE1] hover:bg-[#163020]/90"
            >
              {t("studentPortal.activity.openLink")}{" "}
              <ExternalLink className="h-4 w-4" aria-hidden />
            </a>
            <label className="inline-flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="h-4 w-4 accent-[#163020]"
                checked={value === true}
                onChange={(e) => onChange(e.target.checked)}
              />
              {t("studentPortal.activity.markDone")}
            </label>
          </div>
        )}
      </fieldset>

      {released && q.kind === "short_text" && q.answer_key?.accepted && (
        <p className="mt-3 text-sm text-muted-foreground">
          <span className="font-semibold text-[#163020]">
            {t("studentPortal.activity.correctAnswer")}:
          </span>{" "}
          {q.answer_key.accepted.join(" / ")}
        </p>
      )}
      {result && q.kind !== "external_link" && (
        <p
          className={cn(
            "mt-3 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold",
            result.correct === true
              ? "bg-emerald-100 text-emerald-900"
              : result.correct === false
                ? "bg-red-100 text-red-900"
                : "bg-[#F4EBE1] text-[#163020]",
          )}
        >
          {result.correct === true ? (
            <Check className="h-3.5 w-3.5" aria-hidden />
          ) : result.correct === false ? (
            <X className="h-3.5 w-3.5" aria-hidden />
          ) : null}
          {result.correct === true
            ? t("studentPortal.activity.correct")
            : result.correct === false
              ? t("studentPortal.activity.incorrect")
              : t("studentPortal.activity.reviewed")}
          {result.points !== null &&
            ` · ${tf("studentPortal.common.points", { points: Number(result.points) })}`}
        </p>
      )}
    </PortalCard>
  );
}
