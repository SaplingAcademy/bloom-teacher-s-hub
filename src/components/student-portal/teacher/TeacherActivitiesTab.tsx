import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  QUESTION_KINDS,
  teacherPortalApi,
  teacherPortalWrites,
  type QuestionKind,
  type TeacherActivity,
  type TeacherQuestion,
} from "@/lib/student-portal/api";
import {
  buildQuestionPayload,
  emptyQuestionDraft,
  type QuestionDraft,
} from "@/lib/student-portal/forms";
import { usePortalText } from "../use-student-portal";
import { TeacherSubmissions } from "./TeacherSubmissions";
import {
  TargetPicker,
  teacherKeys,
  useInvalidatePortal,
  usePortalErrorToast,
  useRoster,
  useTeacherId,
  type Target,
} from "./shared";

const STATUS_STYLE: Record<string, string> = {
  draft: "bg-muted text-muted-foreground",
  published: "bg-emerald-100 text-emerald-900",
  unpublished: "bg-amber-100 text-amber-900",
};

/** datetime-local ↔ ISO (horário local do professor). */
const toLocalInput = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fromLocalInput = (value: string) => (value ? new Date(value).toISOString() : null);

export function TeacherActivitiesTab() {
  const { t, tf, fmtDateTime } = usePortalText();
  const tid = useTeacherId();
  const activities = useQuery({
    queryKey: teacherKeys.activities(tid),
    queryFn: teacherPortalApi.activities,
    enabled: Boolean(tid),
  });
  const invalidate = useInvalidatePortal();
  const onError = usePortalErrorToast();
  const [openId, setOpenId] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () =>
      teacherPortalWrites.createActivity({
        title: t("studentPortal.teacher.activities.new"),
        instructions: null,
        due_at: null,
        auto_release: false,
      }),
    onSuccess: (id) => {
      void invalidate();
      setOpenId(id);
    },
    onError,
  });

  if (activities.isPending) return <Skeleton className="h-48 w-full rounded-2xl" />;
  if (activities.isError)
    return <p className="text-sm text-muted-foreground">{t("studentPortal.common.loadError")}</p>;
  const current = activities.data.find((a) => a.id === openId) ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {t("studentPortal.teacher.activities.intro")}
        </p>
        <Button
          className="rounded-full"
          disabled={create.isPending}
          onClick={() => create.mutate()}
        >
          <Plus className="mr-1.5 h-4 w-4" aria-hidden />
          {t("studentPortal.teacher.activities.new")}
        </Button>
      </div>
      {activities.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("studentPortal.teacher.activities.empty")}
        </p>
      ) : (
        <ul className="divide-y rounded-2xl border bg-card">
          {activities.data.map((a) => (
            <li key={a.id}>
              <button
                type="button"
                onClick={() => setOpenId(a.id)}
                className="flex w-full flex-col gap-1 p-4 text-left hover:bg-muted/40 sm:flex-row sm:items-center"
              >
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{a.title}</span>
                  <span className="text-xs text-muted-foreground">
                    {a.due_at
                      ? tf("studentPortal.activities.due", { date: fmtDateTime(a.due_at) })
                      : t("studentPortal.activities.noDue")}
                    {" · "}
                    {tf("studentPortal.teacher.activities.originLabel", {
                      origin: t(`studentPortal.teacher.activities.origins.${a.origin}`),
                    })}
                  </span>
                </span>
                <span
                  className={`w-fit rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_STYLE[a.status]}`}
                >
                  {t(`studentPortal.teacher.activities.status.${a.status}`)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {current && <ActivityDialog activity={current} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function ActivityDialog({ activity, onClose }: { activity: TeacherActivity; onClose: () => void }) {
  const { t } = usePortalText();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{activity.title}</DialogTitle>
          <DialogDescription>
            {t(`studentPortal.teacher.activities.status.${activity.status}`)}
            {activity.status !== "draft" &&
              ` · ${t("studentPortal.teacher.activities.lockedHint")}`}
          </DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="content">
          <TabsList className="flex-wrap">
            <TabsTrigger value="content">
              {t("studentPortal.teacher.activities.questions")}
            </TabsTrigger>
            <TabsTrigger value="assign">{t("studentPortal.teacher.activities.assign")}</TabsTrigger>
            <TabsTrigger value="submissions">
              {t("studentPortal.teacher.activities.submissions")}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="content" className="space-y-6 pt-4">
            <ActivityDetails activity={activity} onDeleted={onClose} />
            <QuestionsEditor activity={activity} />
          </TabsContent>
          <TabsContent value="assign" className="pt-4">
            <AssignEditor activityId={activity.id} />
          </TabsContent>
          <TabsContent value="submissions" className="pt-4">
            <TeacherSubmissions activityId={activity.id} />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

function ActivityDetails({
  activity,
  onDeleted,
}: {
  activity: TeacherActivity;
  onDeleted: () => void;
}) {
  const { t } = usePortalText();
  const invalidate = useInvalidatePortal();
  const onError = usePortalErrorToast();
  const locked = activity.status !== "draft";
  const [form, setForm] = useState({
    title: activity.title,
    instructions: activity.instructions ?? "",
    due: toLocalInput(activity.due_at),
    auto_release: activity.auto_release,
  });
  useEffect(() => {
    setForm({
      title: activity.title,
      instructions: activity.instructions ?? "",
      due: toLocalInput(activity.due_at),
      auto_release: activity.auto_release,
    });
  }, [activity]);

  const save = useMutation({
    mutationFn: () =>
      teacherPortalWrites.updateActivity(
        activity.id,
        locked
          ? { due_at: fromLocalInput(form.due) }
          : {
              title: form.title.trim(),
              instructions: form.instructions.trim() || null,
              due_at: fromLocalInput(form.due),
              auto_release: form.auto_release,
            },
      ),
    onSuccess: () => {
      toast.success(t("studentPortal.common.saved"));
      void invalidate();
    },
    onError,
  });
  const setStatus = useMutation({
    mutationFn: (status: TeacherActivity["status"]) =>
      teacherPortalWrites.updateActivity(activity.id, { status }),
    onSuccess: () => void invalidate(),
    onError,
  });
  const remove = useMutation({
    mutationFn: () => teacherPortalWrites.deleteActivity(activity.id),
    onSuccess: () => {
      void invalidate();
      onDeleted();
    },
    onError,
  });

  return (
    <section className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="act-title">{t("studentPortal.teacher.activities.titleLabel")}</Label>
          <Input
            id="act-title"
            value={form.title}
            maxLength={200}
            disabled={locked}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="act-instructions">
            {t("studentPortal.teacher.activities.instructions")}
          </Label>
          <Textarea
            id="act-instructions"
            rows={3}
            value={form.instructions}
            disabled={locked}
            onChange={(e) => setForm({ ...form, instructions: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="act-due">{t("studentPortal.teacher.activities.due")}</Label>
          <Input
            id="act-due"
            type="datetime-local"
            value={form.due}
            onChange={(e) => setForm({ ...form, due: e.target.value })}
          />
        </div>
        <div className="flex items-start gap-3 pt-6">
          <Switch
            id="act-auto"
            checked={form.auto_release}
            disabled={locked}
            onCheckedChange={(v) => setForm({ ...form, auto_release: v })}
          />
          <div>
            <Label htmlFor="act-auto">{t("studentPortal.teacher.activities.autoRelease")}</Label>
            <p className="text-xs text-muted-foreground">
              {t("studentPortal.teacher.activities.autoReleaseHint")}
            </p>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={save.isPending || !form.title.trim()}
          onClick={() => save.mutate()}
        >
          {t("studentPortal.teacher.activities.saveDetails")}
        </Button>
        {activity.status === "draft" && (
          <Button disabled={setStatus.isPending} onClick={() => setStatus.mutate("published")}>
            {t("studentPortal.teacher.activities.publish")}
          </Button>
        )}
        {activity.status === "published" && (
          <Button
            variant="secondary"
            disabled={setStatus.isPending}
            onClick={() => setStatus.mutate("unpublished")}
          >
            {t("studentPortal.teacher.activities.unpublish")}
          </Button>
        )}
        {activity.status === "unpublished" && (
          <>
            <Button disabled={setStatus.isPending} onClick={() => setStatus.mutate("published")}>
              {t("studentPortal.teacher.activities.republish")}
            </Button>
            <Button
              variant="outline"
              disabled={setStatus.isPending}
              onClick={() => setStatus.mutate("draft")}
            >
              {t("studentPortal.teacher.activities.backToDraft")}
            </Button>
          </>
        )}
        {activity.status !== "published" && (
          <Button
            variant="ghost"
            className="text-red-700"
            disabled={remove.isPending}
            onClick={() => {
              if (window.confirm(t("studentPortal.teacher.activities.deleteConfirm")))
                remove.mutate();
            }}
          >
            <Trash2 className="mr-1.5 h-4 w-4" aria-hidden />
            {t("studentPortal.common.delete")}
          </Button>
        )}
      </div>
    </section>
  );
}

function QuestionsEditor({ activity }: { activity: TeacherActivity }) {
  const { t } = usePortalText();
  const tid = useTeacherId();
  const invalidate = useInvalidatePortal();
  const onError = usePortalErrorToast();
  const questions = useQuery({
    queryKey: teacherKeys.activity(tid, activity.id),
    queryFn: () => teacherPortalApi.questions(activity.id),
    enabled: Boolean(tid),
  });
  const [draft, setDraft] = useState<QuestionDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const locked = activity.status !== "draft";
  const add = useMutation({
    mutationFn: async (value: QuestionDraft) => {
      const built = buildQuestionPayload(value);
      if (!built.ok) throw new Error(`form:${built.error}`);
      await teacherPortalWrites.addQuestion(
        activity.id,
        (questions.data?.length ?? 0) + 1,
        built.value,
      );
    },
    onSuccess: () => {
      setDraft(null);
      setError(null);
      void invalidate();
    },
    onError: (e) =>
      e instanceof Error && e.message.startsWith("form:")
        ? setError(t(`studentPortal.errors.${e.message.slice(5)}`))
        : onError(e),
  });
  const remove = useMutation({
    mutationFn: teacherPortalWrites.deleteQuestion,
    onSuccess: () => void invalidate(),
    onError,
  });

  return (
    <section className="space-y-3">
      <h3 className="font-outfit text-base font-bold">
        {t("studentPortal.teacher.activities.questions")}
      </h3>
      {questions.isPending ? (
        <Skeleton className="h-20 w-full" />
      ) : (questions.data ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("studentPortal.teacher.activities.noQuestions")}
        </p>
      ) : (
        <ol className="space-y-2">
          {questions.data!.map((q, i) => (
            <QuestionRow
              key={q.id}
              q={q}
              index={i}
              locked={locked}
              onRemove={() => remove.mutate(q.id)}
            />
          ))}
        </ol>
      )}
      {!locked &&
        (draft ? (
          <QuestionForm
            draft={draft}
            onChange={setDraft}
            error={error}
            busy={add.isPending}
            onCancel={() => {
              setDraft(null);
              setError(null);
            }}
            onSave={() => add.mutate(draft)}
          />
        ) : (
          <Button variant="outline" onClick={() => setDraft(emptyQuestionDraft())}>
            <Plus className="mr-1.5 h-4 w-4" aria-hidden />
            {t("studentPortal.teacher.activities.addQuestion")}
          </Button>
        ))}
    </section>
  );
}

function QuestionRow({
  q,
  index,
  locked,
  onRemove,
}: {
  q: TeacherQuestion;
  index: number;
  locked: boolean;
  onRemove: () => void;
}) {
  const { t, tf } = usePortalText();
  const key =
    q.kind === "multiple_choice"
      ? q.options?.[q.answer_key?.index ?? -1]
      : q.kind === "true_false"
        ? t(q.answer_key?.value ? "studentPortal.activity.true" : "studentPortal.activity.false")
        : q.kind === "short_text"
          ? q.answer_key?.accepted?.join(" / ")
          : q.kind === "external_link"
            ? q.url
            : null;
  return (
    <li className="flex items-start gap-3 rounded-xl border p-3">
      <span className="mt-0.5 text-xs font-bold text-muted-foreground">{index + 1}.</span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{q.prompt}</p>
        <p className="text-xs text-muted-foreground">
          {t(`studentPortal.teacher.activities.kind.${q.kind}`)} ·{" "}
          {tf("studentPortal.common.points", { points: Number(q.points) })}
          {key ? ` · ✓ ${key}` : ""}
        </p>
      </div>
      {!locked && (
        <Button
          size="icon"
          variant="ghost"
          onClick={onRemove}
          aria-label={t("studentPortal.teacher.activities.removeQuestion")}
        >
          <Trash2 className="h-4 w-4" aria-hidden />
        </Button>
      )}
    </li>
  );
}

function QuestionForm({
  draft,
  onChange,
  onSave,
  onCancel,
  error,
  busy,
}: {
  draft: QuestionDraft;
  onChange: (d: QuestionDraft) => void;
  onSave: () => void;
  onCancel: () => void;
  error: string | null;
  busy: boolean;
}) {
  const { t, tf } = usePortalText();
  return (
    <div className="space-y-3 rounded-2xl border bg-muted/30 p-4">
      <div
        className="flex flex-wrap gap-2"
        role="radiogroup"
        aria-label={t("studentPortal.teacher.activities.addQuestion")}
      >
        {QUESTION_KINDS.map((kind: QuestionKind) => (
          <button
            key={kind}
            type="button"
            role="radio"
            aria-checked={draft.kind === kind}
            onClick={() => onChange({ ...emptyQuestionDraft(kind), prompt: draft.prompt })}
            className={`rounded-full border px-3 py-1 text-xs font-semibold ${draft.kind === kind ? "border-primary bg-primary text-primary-foreground" : "bg-background"}`}
          >
            {t(`studentPortal.teacher.activities.kind.${kind}`)}
          </button>
        ))}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="q-prompt">{t("studentPortal.teacher.activities.prompt")}</Label>
        <Textarea
          id="q-prompt"
          rows={2}
          value={draft.prompt}
          onChange={(e) => onChange({ ...draft, prompt: e.target.value })}
        />
      </div>
      {draft.kind === "multiple_choice" && (
        <div className="space-y-2">
          {draft.options.map((option, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                type="radio"
                name="q-correct"
                className="h-4 w-4"
                checked={draft.correctIndex === i}
                onChange={() => onChange({ ...draft, correctIndex: i })}
                aria-label={`${t("studentPortal.teacher.activities.correct")} — ${tf("studentPortal.teacher.activities.option", { n: i + 1 })}`}
              />
              <Input
                value={option}
                placeholder={tf("studentPortal.teacher.activities.option", { n: i + 1 })}
                maxLength={500}
                onChange={(e) =>
                  onChange({
                    ...draft,
                    options: draft.options.map((o, j) => (j === i ? e.target.value : o)),
                  })
                }
              />
              {draft.options.length > 2 && (
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t("studentPortal.common.delete")}
                  onClick={() =>
                    onChange({
                      ...draft,
                      options: draft.options.filter((_, j) => j !== i),
                      correctIndex:
                        draft.correctIndex >= i && draft.correctIndex > 0
                          ? draft.correctIndex - 1
                          : draft.correctIndex,
                    })
                  }
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                </Button>
              )}
            </div>
          ))}
          {draft.options.length < 8 && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onChange({ ...draft, options: [...draft.options, ""] })}
            >
              <Plus className="mr-1 h-4 w-4" aria-hidden />
              {t("studentPortal.teacher.activities.addOption")}
            </Button>
          )}
        </div>
      )}
      {draft.kind === "true_false" && (
        <div className="flex gap-4">
          {[true, false].map((v) => (
            <label key={String(v)} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="q-tf"
                checked={draft.correctBool === v}
                onChange={() => onChange({ ...draft, correctBool: v })}
              />
              {t(v ? "studentPortal.activity.true" : "studentPortal.activity.false")}
            </label>
          ))}
        </div>
      )}
      {draft.kind === "short_text" && (
        <div className="space-y-1.5">
          <Label htmlFor="q-accepted">{t("studentPortal.teacher.activities.accepted")}</Label>
          <Textarea
            id="q-accepted"
            rows={2}
            value={draft.accepted}
            onChange={(e) => onChange({ ...draft, accepted: e.target.value })}
          />
          <p className="text-xs text-muted-foreground">
            {t("studentPortal.teacher.activities.acceptedHint")}
          </p>
        </div>
      )}
      {draft.kind === "external_link" && (
        <div className="space-y-1.5">
          <Label htmlFor="q-url">{t("studentPortal.teacher.activities.url")}</Label>
          <Input
            id="q-url"
            type="url"
            value={draft.url}
            onChange={(e) => onChange({ ...draft, url: e.target.value })}
          />
        </div>
      )}
      <div className="w-32 space-y-1.5">
        <Label htmlFor="q-points">{t("studentPortal.teacher.activities.points")}</Label>
        <Input
          id="q-points"
          inputMode="decimal"
          value={draft.points}
          onChange={(e) => onChange({ ...draft, points: e.target.value })}
        />
      </div>
      {error && (
        <p className="text-sm font-medium text-red-700" role="alert">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button disabled={busy} onClick={onSave}>
          {t("studentPortal.common.save")}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          {t("studentPortal.common.cancel")}
        </Button>
      </div>
    </div>
  );
}

function AssignEditor({ activityId }: { activityId: string }) {
  const { t, tf } = usePortalText();
  const tid = useTeacherId();
  const roster = useRoster();
  const invalidate = useInvalidatePortal();
  const onError = usePortalErrorToast();
  const current = useQuery({
    queryKey: [...teacherKeys.activity(tid, activityId), "assignments"],
    queryFn: () => teacherPortalApi.assignments(activityId),
    enabled: Boolean(tid),
  });
  const [value, setValue] = useState<Target[] | null>(null);
  useEffect(() => {
    if (current.data)
      setValue(current.data.map((a) => ({ student_id: a.student_id, class_id: a.class_id })));
  }, [current.data]);
  const save = useMutation({
    mutationFn: () =>
      teacherPortalWrites.syncAssignments(
        "student_activity_assignments",
        "activity_id",
        activityId,
        current.data ?? [],
        value ?? [],
      ),
    onSuccess: () => {
      toast.success(t("studentPortal.common.saved"));
      void invalidate();
    },
    onError,
  });
  if (roster.isPending || current.isPending || !value) return <Skeleton className="h-32 w-full" />;
  return (
    <div className="space-y-4">
      <TargetPicker
        students={roster.data?.students ?? []}
        classes={roster.data?.classes ?? []}
        value={value}
        onChange={setValue}
      />
      <div className="flex items-center gap-3">
        <Button disabled={save.isPending} onClick={() => save.mutate()}>
          {t("studentPortal.common.save")}
        </Button>
        <span className="text-xs text-muted-foreground">
          {tf("studentPortal.teacher.activities.assignedCount", { count: value.length })}
        </span>
      </div>
    </div>
  );
}
