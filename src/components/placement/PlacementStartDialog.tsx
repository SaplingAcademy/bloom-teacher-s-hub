import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link2, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { useStudentsQuery } from "@/hooks/use-students-query";
import { cn } from "@/lib/utils";
import type { PlacementSkill, PlacementTemplate } from "@/lib/placement";
import { fetchTemplateDrillSkills, type ApplicationSummary } from "@/lib/placement-guided";

/**
 * Start (or resume) a guided placement: registered student, PUBLISHED template, skills among the
 * template's enabled sections that have translation drills, "Apply with the teacher" mode. The
 * database function re-checks everything (own student, published template, skills with drills).
 */
export function PlacementStartDialog({
  open, templates, applications, busy, onClose, onStart,
}: {
  open: boolean;
  templates: readonly PlacementTemplate[];
  applications: readonly ApplicationSummary[];
  busy: boolean;
  onClose: () => void;
  onStart: (input: { studentId: string; templateId: string; skills: PlacementSkill[] }) => void;
}) {
  const { t, lang } = useLanguage();
  const { user } = useAuth();
  const students = useStudentsQuery(open ? user?.id : undefined, lang === "en" ? "en" : "pt");
  const published = useMemo(() => templates.filter((tpl) => tpl.status === "published"), [templates]);
  const [studentId, setStudentId] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [skills, setSkills] = useState<PlacementSkill[]>([]);

  useEffect(() => { if (open) { setStudentId(""); setTemplateId(""); setSkills([]); } }, [open]);

  const drillSkills = useQuery({
    queryKey: ["placement-drill-skills", user?.id, templateId],
    enabled: open && Boolean(templateId),
    queryFn: () => fetchTemplateDrillSkills(templateId),
    retry: false,
  });
  // Preselect every skill that has drills when the template changes.
  useEffect(() => {
    if (drillSkills.data) setSkills(drillSkills.data.filter((s) => s.drills > 0).map((s) => s.skill));
  }, [drillSkills.data]);

  const open_ = applications.find((a) => a.status === "in_progress" && a.student_id === studentId && a.template_id === templateId);
  const studentList = (students.students ?? []).slice().sort((a, b) => a.name.localeCompare(b.name));
  const canStart = Boolean(studentId && templateId && (open_ || skills.length > 0)) && !busy;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" data-testid="placement-start-dialog">
        <DialogHeader>
          <DialogTitle>{t("placement.guided.startTitle")}</DialogTitle>
          <DialogDescription>{t("placement.guided.startSubtitle")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>{t("placement.guided.student")}</Label>
            <Select value={studentId} onValueChange={setStudentId}>
              <SelectTrigger data-testid="placement-start-student"><SelectValue placeholder={t("placement.guided.studentPlaceholder")} /></SelectTrigger>
              <SelectContent>
                {studentList.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
            {!students.isLoading && !students.error && studentList.length === 0 && <p className="text-xs text-muted-foreground">{t("placement.guided.noStudents")}</p>}
          </div>

          <div className="space-y-1.5">
            <Label>{t("placement.guided.template")}</Label>
            <Select value={templateId} onValueChange={setTemplateId}>
              <SelectTrigger data-testid="placement-start-template"><SelectValue placeholder={t("placement.guided.templatePlaceholder")} /></SelectTrigger>
              <SelectContent>
                {published.map((tpl) => <SelectItem key={tpl.id} value={tpl.id}>{tpl.title}</SelectItem>)}
              </SelectContent>
            </Select>
            {published.length === 0 && <p className="text-xs text-muted-foreground">{t("placement.guided.noPublished")}</p>}
          </div>

          {templateId && !open_ && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t("placement.guided.skills")}</legend>
              {drillSkills.isPending ? <p className="text-xs text-muted-foreground">{t("placement.loading")}</p> : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {(drillSkills.data ?? []).map((s) => {
                    const disabled = s.drills === 0;
                    const checked = skills.includes(s.skill);
                    return (
                      <label key={s.skill} data-start-skill={s.skill}
                        className={cn("flex items-center gap-2.5 rounded-lg border px-3 py-2 text-sm", disabled ? "border-border/60 text-muted-foreground" : "border-border cursor-pointer hover:border-primary/40")}>
                        <Checkbox checked={checked} disabled={disabled}
                          onCheckedChange={(v) => setSkills((cur) => (v === true ? [...cur, s.skill] : cur.filter((x) => x !== s.skill)))} />
                        <span className="min-w-0 flex-1 font-medium">{t(`placement.skills.${s.skill}`)}</span>
                        <span className="text-xs tabular-nums text-muted-foreground">
                          {disabled ? t("placement.guided.noDrillsShort") : (s.drills === 1 ? t("placement.guided.drillsOne") : t("placement.guided.drillsMany").replace("{n}", String(s.drills)))}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
              {drillSkills.isSuccess && drillSkills.data.every((s) => s.drills === 0) && (
                <p className="text-xs text-muted-foreground">{t("placement.guided.templateNoDrills")}</p>
              )}
            </fieldset>
          )}

          {open_ && (
            <p data-testid="placement-start-resume-note" className="rounded-lg bg-primary/[0.06] px-3 py-2 text-xs text-foreground">{t("placement.guided.resumeNote")}</p>
          )}

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t("placement.guided.mode")}</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              <div aria-checked="true" role="radio" className="flex items-start gap-2.5 rounded-lg border border-primary bg-primary/[0.05] px-3 py-2">
                <UserRound className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <span><span className="block text-sm font-medium">{t("placement.guided.modeGuided")}</span>
                  <span className="block text-xs text-muted-foreground">{t("placement.guided.modeGuidedHint")}</span></span>
              </div>
              <div aria-checked="false" aria-disabled="true" role="radio" className="flex items-start gap-2.5 rounded-lg border border-dashed border-border px-3 py-2 text-muted-foreground">
                <Link2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span><span className="block text-sm font-medium">{t("placement.guided.modeLink")}</span>
                  <span className="block text-xs">{t("placement.guided.soon")}</span></span>
              </div>
            </div>
          </fieldset>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onClick={onClose} disabled={busy}>{t("placement.cancel")}</Button>
            <Button disabled={!canStart} data-testid="placement-start-submit"
              onClick={() => onStart({ studentId, templateId, skills })}>
              {busy ? t("placement.guided.starting") : open_ ? t("placement.guided.resume") : t("placement.guided.start")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
