import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BookOpen, Eye, EyeOff, Gamepad2, ListChecks, Pencil, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  ATTENDANCE_STATUSES,
  clearAttendanceRecord,
  fetchAttendanceForEvents,
  saveAttendanceRecords,
  type AttendanceStatus,
} from "@/lib/lesson-plans";
import {
  teacherPortalApi,
  teacherPortalWrites,
  type PortalLessonEvent,
} from "@/lib/student-portal/api";
import {
  ecoErrorKey,
  teacherEcoApi,
  type LessonLink,
  type PlanLessonRow,
} from "@/lib/student-portal/ecosystem";
import { localToday, usePortalText } from "../use-student-portal";
import { PublicationDialog } from "./TeacherLessonsTab";
import { teacherKeys, useInvalidatePortal, useRoster, useTeacherId } from "./shared";

type Subject = { student_id: string | null; class_id: string | null };
const ACTIVE = "active";

/** Situação da aula para o professor (mesma regra do servidor: realizada só pela agenda). */
function lessonState(row: PlanLessonRow) {
  if (row.status === "Cancelled" || row.status === "Canceled") return "cancelled";
  if (row.status === "Completed" || row.status === "Closed" || row.completed) return "held";
  if ((row.date ?? "") >= localToday()) return "upcoming";
  return "not_confirmed";
}

/**
 * Planos e aulas: camada de publicação sobre o Lesson Plan existente. Nada é copiado do plano;
 * cada lição é publicada individualmente e recebe materiais, atividades e jogos vinculados.
 */
export function TeacherPlansTab() {
  const { t } = usePortalText();
  const tid = useTeacherId();
  const roster = useRoster();
  const [subjectKey, setSubjectKey] = useState("");
  const [source, setSource] = useState(ACTIVE);
  const subject: Subject | null = subjectKey
    ? subjectKey.startsWith("s:")
      ? { student_id: subjectKey.slice(2), class_id: null }
      : { student_id: null, class_id: subjectKey.slice(2) }
    : null;
  const documentId = source === ACTIVE ? null : source;

  const plans = useQuery({
    queryKey: [...teacherKeys.all(tid), "learning-plans"],
    queryFn: teacherEcoApi.plans,
    enabled: Boolean(tid),
  });
  const documents = useQuery({
    queryKey: [...teacherKeys.all(tid), "plan-docs", subjectKey],
    queryFn: () => teacherEcoApi.documents(subject!),
    enabled: Boolean(tid && subject),
  });
  const lessons = useQuery({
    queryKey: [...teacherKeys.all(tid), "plan-lessons", subjectKey, source],
    queryFn: () => teacherEcoApi.planLessons(subject!, documentId),
    enabled: Boolean(tid && subject),
  });

  if (roster.isPending || plans.isPending) return <Skeleton className="h-48 w-full rounded-2xl" />;
  const students = roster.data?.students ?? [];
  const classes = roster.data?.classes ?? [];
  const plan = (plans.data ?? []).find(
    (p) =>
      subject &&
      p.student_id === subject.student_id &&
      p.class_id === subject.class_id &&
      (p.document_id ?? ACTIVE) === source,
  );
  const subjectName = subject?.student_id
    ? students.find((s) => s.id === subject.student_id)?.full_name
    : classes.find((c) => c.id === subject?.class_id)?.name;

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">{t("studentEco.teacher.plans.intro")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="plan-subject">{t("studentEco.teacher.plans.subject")}</Label>
          <select
            id="plan-subject"
            value={subjectKey}
            onChange={(e) => {
              setSubjectKey(e.target.value);
              setSource(ACTIVE);
            }}
            className="h-10 w-full rounded-md border bg-background px-3 text-sm"
          >
            <option value="">{t("studentEco.teacher.plans.chooseSubject")}</option>
            {classes.length > 0 && (
              <optgroup label={t("studentPortal.teacher.activities.classes")}>
                {classes.map((c) => (
                  <option key={c.id} value={`c:${c.id}`}>
                    {c.name}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label={t("studentPortal.teacher.activities.students")}>
              {students.map((s) => (
                <option key={s.id} value={`s:${s.id}`}>
                  {s.full_name}
                </option>
              ))}
            </optgroup>
          </select>
        </div>
        {subject && (
          <div className="space-y-1.5">
            <Label htmlFor="plan-source">{t("studentEco.teacher.plans.source")}</Label>
            <select
              id="plan-source"
              value={source}
              onChange={(e) => setSource(e.target.value)}
              className="h-10 w-full rounded-md border bg-background px-3 text-sm"
            >
              <option value={ACTIVE}>{t("studentEco.teacher.plans.activePlan")}</option>
              {(documents.data ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title || `${t("studentEco.teacher.plans.concludedPlan")} #${d.plan_number}`}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      {subject && (
        <>
          <PlanHeader
            key={`${subjectKey}-${source}`}
            subject={subject}
            documentId={documentId}
            plan={plan ?? null}
            fallbackTitle={
              (documents.data ?? []).find((d) => d.id === documentId)?.title || subjectName || ""
            }
          />
          {lessons.isPending ? (
            <Skeleton className="h-40 w-full rounded-2xl" />
          ) : lessons.isError ? (
            <p className="text-sm text-muted-foreground">{t("studentPortal.common.loadError")}</p>
          ) : lessons.data.length === 0 ? (
            <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">
              {t("studentEco.teacher.plans.noLessons")}
            </p>
          ) : (
            <LessonList rows={lessons.data} subject={subject} subjectName={subjectName ?? ""} />
          )}
        </>
      )}
    </div>
  );
}

function PlanHeader({
  subject,
  documentId,
  plan,
  fallbackTitle,
}: {
  subject: Subject;
  documentId: string | null;
  plan: {
    id: string;
    title: string;
    description: string | null;
    status: "draft" | "published";
  } | null;
  fallbackTitle: string;
}) {
  const { t } = usePortalText();
  const invalidate = useInvalidatePortal();
  const [title, setTitle] = useState(plan?.title ?? fallbackTitle);
  const [description, setDescription] = useState(plan?.description ?? "");
  const onError = (e: unknown) => toast.error(t(`studentEco.errors.${ecoErrorKey(e)}`));
  const save = useMutation({
    mutationFn: async (status?: "draft" | "published") => {
      if (!title.trim()) throw new Error("titleRequired");
      if (plan)
        await teacherEcoApi.updatePlan(plan.id, {
          title: title.trim(),
          description: description.trim() || null,
          ...(status ? { status } : {}),
        });
      else
        await teacherEcoApi.createPlan({
          ...subject,
          document_id: documentId,
          title: title.trim(),
          description: description.trim() || null,
        });
    },
    onSuccess: () => {
      toast.success(t("studentPortal.common.saved"));
      void invalidate();
    },
    onError,
  });
  return (
    <div className="space-y-3 rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t("studentEco.teacher.plans.learningPlan")}</h3>
        {plan && (
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-semibold ${plan.status === "published" ? "bg-emerald-100 text-emerald-900" : "bg-muted text-muted-foreground"}`}
          >
            {t(`studentEco.teacher.plans.status.${plan.status}`)}
          </span>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="lp-title">{t("studentPortal.teacher.lessons.titleLabel")}</Label>
          <Input
            id="lp-title"
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="lp-desc">{t("studentPortal.teacher.library.description")}</Label>
          <Textarea
            id="lp-desc"
            rows={2}
            maxLength={4000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{t("studentEco.teacher.plans.planHint")}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={save.isPending}
          onClick={() => save.mutate(undefined)}
        >
          {t(plan ? "studentPortal.common.save" : "studentEco.teacher.plans.create")}
        </Button>
        {plan && (
          <Button
            size="sm"
            disabled={save.isPending}
            onClick={() => save.mutate(plan.status === "published" ? "draft" : "published")}
          >
            {t(
              plan.status === "published"
                ? "studentPortal.common.unpublish"
                : "studentPortal.common.publish",
            )}
          </Button>
        )}
      </div>
    </div>
  );
}

function LessonList({
  rows,
  subject,
  subjectName,
}: {
  rows: PlanLessonRow[];
  subject: Subject;
  subjectName: string;
}) {
  const { t, fmtDate, fmtTime } = usePortalText();
  const tid = useTeacherId();
  const invalidate = useInvalidatePortal();
  const ids = useMemo(() => rows.map((r) => r.event_id), [rows]);
  const key = ids.join(",");
  const publications = useQuery({
    queryKey: teacherKeys.publications(tid),
    queryFn: teacherPortalApi.publications,
    enabled: Boolean(tid),
  });
  const links = useQuery({
    queryKey: [...teacherKeys.all(tid), "links", key],
    queryFn: () => teacherEcoApi.links(ids),
    enabled: Boolean(tid),
  });
  const flags = useQuery({
    queryKey: [...teacherKeys.all(tid), "att-flags", key],
    queryFn: () => teacherEcoApi.attendanceFlags(ids),
    enabled: Boolean(tid),
  });
  const attendance = useQuery({
    queryKey: [...teacherKeys.all(tid), "attendance", key],
    queryFn: () => fetchAttendanceForEvents(ids, tid),
    enabled: Boolean(tid && subject.student_id),
  });
  const library = useQuery({
    queryKey: teacherKeys.library(tid),
    queryFn: teacherPortalApi.library,
    enabled: Boolean(tid),
  });
  const activities = useQuery({
    queryKey: teacherKeys.activities(tid),
    queryFn: teacherPortalApi.activities,
    enabled: Boolean(tid),
  });
  const games = useQuery({
    queryKey: [...teacherKeys.all(tid), "games"],
    queryFn: teacherEcoApi.games,
    enabled: Boolean(tid),
  });
  const [editing, setEditing] = useState<PlanLessonRow | null>(null);
  const [linking, setLinking] = useState<string | null>(null);
  const onError = (e: unknown) => toast.error(t(`studentEco.errors.${ecoErrorKey(e)}`));
  const togglePub = useMutation({
    mutationFn: (a: { id: string; published: boolean }) =>
      teacherPortalWrites.setPublicationPublished(a.id, a.published),
    onSuccess: () => void invalidate(),
    onError,
  });
  const showAtt = useMutation({
    mutationFn: (a: { eventId: string; value: boolean }) =>
      teacherEcoApi.setShowAttendance(a.eventId, a.value),
    onSuccess: () => void invalidate(),
    onError,
  });
  const setAttendance = useMutation({
    mutationFn: async (a: { eventId: string; status: AttendanceStatus | "" }) => {
      if (!tid || !subject.student_id) return;
      if (a.status === "") await clearAttendanceRecord(tid, a.eventId, subject.student_id);
      else
        await saveAttendanceRecords(tid, a.eventId, [
          { student_id: subject.student_id, status: a.status },
        ]);
    },
    onSuccess: () => {
      toast.success(t("studentPortal.common.saved"));
      void invalidate();
    },
    onError,
  });
  const removeLink = useMutation({
    mutationFn: (id: string) => teacherEcoApi.removeLink(id),
    onSuccess: () => void invalidate(),
    onError,
  });

  const pubByEvent = new Map((publications.data ?? []).map((p) => [p.event_id, p]));
  const flagByEvent = new Map((flags.data ?? []).map((f) => [f.event_id, f.show_attendance]));
  const titles = {
    library: new Map(
      (library.data ?? []).map((i) => [
        i.id,
        `${i.title}${i.status !== "published" ? ` (${t("studentEco.teacher.plans.notPublishedItem")})` : ""}`,
      ]),
    ),
    activity: new Map(
      (activities.data ?? []).map((a) => [
        a.id,
        `${a.title}${a.status !== "published" ? ` (${t("studentEco.teacher.plans.notPublishedItem")})` : ""}`,
      ]),
    ),
    game: new Map(
      (games.data ?? []).map((g) => [
        g.id,
        `${g.title}${g.status !== "published" ? ` (${t("studentEco.teacher.plans.notPublishedItem")})` : ""}`,
      ]),
    ),
  };
  const linkTitle = (l: LessonLink) =>
    (l.kind === "library"
      ? titles.library.get(l.library_item_id!)
      : l.kind === "activity"
        ? titles.activity.get(l.activity_id!)
        : titles.game.get(l.game_id!)) ?? "—";

  return (
    <>
      <ul className="space-y-3">
        {rows.map((r, i) => {
          const pub = pubByEvent.get(r.event_id);
          const own = (links.data ?? []).filter((l) => l.event_id === r.event_id);
          const state = lessonState(r);
          const record = attendance.data?.[r.event_id]?.find(
            (a) => a.student_id === subject.student_id,
          );
          return (
            <li key={r.event_id} className="rounded-2xl border bg-card p-4">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold uppercase text-primary">
                    {t("studentEco.teacher.plans.lesson")} {r.lesson_number ?? i + 1}
                  </p>
                  <p className="font-semibold">
                    {pub?.title || r.content?.split("\n")[0]?.slice(0, 80) || "—"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {r.date
                      ? fmtDate(r.date, { weekday: "short", day: "2-digit", month: "short" })
                      : "—"}{" "}
                    · {fmtTime(r.start_time)} · {t(`studentEco.lessonState.${state}`)}
                  </p>
                </div>
                <span
                  className={`w-fit rounded-full px-2 py-0.5 text-xs font-semibold ${pub?.published ? "bg-emerald-100 text-emerald-900" : pub ? "bg-amber-100 text-amber-900" : "bg-muted text-muted-foreground"}`}
                >
                  {t(
                    pub?.published
                      ? "studentPortal.teacher.lessons.published"
                      : pub
                        ? "studentPortal.teacher.lessons.draft"
                        : "studentPortal.teacher.lessons.notPublished",
                  )}
                </span>
                <div className="flex gap-1">
                  <Button
                    size="sm"
                    variant="outline"
                    className="rounded-full"
                    onClick={() => setEditing(r)}
                  >
                    <Pencil className="mr-1.5 h-4 w-4" aria-hidden />
                    {t(
                      pub
                        ? "studentPortal.teacher.lessons.edit"
                        : "studentPortal.teacher.lessons.publish",
                    )}
                  </Button>
                  {pub && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="rounded-full"
                      aria-label={t(
                        pub.published
                          ? "studentPortal.common.unpublish"
                          : "studentPortal.common.publish",
                      )}
                      onClick={() => togglePub.mutate({ id: pub.id, published: !pub.published })}
                    >
                      {pub.published ? (
                        <EyeOff className="h-4 w-4" aria-hidden />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden />
                      )}
                    </Button>
                  )}
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 border-t pt-3 text-sm">
                {subject.student_id ? (
                  <label className="flex items-center gap-2">
                    <span className="text-muted-foreground">
                      {t("studentEco.lesson.attendance")}
                    </span>
                    <select
                      value={record?.status ?? ""}
                      disabled={setAttendance.isPending || state === "upcoming"}
                      onChange={(e) =>
                        setAttendance.mutate({
                          eventId: r.event_id,
                          status: e.target.value as AttendanceStatus | "",
                        })
                      }
                      className="h-8 rounded-md border bg-background px-2 text-sm"
                    >
                      <option value="">{t("studentEco.attendance.not_recorded")}</option>
                      {ATTENDANCE_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {t(`studentEco.attendance.${s}`)}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <Link
                    to="/calendar"
                    search={{ eventId: r.event_id } as never}
                    className="text-sm font-semibold text-primary hover:underline"
                  >
                    {t("studentEco.teacher.plans.classAttendance")}
                  </Link>
                )}
                {pub && (
                  <label className="flex items-center gap-2">
                    <Switch
                      checked={flagByEvent.get(r.event_id) ?? true}
                      onCheckedChange={(v) => showAtt.mutate({ eventId: r.event_id, value: v })}
                    />
                    <span className="text-muted-foreground">
                      {t("studentEco.teacher.plans.showAttendance")}
                    </span>
                  </label>
                )}
              </div>

              <div className="mt-3 space-y-2">
                {own.length > 0 && (
                  <ul className="flex flex-wrap gap-2">
                    {own.map((l) => {
                      const Icon =
                        l.kind === "library"
                          ? BookOpen
                          : l.kind === "activity"
                            ? ListChecks
                            : Gamepad2;
                      return (
                        <li
                          key={l.id}
                          className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-xs"
                        >
                          <Icon className="h-3.5 w-3.5" aria-hidden />
                          {linkTitle(l)}
                          <button
                            type="button"
                            aria-label={t("studentEco.teacher.plans.unlink")}
                            onClick={() => removeLink.mutate(l.id)}
                            className="rounded-full p-0.5 hover:bg-background"
                          >
                            <X className="h-3 w-3" aria-hidden />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {linking === r.event_id ? (
                  <LinkPicker
                    eventId={r.event_id}
                    existing={own}
                    library={(library.data ?? [])
                      .filter((x) => x.status !== "archived")
                      .map((x) => ({ id: x.id, title: x.title }))}
                    activities={(activities.data ?? []).map((x) => ({ id: x.id, title: x.title }))}
                    games={(games.data ?? []).map((x) => ({ id: x.id, title: x.title }))}
                    onDone={() => setLinking(null)}
                  />
                ) : (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="rounded-full"
                    onClick={() => setLinking(r.event_id)}
                  >
                    <Plus className="mr-1.5 h-4 w-4" aria-hidden />{" "}
                    {t("studentEco.teacher.plans.link")}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-muted-foreground">
        {t("studentEco.teacher.plans.visibilityHint")}
      </p>
      {editing && (
        <PublicationDialog
          event={
            {
              id: editing.event_id,
              date: editing.date ?? "",
              start_time: editing.start_time,
              end_time: null,
              student_id: editing.student_id,
              class_id: editing.class_id,
              event_type: null,
              title: null,
              student_name: subjectName,
              status: editing.status,
            } satisfies PortalLessonEvent
          }
          existing={pubByEvent.get(editing.event_id) ?? null}
          plan={{ content: editing.content, homework: editing.homework }}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            toast.success(t("studentPortal.common.saved"));
            void invalidate();
          }}
        />
      )}
    </>
  );
}

function LinkPicker({
  eventId,
  existing,
  library,
  activities,
  games,
  onDone,
}: {
  eventId: string;
  existing: LessonLink[];
  library: Array<{ id: string; title: string }>;
  activities: Array<{ id: string; title: string }>;
  games: Array<{ id: string; title: string }>;
  onDone: () => void;
}) {
  const { t } = usePortalText();
  const invalidate = useInvalidatePortal();
  const [kind, setKind] = useState<LessonLink["kind"]>("library");
  const [itemId, setItemId] = useState("");
  const taken = new Set(existing.map((l) => l.library_item_id ?? l.activity_id ?? l.game_id));
  const options = (kind === "library" ? library : kind === "activity" ? activities : games).filter(
    (o) => !taken.has(o.id),
  );
  const add = useMutation({
    mutationFn: () => teacherEcoApi.addLink(eventId, kind, itemId),
    onSuccess: () => {
      setItemId("");
      void invalidate();
    },
    onError: (e) => toast.error(t(`studentEco.errors.${ecoErrorKey(e)}`)),
  });
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl bg-muted/40 p-2">
      <select
        aria-label={t("studentEco.teacher.plans.linkKind")}
        value={kind}
        onChange={(e) => {
          setKind(e.target.value as LessonLink["kind"]);
          setItemId("");
        }}
        className="h-9 rounded-md border bg-background px-2 text-sm"
      >
        {(["library", "activity", "game"] as const).map((k) => (
          <option key={k} value={k}>
            {t(`studentEco.teacher.plans.kinds.${k}`)}
          </option>
        ))}
      </select>
      <select
        aria-label={t("studentEco.teacher.plans.linkItem")}
        value={itemId}
        onChange={(e) => setItemId(e.target.value)}
        className="h-9 min-w-[11.25rem] flex-1 rounded-md border bg-background px-2 text-sm"
      >
        <option value="">
          {options.length
            ? t("studentEco.teacher.plans.chooseItem")
            : t("studentEco.teacher.plans.noItems")}
        </option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.title}
          </option>
        ))}
      </select>
      <Button size="sm" disabled={!itemId || add.isPending} onClick={() => add.mutate()}>
        {t("studentEco.teacher.plans.add")}
      </Button>
      <Button size="sm" variant="ghost" onClick={onDone}>
        {t("studentPortal.common.close")}
      </Button>
    </div>
  );
}
