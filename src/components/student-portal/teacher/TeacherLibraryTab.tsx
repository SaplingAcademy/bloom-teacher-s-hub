import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  AGE_RANGES,
  CEFR_LEVELS,
  LIBRARY_CATEGORIES,
  SKILLS,
  teacherPortalApi,
  teacherPortalWrites,
  type TeacherLibraryItem,
} from "@/lib/student-portal/api";
import { isSafeUrl } from "@/lib/student-portal/forms";
import { usePortalText } from "../use-student-portal";
import {
  TargetPicker,
  teacherKeys,
  useInvalidatePortal,
  usePortalErrorToast,
  useRoster,
  useTeacherId,
  type Target,
} from "./shared";

const NONE = "__none";
type Draft = Omit<TeacherLibraryItem, "id">;
const emptyDraft = (): Draft => ({
  title: "",
  description: null,
  category: "reading",
  content_type: "link",
  url: "",
  body_text: null,
  cefr_level: null,
  age_range: null,
  skills: [],
  topic: null,
  language: null,
  status: "draft",
  audience: "assigned",
  cover_image_url: null,
  resource_type: "link",
  estimated_minutes: null,
  collection: null,
});

export function TeacherLibraryTab() {
  const { t } = usePortalText();
  const tid = useTeacherId();
  const library = useQuery({
    queryKey: teacherKeys.library(tid),
    queryFn: teacherPortalApi.library,
    enabled: Boolean(tid),
  });
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  if (library.isPending) return <Skeleton className="h-48 w-full rounded-2xl" />;
  if (library.isError)
    return <p className="text-sm text-muted-foreground">{t("studentPortal.common.loadError")}</p>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{t("studentPortal.teacher.library.intro")}</p>
        <Button
          className="rounded-full"
          onClick={() => setEditing({ id: null, draft: emptyDraft() })}
        >
          <Plus className="mr-1.5 h-4 w-4" aria-hidden />
          {t("studentPortal.teacher.library.new")}
        </Button>
      </div>
      {library.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("studentPortal.teacher.library.empty")}</p>
      ) : (
        <ul className="divide-y rounded-2xl border bg-card">
          {library.data.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className="flex w-full flex-col gap-1 p-4 text-left hover:bg-muted/40 sm:flex-row sm:items-center"
                onClick={() => {
                  const { id, ...draft } = item;
                  setEditing({ id, draft });
                }}
              >
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{item.title}</span>
                  <span className="text-xs text-muted-foreground">
                    {item.collection ? `${item.collection} · ` : ""}
                    {t(`studentPortal.library.categories.${item.category}`)}
                    {item.cefr_level ? ` · ${item.cefr_level}` : ""} ·{" "}
                    {t(`studentPortal.teacher.library.audience.${item.audience}`)}
                  </span>
                </span>
                <span
                  className={`w-fit rounded-full px-2 py-0.5 text-xs font-semibold ${item.status === "published" ? "bg-emerald-100 text-emerald-900" : "bg-muted text-muted-foreground"}`}
                >
                  {t(`studentPortal.teacher.library.status.${item.status}`)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <LibraryDialog id={editing.id} initial={editing.draft} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}

function LibraryDialog({
  id,
  initial,
  onClose,
}: {
  id: string | null;
  initial: Draft;
  onClose: () => void;
}) {
  const { t } = usePortalText();
  const roster = useRoster();
  const invalidate = useInvalidatePortal();
  const onError = usePortalErrorToast();
  const [draft, setDraft] = useState<Draft>(initial);
  const [targets, setTargets] = useState<Target[]>([]);
  const [error, setError] = useState<string | null>(null);
  const assignments = useQuery({
    queryKey: ["student-portal-library-assign", id],
    queryFn: () => teacherPortalWrites.libraryAssignments(id!),
    enabled: Boolean(id),
  });
  useEffect(() => {
    if (assignments.data)
      setTargets(assignments.data.map((a) => ({ student_id: a.student_id, class_id: a.class_id })));
  }, [assignments.data]);

  const save = useMutation({
    mutationFn: async (status: Draft["status"]) => {
      if (!draft.title.trim()) throw new Error("form:titleRequired");
      if (draft.content_type === "link" && !isSafeUrl(draft.url))
        throw new Error("form:urlInvalid");
      if (draft.cover_image_url?.trim() && !isSafeUrl(draft.cover_image_url.trim()))
        throw new Error("form:urlInvalid");
      const minutes = draft.estimated_minutes ? Math.round(Number(draft.estimated_minutes)) : null;
      const values: Draft = {
        ...draft,
        status,
        title: draft.title.trim(),
        url: draft.content_type === "link" ? draft.url!.trim() : null,
        body_text: draft.content_type === "text" ? draft.body_text?.trim() || null : null,
        description: draft.description?.trim() || null,
        topic: draft.topic?.trim() || null,
        language: draft.language?.trim() || null,
        cover_image_url: draft.cover_image_url?.trim() || null,
        collection: draft.collection?.trim() || null,
        estimated_minutes: minutes && minutes >= 1 && minutes <= 600 ? minutes : null,
        resource_type:
          draft.content_type === "text"
            ? "text"
            : draft.resource_type === "text"
              ? "link"
              : draft.resource_type,
      };
      const itemId = await teacherPortalWrites.saveLibraryItem(id, values);
      await teacherPortalWrites.syncAssignments(
        "student_library_assignments",
        "item_id",
        itemId,
        assignments.data ?? [],
        targets,
      );
    },
    onSuccess: () => {
      toast.success(t("studentPortal.common.saved"));
      void invalidate();
      onClose();
    },
    onError: (e) =>
      e instanceof Error && e.message.startsWith("form:")
        ? setError(t(`studentPortal.errors.${e.message.slice(5)}`))
        : onError(e),
  });
  const remove = useMutation({
    mutationFn: () => teacherPortalWrites.deleteLibraryItem(id!),
    onSuccess: () => {
      void invalidate();
      onClose();
    },
    onError,
  });
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const selectField = (
    key: "category" | "cefr_level" | "age_range",
    label: string,
    options: readonly string[],
    render: (v: string) => string,
    optional: boolean,
  ) => (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <Select
        value={(draft[key] as string | null) ?? NONE}
        onValueChange={(v) => set(key, (v === NONE ? null : v) as never)}
      >
        <SelectTrigger aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {optional && (
            <SelectItem value={NONE}>{t("studentPortal.teacher.library.none")}</SelectItem>
          )}
          {options.map((o) => (
            <SelectItem key={o} value={o}>
              {render(o)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("studentPortal.teacher.library.dialogTitle")}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="lib-title">{t("studentPortal.teacher.library.titleLabel")}</Label>
            <Input
              id="lib-title"
              maxLength={200}
              value={draft.title}
              onChange={(e) => set("title", e.target.value)}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="lib-desc">{t("studentPortal.teacher.library.description")}</Label>
            <Textarea
              id="lib-desc"
              rows={2}
              value={draft.description ?? ""}
              onChange={(e) => set("description", e.target.value)}
            />
          </div>
          {selectField(
            "category",
            t("studentPortal.teacher.library.category"),
            LIBRARY_CATEGORIES,
            (v) => t(`studentPortal.library.categories.${v}`),
            false,
          )}
          <div className="space-y-1.5">
            <Label>
              {t("studentPortal.teacher.library.contentType.link")} /{" "}
              {t("studentPortal.teacher.library.contentType.text")}
            </Label>
            <div className="flex gap-2">
              {(["link", "text"] as const).map((c) => (
                <Button
                  key={c}
                  type="button"
                  size="sm"
                  variant={draft.content_type === c ? "default" : "outline"}
                  aria-pressed={draft.content_type === c}
                  onClick={() => set("content_type", c)}
                >
                  {t(`studentPortal.teacher.library.contentType.${c}`)}
                </Button>
              ))}
            </div>
          </div>
          {draft.content_type === "link" ? (
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="lib-url">{t("studentPortal.teacher.library.url")}</Label>
              <Input
                id="lib-url"
                type="url"
                value={draft.url ?? ""}
                onChange={(e) => set("url", e.target.value)}
              />
            </div>
          ) : (
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="lib-body">{t("studentPortal.teacher.library.body")}</Label>
              <Textarea
                id="lib-body"
                rows={6}
                maxLength={20000}
                value={draft.body_text ?? ""}
                onChange={(e) => set("body_text", e.target.value)}
              />
            </div>
          )}
          {selectField(
            "cefr_level",
            t("studentPortal.teacher.library.level"),
            CEFR_LEVELS,
            (v) => v,
            true,
          )}
          {selectField(
            "age_range",
            t("studentPortal.teacher.library.age"),
            AGE_RANGES,
            (v) => t(`studentPortal.library.ages.${v}`),
            true,
          )}
          <div className="space-y-1.5">
            <Label htmlFor="lib-topic">{t("studentPortal.teacher.library.topic")}</Label>
            <Input
              id="lib-topic"
              maxLength={120}
              value={draft.topic ?? ""}
              onChange={(e) => set("topic", e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lib-lang">{t("studentPortal.teacher.library.language")}</Label>
            <Input
              id="lib-lang"
              maxLength={60}
              value={draft.language ?? ""}
              onChange={(e) => set("language", e.target.value)}
            />
          </div>
          {draft.content_type === "link" && (
            <div className="space-y-1.5">
              <Label>{t("studentEco.teacher.library.resourceType")}</Label>
              <Select
                value={draft.resource_type}
                onValueChange={(v) => set("resource_type", v as Draft["resource_type"])}
              >
                <SelectTrigger aria-label={t("studentEco.teacher.library.resourceType")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(["link", "video", "audio", "study_guide", "game_link"] as const).map((r) => (
                    <SelectItem key={r} value={r}>
                      {t(`studentEco.library.resourceTypes.${r}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="lib-minutes">{t("studentEco.teacher.library.minutes")}</Label>
            <Input
              id="lib-minutes"
              type="number"
              min={1}
              max={600}
              value={draft.estimated_minutes ?? ""}
              onChange={(e) =>
                set("estimated_minutes", e.target.value ? Number(e.target.value) : null)
              }
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lib-collection">{t("studentEco.teacher.library.collection")}</Label>
            <Input
              id="lib-collection"
              maxLength={120}
              value={draft.collection ?? ""}
              onChange={(e) => set("collection", e.target.value)}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="lib-cover">{t("studentEco.teacher.library.cover")}</Label>
            <Input
              id="lib-cover"
              type="url"
              placeholder="https://"
              value={draft.cover_image_url ?? ""}
              onChange={(e) => set("cover_image_url", e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              {t("studentEco.teacher.library.copyright")}
            </p>
          </div>
          <fieldset className="space-y-2 sm:col-span-2">
            <legend className="text-sm font-medium">
              {t("studentPortal.teacher.library.skills")}
            </legend>
            <div className="flex flex-wrap gap-3">
              {SKILLS.map((s) => (
                <Label key={s} className="flex items-center gap-2 font-normal">
                  <Checkbox
                    checked={draft.skills.includes(s)}
                    onCheckedChange={(v) =>
                      set(
                        "skills",
                        v === true ? [...draft.skills, s] : draft.skills.filter((x) => x !== s),
                      )
                    }
                  />
                  {t(`studentPortal.library.skills.${s}`)}
                </Label>
              ))}
            </div>
          </fieldset>
          <fieldset className="space-y-2 sm:col-span-2">
            <legend className="text-sm font-medium">
              {t("studentPortal.teacher.library.audienceLabel")}
            </legend>
            <div className="flex flex-wrap gap-2">
              {(["assigned", "all_my_students"] as const).map((a) => (
                <Button
                  key={a}
                  type="button"
                  size="sm"
                  variant={draft.audience === a ? "default" : "outline"}
                  aria-pressed={draft.audience === a}
                  onClick={() => set("audience", a)}
                >
                  {t(`studentPortal.teacher.library.audience.${a}`)}
                </Button>
              ))}
            </div>
            {draft.audience === "assigned" && !roster.isPending && (
              <TargetPicker
                students={roster.data?.students ?? []}
                classes={roster.data?.classes ?? []}
                value={targets}
                onChange={setTargets}
              />
            )}
          </fieldset>
          {error && (
            <p className="text-sm font-medium text-red-700 sm:col-span-2" role="alert">
              {error}
            </p>
          )}
        </div>
        <DialogFooter className="flex-wrap gap-2">
          {id && (
            <Button
              variant="ghost"
              className="mr-auto text-red-700"
              disabled={remove.isPending}
              onClick={() => {
                if (window.confirm(t("studentPortal.common.delete") + "?")) remove.mutate();
              }}
            >
              <Trash2 className="mr-1.5 h-4 w-4" aria-hidden />
              {t("studentPortal.common.delete")}
            </Button>
          )}
          {draft.status === "published" && (
            <Button
              variant="outline"
              disabled={save.isPending}
              onClick={() => save.mutate("archived")}
            >
              {t("studentPortal.teacher.library.archive")}
            </Button>
          )}
          <Button
            variant="outline"
            disabled={save.isPending}
            onClick={() => save.mutate(draft.status === "published" ? "published" : "draft")}
          >
            {t("studentPortal.common.save")}
          </Button>
          {draft.status !== "published" && (
            <Button disabled={save.isPending} onClick={() => save.mutate("published")}>
              {t("studentPortal.teacher.library.publish")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
