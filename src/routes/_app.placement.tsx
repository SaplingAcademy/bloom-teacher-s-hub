import { useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ClipboardCheck, Copy, MoreHorizontal, Play, Plus, Sparkles } from "lucide-react";
import { PageHeader } from "@/components/bloom/PageHeader";
import { InfoTooltip } from "@/components/bloom/InfoTooltip";
import { PremiumBenefitsDialog } from "@/components/bloom/PremiumGate";
import { PlacementStartDialog } from "@/components/placement/PlacementStartDialog";
import { PlacementTemplateForm } from "@/components/placement/PlacementTemplateForm";
import { PlacementConfirm, PlacementStatusBadge, PlacementUnavailable, placementErrorMessage } from "@/components/placement/PlacementShared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { useFeatureAccess, usePlan } from "@/hooks/use-plan";
import {
  PLACEMENT_NOT_DEPLOYED, createPlacementTemplate, deletePlacementTemplate, duplicatePlacementTemplate, fetchPlacementSkillCounts,
  fetchPlacementTemplates, setPlacementTemplateStatus, splitTemplates, templateActions, type PlacementSkill, type PlacementTemplate,
} from "@/lib/placement";
import { PLACEMENT_GUIDED_NOT_DEPLOYED, fetchApplications, guidedErrorKind, startGuidedApplication, type ApplicationSummary } from "@/lib/placement-guided";
import { useStudentsQuery } from "@/hooks/use-students-query";

export const Route = createFileRoute("/_app/placement")({
  head: () => ({ meta: [{ title: "Placement · Bloom" }, { name: "description", content: "English placement tests by skill." }] }),
  component: PlacementPage,
});

export const placementListKey = (userId: string | undefined) => ["placement-templates", userId] as const;

function PlacementPage() {
  const { t } = useLanguage();
  const access = useFeatureAccess("placement");
  const { user } = useAuth();
  const [premiumOpen, setPremiumOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  // Same cache as the lists: the button only appears once the placements really loaded.
  const loaded = useQuery({ queryKey: placementListKey(user?.id), enabled: Boolean(user?.id) && access.allowed, queryFn: fetchPlacementTemplates, retry: false });

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        title={t("placement.title")}
        titleAddon={<InfoTooltip label={t("placement.title")} text={t("placement.info")} className="text-muted-foreground" />}
        actions={access.allowed && loaded.isSuccess ? (
          <Button onClick={() => setCreateOpen(true)} className="gap-1.5" data-testid="placement-new">
            <Plus className="h-4 w-4" /> {t("placement.new")}
          </Button>
        ) : undefined}
      />
      {access.isLoading ? (
        <PlacementListSkeleton />
      ) : !access.allowed ? (
        // The database also refuses every placement read/write without Pro (RLS); this is only the explanation.
        <section data-testid="placement-pro-gate" className="mx-auto max-w-lg rounded-2xl border border-border bg-card p-8 text-center shadow-sm">
          <Sparkles className="mx-auto h-8 w-8 text-primary" aria-hidden="true" />
          <h2 className="mt-3 font-display text-lg font-bold">{t("placement.proTitle")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("placement.proBody")}</p>
          <Button className="mt-5" onClick={() => setPremiumOpen(true)}>{t("placement.proCta")}</Button>
          <PremiumBenefitsDialog open={premiumOpen} onOpenChange={setPremiumOpen} />
        </section>
      ) : (
        <PlacementLists createOpen={createOpen} setCreateOpen={setCreateOpen} />
      )}
    </div>
  );
}

function PlacementListSkeleton() {
  return (
    <div role="status" aria-busy="true" className="space-y-3">
      <Skeleton className="h-6 w-48" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 min-[1800px]:grid-cols-4">
        {[0, 1, 2].map((i) => <Skeleton key={i} className="h-32 rounded-2xl" />)}
      </div>
    </div>
  );
}

function PlacementLists({ createOpen, setCreateOpen }: { createOpen: boolean; setCreateOpen: (open: boolean) => void }) {
  const { t } = useLanguage();
  const { user } = useAuth();
  const { isSuperAdmin } = usePlan();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const key = placementListKey(user?.id);
  const templates = useQuery({ queryKey: key, enabled: Boolean(user?.id), queryFn: fetchPlacementTemplates, retry: false });
  const counts = useQuery({ queryKey: [...key, "skill-counts"], enabled: templates.isSuccess, queryFn: fetchPlacementSkillCounts, retry: false });
  const [confirm, setConfirm] = useState<{ kind: "delete"; template: PlacementTemplate } | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const onError = (error: unknown) => toast.error(placementErrorMessage(error, t));

  const create = useMutation({
    mutationFn: createPlacementTemplate,
    onSuccess: async (id) => { setCreateOpen(false); await refresh(); void navigate({ to: "/placement/$templateId", params: { templateId: id } }); },
    onError,
  });
  const duplicate = useMutation({
    mutationFn: (template: PlacementTemplate) => duplicatePlacementTemplate(template.id, user!.id, t("placement.copySuffix")),
    onSuccess: async (id) => { toast.success(t("placement.duplicated")); await refresh(); void navigate({ to: "/placement/$templateId", params: { templateId: id } }); },
    onError,
  });
  const status = useMutation({
    mutationFn: ({ id, next }: { id: string; next: "published" | "archived" }) => setPlacementTemplateStatus(id, next),
    onSuccess: async (_d, v) => { toast.success(t(v.next === "archived" ? "placement.archived" : "placement.published")); await refresh(); },
    onError,
  });
  const remove = useMutation({
    mutationFn: (id: string) => deletePlacementTemplate(id),
    onSuccess: async () => { setConfirm(null); toast.success(t("placement.deleted")); await refresh(); },
    onError,
  });

  if (templates.isPending) return <PlacementListSkeleton />;
  if (templates.isError) {
    if ((templates.error as Error).message === PLACEMENT_NOT_DEPLOYED) return <PlacementUnavailable />;
    return (
      <div role="alert" className="rounded-2xl border border-border bg-card p-8 text-center space-y-3">
        <p className="text-sm text-muted-foreground">{t("placement.loadError")}</p>
        <Button variant="outline" size="sm" onClick={() => void templates.refetch()}>{t("placement.retry")}</Button>
      </div>
    );
  }

  const { system, mine } = splitTemplates(templates.data);
  const allTemplates = templates.data;
  const busy = duplicate.isPending || status.isPending || remove.isPending;
  const card = (template: PlacementTemplate) => (
    <TemplateCard key={template.id} template={template} skills={counts.data?.[template.id]} busy={busy}
      actions={templateActions(template, { ownerId: user?.id ?? null, isSuperAdmin })}
      onDuplicate={() => duplicate.mutate(template)}
      onPublish={() => navigate({ to: "/placement/$templateId", params: { templateId: template.id } })}
      onArchive={() => status.mutate({ id: template.id, next: "archived" })}
      onRepublish={() => status.mutate({ id: template.id, next: "published" })}
      onDelete={() => setConfirm({ kind: "delete", template })}
      ownVersion={template.teacher_id === user?.id} />
  );

  return (
    <>
      <PlacementApplications templates={allTemplates} />

      <section aria-labelledby="placement-bloom" data-testid="placement-bloom" className="space-y-3">
        <div>
          <h2 id="placement-bloom" className="font-display text-base font-bold">{t("placement.bloomTemplates")}</h2>
          <p className="text-xs text-muted-foreground">{t("placement.bloomTemplatesHint")}</p>
        </div>
        {system.length === 0
          ? <p className="rounded-2xl border border-dashed border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">{t("placement.emptyBloom")}</p>
          : <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 min-[1800px]:grid-cols-4">{system.map(card)}</div>}
      </section>

      <section aria-labelledby="placement-mine" data-testid="placement-mine" className="space-y-3">
        <h2 id="placement-mine" className="font-display text-base font-bold">{t("placement.myTemplates")}</h2>
        {mine.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-card px-4 py-8 text-center">
            <ClipboardCheck className="mx-auto h-7 w-7 text-primary" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium">{t("placement.emptyMine")}</p>
            <p className="text-xs text-muted-foreground">{t("placement.emptyMineHint")}</p>
          </div>
        ) : <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 min-[1800px]:grid-cols-4">{mine.map(card)}</div>}
      </section>

      <Dialog open={createOpen} onOpenChange={(open) => { if (!create.isPending) setCreateOpen(open); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("placement.form.createTitle")}</DialogTitle>
            <DialogDescription className="sr-only">{t("placement.info")}</DialogDescription>
          </DialogHeader>
          <PlacementTemplateForm
            initial={{ title: "", description: "", skills: [], timing: "none", testMinutes: null }}
            submitLabel={t("placement.form.saveDraft")} busy={create.isPending}
            onSubmit={(value) => create.mutate(value)} onCancel={() => setCreateOpen(false)} />
        </DialogContent>
      </Dialog>

      <PlacementConfirm open={confirm?.kind === "delete"} title={t("placement.confirmDeleteTitle")} body={t("placement.confirmDeleteBody")}
        destructive busy={remove.isPending} onCancel={() => setConfirm(null)}
        onConfirm={() => confirm && remove.mutate(confirm.template.id)} />
    </>
  );
}

function TemplateCard({
  template, skills, actions, busy, ownVersion, onDuplicate, onPublish, onArchive, onRepublish, onDelete,
}: {
  template: PlacementTemplate;
  skills: number | undefined;
  actions: ReturnType<typeof templateActions>;
  busy: boolean;
  ownVersion: boolean;
  onDuplicate: () => void;
  onPublish: () => void;
  onArchive: () => void;
  onRepublish: () => void;
  onDelete: () => void;
}) {
  const { t } = useLanguage();
  const hasMenu = actions.publish || actions.archive || actions.republish || actions.remove;
  return (
    <article data-placement-template={template.id} data-status={template.status}
      className="flex min-w-0 flex-col rounded-2xl border border-border bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate font-display text-sm font-bold" title={template.title}>{template.title}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {skills === undefined ? " " : skills === 1 ? t("placement.skillsCountOne") : t("placement.skillsCount").replace("{n}", String(skills))}
            {" · "}{t("placement.version").replace("{n}", String(template.version))}
          </p>
        </div>
        <PlacementStatusBadge status={template.status} />
      </div>
      {template.description && <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">{template.description}</p>}
      <div className="mt-auto flex items-center gap-1.5 pt-3">
        <Button asChild size="sm" variant={actions.edit ? "default" : "outline"} className="h-8 text-xs">
          <Link to="/placement/$templateId" params={{ templateId: template.id }}>
            {actions.edit ? t("placement.actions.edit") : t("placement.actions.view")}
          </Link>
        </Button>
        {actions.duplicate && template.status !== "draft" && (
          <Button size="sm" variant="ghost" className="h-8 gap-1 text-xs" disabled={busy} onClick={onDuplicate}>
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            {ownVersion ? t("placement.actions.newVersion") : t("placement.actions.duplicate")}
          </Button>
        )}
        {hasMenu && (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button size="icon" variant="ghost" className="ml-auto h-8 w-8" aria-label={t("placement.actions.more")} disabled={busy}>
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {actions.publish && <DropdownMenuItem onSelect={onPublish}>{t("placement.actions.publish")}</DropdownMenuItem>}
              {actions.archive && <DropdownMenuItem onSelect={onArchive}>{t("placement.actions.archive")}</DropdownMenuItem>}
              {actions.republish && <DropdownMenuItem onSelect={onRepublish}>{t("placement.actions.republish")}</DropdownMenuItem>}
              {actions.remove && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={onDelete}>{t("placement.actions.delete")}</DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </article>
  );
}

export const placementApplicationsKey = (userId: string | undefined) => ["placement-applications", userId] as const;

/**
 * Guided applications: start/resume ("Aplicar nivelamento") and the list to resume or review.
 * Hidden while the guided-mode migration is not applied (the rest of Placement keeps working).
 */
function PlacementApplications({ templates }: { templates: readonly PlacementTemplate[] }) {
  const { t, lang } = useLanguage();
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [startOpen, setStartOpen] = useState(false);
  const apps = useQuery({ queryKey: placementApplicationsKey(user?.id), enabled: Boolean(user?.id), queryFn: fetchApplications, retry: false });
  const students = useStudentsQuery(user?.id, lang === "en" ? "en" : "pt");
  const names = new Map((students.students ?? []).map((s) => [s.id, s.name]));
  const start = useMutation({
    mutationFn: (input: { studentId: string; templateId: string; skills: PlacementSkill[] }) => startGuidedApplication(input.studentId, input.templateId, input.skills),
    onSuccess: async (result) => {
      setStartOpen(false);
      if (result.resumed) toast.success(t("placement.guided.resumed"));
      await queryClient.invalidateQueries({ queryKey: placementApplicationsKey(user?.id) });
      void navigate({ to: "/placement/applications/$applicationId", params: { applicationId: result.application_id } });
    },
    onError: (error) => {
      console.error("[placement-guided] Start failed:", error);
      const kind = guidedErrorKind(error);
      toast.error(t(kind === "noDrills" ? "placement.guided.templateNoDrills" : kind === "notPublished" ? "placement.guided.noPublished"
        : kind === "notDeployed" ? "placement.guided.notDeployedBody" : "placement.actionError"));
    },
  });

  if (apps.isError && (apps.error as Error).message === PLACEMENT_GUIDED_NOT_DEPLOYED) return null;
  const list = apps.data ?? [];
  const ordered = [...list].sort((a, b) => Number(b.status === "in_progress") - Number(a.status === "in_progress"));
  const fmt = (iso: string) => new Date(iso).toLocaleDateString(lang === "en" ? "en-US" : "pt-BR", { day: "2-digit", month: "short" });

  return (
    <section aria-labelledby="placement-applications" data-testid="placement-applications" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="placement-applications" className="font-display text-base font-bold">{t("placement.guided.applications")}</h2>
          <p className="text-xs text-muted-foreground">{t("placement.guided.applicationsHint")}</p>
        </div>
        <Button size="sm" className="gap-1.5" onClick={() => setStartOpen(true)} disabled={!apps.isSuccess} data-testid="placement-apply">
          <Play className="h-3.5 w-3.5" aria-hidden="true" /> {t("placement.guided.apply")}
        </Button>
      </div>
      {apps.isPending ? <Skeleton className="h-16 w-full rounded-2xl" /> : apps.isError ? (
        <div role="alert" className="flex items-center justify-between gap-2 rounded-2xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
          {t("placement.guided.loadError")}
          <Button variant="outline" size="sm" onClick={() => void apps.refetch()}>{t("placement.retry")}</Button>
        </div>
      ) : ordered.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border bg-card px-4 py-5 text-center text-sm text-muted-foreground">{t("placement.guided.emptyApplications")}</p>
      ) : (
        <ul className="divide-y divide-border/70 overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          {ordered.slice(0, 20).map((a: ApplicationSummary & { responses: number }) => (
            <li key={a.id} data-application={a.id} data-status={a.status} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{names.get(a.student_id) ?? t("placement.guided.student")}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {a.template_title} · {fmt(a.started_at)} · {a.responses === 1 ? t("placement.guided.answeredOne") : t("placement.guided.answeredMany").replace("{n}", String(a.responses))}
                </p>
              </div>
              <span className={`rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold ${a.status === "in_progress" ? "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300" : a.status === "completed" ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}>
                {t(`placement.guided.status.${a.status}`)}
              </span>
              <Button asChild size="sm" variant={a.status === "in_progress" ? "default" : "outline"} className="h-8 text-xs">
                <Link to="/placement/applications/$applicationId" params={{ applicationId: a.id }}>
                  {a.status === "in_progress" ? t("placement.guided.resume") : t("placement.guided.view")}
                </Link>
              </Button>
            </li>
          ))}
        </ul>
      )}
      <PlacementStartDialog open={startOpen} templates={templates} applications={list} busy={start.isPending}
        onClose={() => setStartOpen(false)} onStart={(input) => start.mutate(input)} />
    </section>
  );
}
