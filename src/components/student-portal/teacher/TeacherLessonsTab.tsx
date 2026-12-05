import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Eye, EyeOff, Pencil } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import {
  teacherPortalApi,
  teacherPortalWrites,
  type LessonPublication,
  type PortalLessonEvent,
} from "@/lib/student-portal/api";
import { formatMaterials, parseMaterials, publicationPrefill } from "@/lib/student-portal/forms";
import { localToday, usePortalText } from "../use-student-portal";
import {
  teacherKeys,
  useInvalidatePortal,
  usePortalErrorToast,
  useRoster,
  useTeacherId,
} from "./shared";

function shiftDate(days: number) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return localToday(d);
}

export function TeacherLessonsTab() {
  const { t, fmtDate, fmtTime } = usePortalText();
  const tid = useTeacherId();
  const roster = useRoster();
  const lessons = useQuery({
    queryKey: teacherKeys.lessons(tid),
    queryFn: () => teacherPortalWrites.lessonsInRange(shiftDate(-60), shiftDate(30)),
    enabled: Boolean(tid),
  });
  const publications = useQuery({
    queryKey: teacherKeys.publications(tid),
    queryFn: teacherPortalApi.publications,
    enabled: Boolean(tid),
  });
  const invalidate = useInvalidatePortal();
  const onError = usePortalErrorToast();
  const [editing, setEditing] = useState<PortalLessonEvent | null>(null);
  const toggle = useMutation({
    mutationFn: ({ id, published }: { id: string; published: boolean }) =>
      teacherPortalWrites.setPublicationPublished(id, published),
    onSuccess: () => void invalidate(),
    onError,
  });

  if (lessons.isPending || publications.isPending || roster.isPending)
    return <Skeleton className="h-48 w-full rounded-2xl" />;
  if (lessons.isError || publications.isError)
    return <p className="text-sm text-muted-foreground">{t("studentPortal.common.loadError")}</p>;
  const pubByEvent = new Map((publications.data ?? []).map((p) => [p.event_id, p]));
  const classNames = new Map((roster.data?.classes ?? []).map((c) => [c.id, c.name]));
  const studentNames = new Map((roster.data?.students ?? []).map((s) => [s.id, s.full_name]));
  const events = lessons.data.events;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("studentPortal.teacher.lessons.intro")}</p>
      {events.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("studentPortal.teacher.lessons.empty")}</p>
      ) : (
        <ul className="divide-y rounded-2xl border bg-card">
          {events.map((e) => {
            const pub = pubByEvent.get(e.id);
            const who = e.class_id
              ? `${t("studentPortal.teacher.lessons.classLabel")}: ${classNames.get(e.class_id) ?? "—"}`
              : (studentNames.get(e.student_id ?? "") ??
                e.student_name ??
                t("studentPortal.teacher.lessons.individual"));
            return (
              <li key={e.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{pub?.title || e.title || who}</p>
                  <p className="text-xs text-muted-foreground">
                    {fmtDate(e.date, { weekday: "short", day: "2-digit", month: "short" })} ·{" "}
                    {fmtTime(e.start_time)} · {who}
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
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="rounded-full"
                    onClick={() => setEditing(e)}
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
                      disabled={toggle.isPending}
                      onClick={() => toggle.mutate({ id: pub.id, published: !pub.published })}
                      aria-label={t(
                        pub.published
                          ? "studentPortal.common.unpublish"
                          : "studentPortal.common.publish",
                      )}
                    >
                      {pub.published ? (
                        <EyeOff className="h-4 w-4" aria-hidden />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden />
                      )}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {editing && (
        <PublicationDialog
          event={editing}
          existing={pubByEvent.get(editing.id) ?? null}
          plan={lessons.data.plans.get(editing.id) ?? null}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            toast.success(t("studentPortal.common.saved"));
            void invalidate();
          }}
        />
      )}
    </div>
  );
}

export function PublicationDialog({
  event,
  existing,
  plan,
  onClose,
  onSaved,
}: {
  event: PortalLessonEvent;
  existing: LessonPublication | null;
  plan: { content: string | null; homework: string | null } | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = usePortalText();
  const onError = usePortalErrorToast();
  const prefill = existing ?? {
    ...publicationPrefill({
      plan,
      eventTitle: event.title,
      fallbackTitle: event.student_name || t("studentPortal.nav.lessons"),
    }),
    materials: [],
  };
  const [form, setForm] = useState({
    title: prefill.title,
    summary: prefill.summary ?? "",
    objectives: prefill.objectives ?? "",
    content_covered: prefill.content_covered ?? "",
    homework: prefill.homework ?? "",
    materials: formatMaterials(prefill.materials),
  });
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async (published: boolean) => {
      const materials = parseMaterials(form.materials);
      if (!materials.ok) throw new Error(materials.error);
      if (!form.title.trim()) throw new Error("titleRequired");
      await teacherPortalWrites.savePublication(event.id, existing?.id ?? null, {
        title: form.title.trim(),
        summary: form.summary.trim() || null,
        objectives: form.objectives.trim() || null,
        content_covered: form.content_covered.trim() || null,
        homework: form.homework.trim() || null,
        materials: materials.value,
        origin: existing?.origin ?? prefill.origin ?? "manual",
        published,
      });
    },
    onSuccess: onSaved,
    onError: (e) => {
      const key =
        e instanceof Error &&
        ["urlInvalid", "tooManyMaterials", "titleRequired"].includes(e.message)
          ? e.message
          : null;
      if (key) setError(t(`studentPortal.errors.${key}`));
      else onError(e);
    },
  });
  const field = (key: keyof typeof form, label: string, rows = 3) => (
    <div className="space-y-1.5">
      <Label htmlFor={`pub-${key}`}>{label}</Label>
      {key === "title" ? (
        <Input
          id={`pub-${key}`}
          value={form[key]}
          maxLength={200}
          onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        />
      ) : (
        <Textarea
          id={`pub-${key}`}
          rows={rows}
          value={form[key]}
          onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        />
      )}
    </div>
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("studentPortal.teacher.lessons.dialogTitle")}</DialogTitle>
          <DialogDescription>{t("studentPortal.teacher.lessons.privateNote")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {field("title", t("studentPortal.teacher.lessons.titleLabel"))}
          {field("summary", t("studentPortal.teacher.lessons.summary"), 2)}
          {field("objectives", t("studentPortal.teacher.lessons.objectives"))}
          {field("content_covered", t("studentPortal.teacher.lessons.content"), 4)}
          {field("homework", t("studentPortal.teacher.lessons.homework"))}
          {field("materials", t("studentPortal.teacher.lessons.materials"))}
          {error && (
            <p className="text-sm font-medium text-red-700" role="alert">
              {error}
            </p>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={save.isPending} onClick={() => save.mutate(false)}>
            {t("studentPortal.teacher.lessons.saveDraft")}
          </Button>
          <Button disabled={save.isPending} onClick={() => save.mutate(true)}>
            {t("studentPortal.teacher.lessons.saveAndPublish")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
