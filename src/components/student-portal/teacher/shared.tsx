import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/use-auth";
import {
  portalErrorKey,
  teacherPortalWrites,
  type RosterClass,
  type RosterStudent,
} from "@/lib/student-portal/api";
import { usePortalText } from "../use-student-portal";

export const teacherKeys = {
  all: (tid: string | undefined) => ["student-portal-teacher", tid] as const,
  roster: (tid: string | undefined) => ["student-portal-teacher", tid, "roster"] as const,
  accounts: (tid: string | undefined) => ["student-portal-teacher", tid, "accounts"] as const,
  lessons: (tid: string | undefined) => ["student-portal-teacher", tid, "lessons"] as const,
  publications: (tid: string | undefined) =>
    ["student-portal-teacher", tid, "publications"] as const,
  activities: (tid: string | undefined) => ["student-portal-teacher", tid, "activities"] as const,
  activity: (tid: string | undefined, id: string) =>
    ["student-portal-teacher", tid, "activity", id] as const,
  submissions: (tid: string | undefined, id: string) =>
    ["student-portal-teacher", tid, "submissions", id] as const,
  library: (tid: string | undefined) => ["student-portal-teacher", tid, "library"] as const,
};

export function useTeacherId() {
  return useAuth().user?.id;
}

export function useRoster() {
  const tid = useTeacherId();
  return useQuery({
    queryKey: teacherKeys.roster(tid),
    queryFn: teacherPortalWrites.roster,
    enabled: Boolean(tid),
    staleTime: 60_000,
  });
}

/** Toast de erro com mensagem estável (códigos das funções SQL). */
export function usePortalErrorToast() {
  const { t } = usePortalText();
  return (error: unknown) => toast.error(t(`studentPortal.errors.${portalErrorKey(error)}`));
}

export function useInvalidatePortal() {
  const tid = useTeacherId();
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: teacherKeys.all(tid) });
}

export type Target = { student_id: string | null; class_id: string | null };

/** Seleção de alunos e turmas como alvo de uma atividade ou material. */
export function TargetPicker({
  students,
  classes,
  value,
  onChange,
}: {
  students: RosterStudent[];
  classes: RosterClass[];
  value: Target[];
  onChange: (next: Target[]) => void;
}) {
  const { t } = usePortalText();
  const [filter, setFilter] = useState("");
  const has = (target: Target) =>
    value.some((v) => v.student_id === target.student_id && v.class_id === target.class_id);
  const toggle = (target: Target, on: boolean) =>
    onChange(
      on
        ? [...value, target]
        : value.filter(
            (v) => !(v.student_id === target.student_id && v.class_id === target.class_id),
          ),
    );
  const visible = students.filter((s) =>
    s.full_name.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  if (!students.length && !classes.length)
    return (
      <p className="text-sm text-muted-foreground">
        {t("studentPortal.teacher.activities.noTargets")}
      </p>
    );
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">
          {t("studentPortal.teacher.activities.classes")}
        </legend>
        <div className="max-h-48 space-y-1.5 overflow-y-auto rounded-xl border p-2">
          {classes.map((c) => {
            const target = { student_id: null, class_id: c.id };
            return (
              <Label
                key={c.id}
                className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 font-normal hover:bg-muted"
              >
                <Checkbox
                  checked={has(target)}
                  onCheckedChange={(v) => toggle(target, v === true)}
                />
                {c.name}
              </Label>
            );
          })}
        </div>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">
          {t("studentPortal.teacher.activities.students")}
        </legend>
        <input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={t("studentPortal.teacher.access.search")}
          aria-label={t("studentPortal.teacher.access.search")}
          className="h-9 w-full rounded-lg border px-3 text-sm"
        />
        <div className="max-h-48 space-y-1.5 overflow-y-auto rounded-xl border p-2">
          {visible.map((s) => {
            const target = { student_id: s.id, class_id: null };
            return (
              <Label
                key={s.id}
                className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 font-normal hover:bg-muted"
              >
                <Checkbox
                  checked={has(target)}
                  onCheckedChange={(v) => toggle(target, v === true)}
                />
                {s.full_name}
              </Label>
            );
          })}
        </div>
      </fieldset>
    </div>
  );
}
