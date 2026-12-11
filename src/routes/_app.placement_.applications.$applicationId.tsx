import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, ArrowRight, Check, CircleSlash, ListChecks, Lock, MessageSquarePlus, Sparkles, TriangleAlert, X } from "lucide-react";
import { PlacementConfirm, PlacementUnavailable } from "@/components/placement/PlacementShared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { useFeatureAccess } from "@/hooks/use-plan";
import { useStudentsQuery } from "@/hooks/use-students-query";
import { cn } from "@/lib/utils";
import {
  PLACEMENT_GUIDED_NOT_DEPLOYED, errorsPayload, fetchApplication, finishGuidedApplication, guidedErrorKind, itemTopic, outcomeFromSpans,
  recordGuidedResponse, referenceSegments, remainingItems, spansFromSelection, suggestNextItem, tokenizeReference,
  type ApplicationResponse, type ResponseOutcome, type SnapshotItem, type SuggestionReason,
} from "@/lib/placement-guided";

export const Route = createFileRoute("/_app/placement_/applications/$applicationId")({
  head: () => ({ meta: [{ title: "Placement · Bloom" }] }),
  component: GuidedApplicationPage,
});

function GuidedApplicationPage() {
  const { applicationId } = Route.useParams();
  const { t } = useLanguage();
  const access = useFeatureAccess("placement");
  return (
    <div className="space-y-4 pb-12">
      <Link to="/placement" className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {t("placement.editor.back")}
      </Link>
      {access.isLoading ? <GuidedSkeleton /> : !access.allowed ? (
        <p data-testid="placement-pro-gate" className="rounded-2xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">{t("placement.proTitle")}</p>
      ) : <GuidedApplication applicationId={applicationId} />}
    </div>
  );
}

function GuidedSkeleton() {
  return (
    <div role="status" aria-busy="true" className="space-y-3">
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-64 w-full rounded-2xl" />
    </div>
  );
}

type Current = { item: SnapshotItem; source: "suggested" | "manual"; reason: SuggestionReason | null };

function GuidedApplication({ applicationId }: { applicationId: string }) {
  const { t, lang } = useLanguage();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const key = ["placement-application", user?.id, applicationId] as const;
  const detail = useQuery({ queryKey: key, enabled: Boolean(user?.id), queryFn: () => fetchApplication(applicationId), retry: false });
  const students = useStudentsQuery(user?.id, lang === "en" ? "en" : "pt");

  const [manual, setManual] = useState<SnapshotItem | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [produced, setProduced] = useState<Record<number, string>>({});
  const [spoken, setSpoken] = useState("");
  const [note, setNote] = useState("");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [chooserOpen, setChooserOpen] = useState(false);
  const [confirm, setConfirm] = useState<null | "completed" | "cancelled">(null);

  const application = detail.data?.application;
  const responses = detail.data?.responses ?? [];
  const suggestion = useMemo(() => (application ? suggestNextItem(application.snapshot, responses) : null), [application, responses]);
  const answeredIds = useMemo(() => new Set(responses.map((r) => r.item_id)), [responses]);
  const current: Current | null = manual && !answeredIds.has(manual.id)
    ? { item: manual, source: "manual", reason: null }
    : suggestion ? { item: suggestion.item, source: "suggested", reason: suggestion.reason } : null;
  const reference = String(current?.item.answer_key?.reference ?? "");
  const tokens = useMemo(() => tokenizeReference(reference), [reference]);
  const spans = useMemo(() => spansFromSelection(reference, tokens, selected), [reference, tokens, selected]);

  const reset = () => { setSelected(new Set()); setProduced({}); setSpoken(""); setNote(""); setDetailsOpen(false); };
  // A new question always starts clean.
  useEffect(reset, [current?.item.id]);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: key });
    await queryClient.invalidateQueries({ queryKey: ["placement-applications", user?.id] });
  };
  const onError = (error: unknown) => {
    console.error("[placement-guided] Action failed:", error);
    const kind = guidedErrorKind(error);
    toast.error(t(kind === "closed" ? "placement.guided.closedError" : kind === "duplicate" ? "placement.guided.duplicateError"
      : kind === "notDeployed" ? "placement.guided.notDeployedBody" : "placement.guided.saveError"));
    if (kind === "closed" || kind === "duplicate") void refresh();
  };
  const record = useMutation({
    mutationFn: (outcome: ResponseOutcome) => recordGuidedResponse({
      applicationId, itemId: current!.item.id, outcome, errors: outcome === "with_errors" ? errorsPayload(spans, produced) : [],
      spokenText: spoken, note, source: current!.source,
    }),
    onSuccess: async () => { setManual(null); reset(); await refresh(); },
    onError,
  });
  const finish = useMutation({
    mutationFn: (status: "completed" | "cancelled") => finishGuidedApplication(applicationId, status),
    onSuccess: async (_d, status) => { setConfirm(null); toast.success(t(status === "completed" ? "placement.guided.completedToast" : "placement.guided.cancelledToast")); await refresh(); },
    onError,
  });

  if (detail.isPending) return <GuidedSkeleton />;
  if (detail.isError) {
    if ((detail.error as Error).message === PLACEMENT_GUIDED_NOT_DEPLOYED) return <PlacementUnavailable />;
    return (
      <div role="alert" className="space-y-3 rounded-2xl border border-border bg-card p-8 text-center">
        <p className="text-sm text-muted-foreground">{t("placement.guided.loadError")}</p>
        <Button variant="outline" size="sm" onClick={() => void detail.refetch()}>{t("placement.retry")}</Button>
      </div>
    );
  }
  if (!application) return <p className="rounded-2xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">{t("placement.guided.notFound")}</p>;

  const studentName = students.students?.find((s) => s.id === application.student_id)?.name ?? t("placement.guided.student");
  const total = application.snapshot.items.length;
  const open = application.status === "in_progress";
  const busy = record.isPending || finish.isPending;
  const remaining = remainingItems(application.snapshot, responses);
  const levelLabel = (r: SuggestionReason | null) => (r ? t(`placement.guided.reason.${r}`).replace("{level}", suggestion?.targetLevel ?? "") : "");
  const fmt = (iso: string) => new Date(iso).toLocaleString(lang === "en" ? "en-US" : "pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

  return (
    <div className="space-y-4" data-testid="placement-guided" data-status={application.status}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="break-words font-display text-2xl font-bold" data-testid="placement-guided-student">{studentName}</h1>
          <p className="text-sm text-muted-foreground">
            {application.template_title} · {t("placement.version").replace("{n}", String(application.template_version))} ·{" "}
            <span data-testid="placement-guided-progress" className="tabular-nums">{t("placement.guided.progress").replace("{n}", String(responses.length)).replace("{total}", String(total))}</span>
          </p>
        </div>
        {open && (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setConfirm("cancelled")} disabled={busy}>{t("placement.guided.cancelApplication")}</Button>
            <Button size="sm" variant="outline" onClick={() => setConfirm("completed")} disabled={busy} data-testid="placement-guided-finish">
              <ListChecks className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> {t("placement.guided.finish")}
            </Button>
          </div>
        )}
      </header>

      {!open && (
        <p data-testid="placement-guided-readonly" className="flex items-start gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {t(application.status === "completed" ? "placement.guided.readonlyCompleted" : "placement.guided.readonlyCancelled").replace("{date}", application.completed_at ? fmt(application.completed_at) : "")}
        </p>
      )}

      <div className={cn("grid gap-4", open && "lg:grid-cols-[minmax(0,1fr)_360px]")}>
        {open && (
          current ? (
            <section data-testid="placement-drill" data-item={current.item.id} data-source={current.source}
              className="space-y-5 rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <Badge variant="secondary" className="font-semibold">{t(`placement.skills.${current.item.skill}`)}</Badge>
                <Badge variant="outline" className="font-bold" data-testid="placement-drill-level">{current.item.level}</Badge>
                {itemTopic(current.item) && <span className="text-muted-foreground">· {itemTopic(current.item)}</span>}
                <span className="ml-auto inline-flex items-center gap-1 text-muted-foreground" data-testid="placement-drill-source">
                  {current.source === "suggested"
                    ? <><Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />{t("placement.guided.suggested")} · {levelLabel(current.reason)}</>
                    : t("placement.guided.manualChoice")}
                </span>
              </div>

              <div>
                <p className="text-[0.6875rem] font-semibold uppercase tracking-wide text-muted-foreground">{t("placement.guided.portuguese")}</p>
                <p lang="pt" data-testid="placement-drill-prompt" className="mt-1 break-words font-display text-2xl font-bold leading-snug sm:text-3xl">{String(current.item.prompt?.text ?? "")}</p>
              </div>

              <div>
                <p className="text-[0.6875rem] font-semibold uppercase tracking-wide text-muted-foreground">{t("placement.guided.reference")}</p>
                <p lang="en" data-testid="placement-drill-reference" className="mt-1 whitespace-pre-wrap break-words text-xl leading-relaxed sm:text-2xl">
                  {tokens.map((tok) => tok.word ? (
                    <button key={tok.index} type="button" data-token={tok.index} aria-pressed={selected.has(tok.index)}
                      onClick={() => setSelected((cur) => { const next = new Set(cur); if (next.has(tok.index)) next.delete(tok.index); else next.add(tok.index); return next; })}
                      className={cn("rounded-md px-0.5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        selected.has(tok.index) ? "bg-destructive/10 text-destructive underline decoration-2 underline-offset-4" : "hover:bg-muted")}>
                      {tok.text}
                    </button>
                  ) : <span key={tok.index}>{tok.text}</span>)}
                </p>
                <p className="mt-1.5 text-xs text-muted-foreground">{t("placement.guided.markHint")}</p>
              </div>

              {spans.length > 0 && (
                <ul className="space-y-1.5" data-testid="placement-drill-spans">
                  {spans.map((span) => (
                    <li key={span.start} data-span-start={span.start} className="flex flex-wrap items-center gap-2">
                      <span lang="en" className="rounded-md bg-destructive/10 px-1.5 py-0.5 text-sm font-semibold text-destructive">{span.expected}</span>
                      <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                      <Input value={produced[span.start] ?? ""} maxLength={200} lang="en"
                        onChange={(e) => setProduced((p) => ({ ...p, [span.start]: e.target.value }))}
                        placeholder={t("placement.guided.saidPlaceholder")} aria-label={t("placement.guided.saidLabel").replace("{word}", span.expected)}
                        className="h-8 w-44 sm:w-56" />
                      <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={t("placement.guided.unmark").replace("{word}", span.expected)}
                        onClick={() => setSelected((cur) => { const next = new Set(cur); span.tokenIndexes.forEach((i) => next.delete(i)); return next; })}>
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}

              {detailsOpen ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input value={spoken} maxLength={2000} onChange={(e) => setSpoken(e.target.value)} placeholder={t("placement.guided.spokenPlaceholder")} aria-label={t("placement.guided.spokenLabel")} lang="en" />
                  <Input value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} placeholder={t("placement.guided.notePlaceholder")} aria-label={t("placement.guided.noteLabel")} />
                </div>
              ) : (
                <button type="button" className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground" onClick={() => setDetailsOpen(true)}>
                  <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" /> {t("placement.guided.addDetails")}
                </button>
              )}

              <div className="flex flex-wrap items-center gap-2 border-t border-border/70 pt-4">
                {spans.length === 0 ? (
                  <Button onClick={() => record.mutate(outcomeFromSpans(spans))} disabled={busy} className="gap-1.5" data-testid="placement-drill-correct">
                    <Check className="h-4 w-4" aria-hidden="true" /> {t("placement.guided.correct")}
                  </Button>
                ) : (
                  <>
                    <Button onClick={() => record.mutate("with_errors")} disabled={busy} className="gap-1.5" data-testid="placement-drill-errors">
                      <TriangleAlert className="h-4 w-4" aria-hidden="true" />
                      {spans.length === 1 ? t("placement.guided.saveOneError") : t("placement.guided.saveErrors").replace("{n}", String(spans.length))}
                    </Button>
                    <Button variant="ghost" onClick={() => { setSelected(new Set()); setProduced({}); }} disabled={busy}>{t("placement.guided.clearMarks")}</Button>
                  </>
                )}
                <Button variant="outline" onClick={() => record.mutate("no_answer")} disabled={busy} className="gap-1.5" data-testid="placement-drill-noanswer">
                  <CircleSlash className="h-4 w-4" aria-hidden="true" /> {t("placement.guided.noAnswer")}
                </Button>
                <Button variant="ghost" className="ml-auto text-xs" onClick={() => setChooserOpen(true)} disabled={busy} data-testid="placement-drill-choose">
                  {t("placement.guided.chooseOther")}
                </Button>
              </div>
            </section>
          ) : (
            <section data-testid="placement-drill-done" className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-border bg-card p-8 text-center shadow-sm">
              <ListChecks className="h-8 w-8 text-primary" aria-hidden="true" />
              <p className="text-sm font-medium">{t("placement.guided.allDone")}</p>
              <Button onClick={() => setConfirm("completed")} disabled={busy}>{t("placement.guided.finish")}</Button>
            </section>
          )
        )}

        <GuidedHistory responses={responses} expanded={!open} />
      </div>

      <Dialog open={chooserOpen} onOpenChange={setChooserOpen}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl" data-testid="placement-drill-chooser">
          <DialogHeader>
            <DialogTitle>{t("placement.guided.chooseTitle")}</DialogTitle>
            <DialogDescription>{t("placement.guided.chooseSubtitle").replace("{n}", String(remaining.length))}</DialogDescription>
          </DialogHeader>
          <ul className="space-y-1.5">
            {remaining.map((item) => (
              <li key={item.id}>
                <button type="button" data-choose-item={item.id} onClick={() => { setManual(item); setChooserOpen(false); }}
                  className={cn("flex w-full items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors hover:border-primary/40",
                    current?.item.id === item.id ? "border-primary/50 bg-primary/[0.04]" : "border-border")}>
                  <Badge variant="outline" className="mt-0.5 h-5 shrink-0 px-1.5 text-[0.625rem] font-bold">{item.level}</Badge>
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-sm font-medium">{String(item.prompt?.text ?? "")}</span>
                    <span lang="en" className="block break-words text-xs text-muted-foreground">{String(item.answer_key?.reference ?? "")}</span>
                  </span>
                  <span className="shrink-0 text-[0.6875rem] text-muted-foreground">
                    {t(`placement.skills.${item.skill}`)}{suggestion?.item.id === item.id ? ` · ${t("placement.guided.suggested")}` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>

      <PlacementConfirm open={confirm !== null}
        title={t(confirm === "cancelled" ? "placement.guided.confirmCancelTitle" : "placement.guided.confirmFinishTitle")}
        body={t(confirm === "cancelled" ? "placement.guided.confirmCancelBody" : "placement.guided.confirmFinishBody")}
        destructive={confirm === "cancelled"} busy={finish.isPending} onCancel={() => setConfirm(null)}
        onConfirm={() => confirm && finish.mutate(confirm)} />
    </div>
  );
}

/** Answers in real application order, with the marked errors and the substitutions. */
function GuidedHistory({ responses, expanded }: { responses: readonly ApplicationResponse[]; expanded: boolean }) {
  const { t } = useLanguage();
  return (
    <aside aria-labelledby="placement-guided-history" data-testid="placement-guided-history"
      className={cn("rounded-2xl border border-border bg-card p-4 shadow-sm", !expanded && "lg:max-h-[calc(100dvh-12rem)] lg:overflow-y-auto")}>
      <h2 id="placement-guided-history" className="mb-2 font-display text-sm font-bold">{t("placement.guided.history")}</h2>
      {responses.length === 0 ? <p className="text-xs text-muted-foreground">{t("placement.guided.historyEmpty")}</p> : (
        <ol className="divide-y divide-border/60">
          {responses.map((r) => (
            <li key={r.id} data-response={r.sequence} data-outcome={r.outcome} className="flex items-start gap-2.5 py-2.5">
              <span className="w-5 shrink-0 pt-0.5 text-center text-xs font-semibold tabular-nums text-muted-foreground">{r.sequence}</span>
              <span className={cn("mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full",
                r.outcome === "correct" ? "bg-primary/10 text-primary" : r.outcome === "with_errors" ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground")}
                title={t(`placement.guided.outcome.${r.outcome}`)} aria-label={t(`placement.guided.outcome.${r.outcome}`)}>
                {r.outcome === "correct" ? <Check className="h-3 w-3" /> : r.outcome === "with_errors" ? <TriangleAlert className="h-3 w-3" /> : <CircleSlash className="h-3 w-3" />}
              </span>
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="break-words text-xs text-muted-foreground">{r.prompt_text}</p>
                <p lang="en" className="break-words text-sm">
                  {referenceSegments(r.reference_text, r.errors).map((seg, i) => seg.error
                    ? <mark key={i} className="rounded bg-destructive/10 px-0.5 font-semibold text-destructive">{seg.text}</mark>
                    : <span key={i}>{seg.text}</span>)}
                </p>
                {r.errors.some((e) => e.produced_text) && (
                  <p className="flex flex-wrap gap-1.5 text-[0.6875rem]" data-testid="placement-history-substitutions">
                    {r.errors.filter((e) => e.produced_text).map((e) => (
                      <span key={e.id} className="rounded bg-muted px-1.5 py-0.5"><span className="text-destructive line-through">{e.expected_text}</span> → <span className="font-semibold">{e.produced_text}</span></span>
                    ))}
                  </p>
                )}
                {(r.spoken_text || r.teacher_note) && (
                  <p className="text-[0.6875rem] text-muted-foreground">
                    {r.spoken_text && <span>“{r.spoken_text}” </span>}{r.teacher_note && <span>· {r.teacher_note}</span>}
                  </p>
                )}
                <p className="text-[0.625rem] uppercase tracking-wide text-muted-foreground">
                  {t(`placement.skills.${r.skill}`)} · {r.level} · {t(r.selection_source === "suggested" ? "placement.guided.suggested" : "placement.guided.manualChoice")}
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}
