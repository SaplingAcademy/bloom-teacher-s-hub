import { useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Flag, Globe2, Loader2, ShieldAlert, Trash2, Undo2 } from "lucide-react";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { GAMES_QUERY_KEY, GameApiError, getGame, setVisibility } from "@/lib/games/api";
import {
  AUDIENCES,
  CONTENT_LANGUAGES,
  LEVELS,
  TAG_LIMITS,
  languageName,
  lifecycle,
  publishIssue,
  type LibraryMeta,
  type PublishIssue,
  type Visibility,
} from "@/lib/games/blueprint";
import {
  LIBRARY_QUERY_KEY,
  REPORT_REASONS,
  listReportedGames,
  moderateGame,
  reportGame,
  type ReportReason,
} from "@/lib/games/library-api";
import { LIMITS } from "@/lib/games/validate";
import { cn } from "@/lib/utils";
import { useGamesText } from "./shared";

const L = (key: string) => `library.${key}`;
export const uiLocale = (lang: string) => (lang === "en" ? "en" : "pt-BR");

const selectClass =
  "h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Badge with the content language (never the interface language). */
export function LanguageBadge({ code, className }: { code: string | null; className?: string }) {
  const { g, lang } = useGamesText();
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full bg-white/85 px-2 py-0.5 text-[0.7rem] font-bold text-[#2F4114] shadow-sm",
        !code && "text-muted-foreground",
        className,
      )}
      title={code ? languageName(code, uiLocale(lang)) ?? code : g(L("noLanguage"))}
    >
      <Globe2 className="h-3 w-3" aria-hidden />
      {code ? code.toUpperCase() : "—"}
    </span>
  );
}

export function LifecycleBadge({
  status,
  visibility,
  removed,
}: {
  status: "draft" | "ready";
  visibility: Visibility;
  removed?: boolean;
}) {
  const { g } = useGamesText();
  const state = removed ? "removed" : lifecycle({ status, visibility });
  const tone = {
    draft: "bg-amber-100 text-amber-800",
    private: "bg-stone-200/80 text-stone-700",
    published: "bg-emerald-100 text-emerald-800",
    removed: "bg-rose-100 text-rose-800",
  }[state];
  return (
    <span
      className={cn("rounded-full px-2 py-0.5 text-[0.68rem] font-bold uppercase tracking-wide", tone)}
      data-testid="lifecycle"
    >
      {g(L(`state.${state}`))}
    </span>
  );
}

/** Language / level / audience / theme / tags (editor and publish dialog). */
export function MetaFields({
  meta,
  onChange,
  requireLanguage,
}: {
  meta: LibraryMeta;
  onChange: (m: LibraryMeta) => void;
  requireLanguage?: boolean;
}) {
  const { g, lang } = useGamesText();
  const [tagsText, setTagsText] = useState(meta.tags.join(", "));
  const languages = useMemo(() => {
    const list = [...CONTENT_LANGUAGES];
    if (meta.language && !list.includes(meta.language)) list.push(meta.language);
    return list.map((c) => ({ code: c, name: languageName(c, uiLocale(lang)) ?? c }));
  }, [lang, meta.language]);
  const tagNote = requireLanguage ? g(L("publish.optional")) : null;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="space-y-1 sm:col-span-2">
        <span className="text-sm font-semibold">
          {g(L("meta.language"))}
          {requireLanguage && (
            <span className="ml-1.5 text-xs font-semibold text-rose-700">
              {g(L("publish.required"))}
            </span>
          )}
        </span>
        <select
          className={selectClass}
          value={meta.language ?? ""}
          aria-label={g(L("meta.language"))}
          onChange={(e) => onChange({ ...meta, language: e.target.value || null })}
        >
          <option value="">{g(L("meta.chooseLanguage"))}</option>
          {languages.map((l) => (
            <option key={l.code} value={l.code}>
              {l.name} ({l.code})
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1">
        <span className="text-sm font-semibold">{g(L("meta.level"))}</span>
        <select
          className={selectClass}
          value={meta.level ?? ""}
          aria-label={g(L("meta.level"))}
          onChange={(e) =>
            onChange({ ...meta, level: (e.target.value || null) as LibraryMeta["level"] })
          }
        >
          <option value="">{g(L("publish.none"))}</option>
          {LEVELS.map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1">
        <span className="text-sm font-semibold">{g(L("meta.audience"))}</span>
        <select
          className={selectClass}
          value={meta.audience ?? ""}
          aria-label={g(L("meta.audience"))}
          onChange={(e) =>
            onChange({ ...meta, audience: (e.target.value || null) as LibraryMeta["audience"] })
          }
        >
          <option value="">{g(L("publish.none"))}</option>
          {AUDIENCES.map((a) => (
            <option key={a} value={a}>
              {g(L(`audiences.${a}`))}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1">
        <span className="text-sm font-semibold">
          {g(L("meta.theme"))}
          {tagNote && <span className="ml-1.5 text-xs text-muted-foreground">{tagNote}</span>}
        </span>
        <Input
          value={meta.theme}
          maxLength={TAG_LIMITS.theme}
          placeholder={g(L("publish.themePlaceholder"))}
          onChange={(e) => onChange({ ...meta, theme: e.target.value })}
        />
      </label>
      <label className="space-y-1">
        <span className="text-sm font-semibold">
          {g(L("meta.tags"))}
          {tagNote && <span className="ml-1.5 text-xs text-muted-foreground">{tagNote}</span>}
        </span>
        <Input
          value={tagsText}
          placeholder={g(L("publish.tagsPlaceholder"))}
          onChange={(e) => {
            setTagsText(e.target.value);
            onChange({ ...meta, tags: e.target.value.split(/[,;\n]/) });
          }}
        />
      </label>
    </div>
  );
}

/** Publishing confirmation: the game becomes visible to other teachers under the author's name. */
export function PublishDialog({
  gameId,
  onClose,
  onPublished,
}: {
  gameId: string | null;
  onClose: () => void;
  onPublished?: () => void;
}) {
  const { g } = useGamesText();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const record = useQuery({
    queryKey: ["interactive-game-publish", user?.id, gameId],
    queryFn: () => getGame(gameId!),
    enabled: Boolean(gameId && user?.id),
    retry: false,
    gcTime: 0,
  });
  const [form, setForm] = useState<(LibraryMeta & { description: string }) | null>(null);
  const [serverIssue, setServerIssue] = useState<PublishIssue | null>(null);
  const data = record.data;
  const current =
    form ??
    (data ? { ...(data.library?.meta ?? emptyMetaLocal()), description: data.description } : null);
  const issue =
    data && current
      ? publishIssue({
          status: data.status,
          language: current.language,
          removed: Boolean(data.library?.removed),
          draft: data,
        })
      : null;
  const publish = useMutation({
    mutationFn: () => setVisibility(gameId!, "published", current!),
    onSuccess: () => {
      toast.success(g(L("actions.published")));
      void queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY(user?.id) });
      void queryClient.invalidateQueries({ queryKey: GAMES_QUERY_KEY(user?.id) });
      void queryClient.invalidateQueries({ queryKey: ["interactive-game", user?.id, gameId] });
      onPublished?.();
      close();
    },
    onError: (e) => {
      if (e instanceof GameApiError && e.code === "publish" && e.detail) {
        setServerIssue(e.detail as PublishIssue);
        return;
      }
      toast.error(
        g(e instanceof GameApiError && e.code === "subscription" ? "subscription" : L("actions.failed")),
      );
    },
  });
  const close = () => {
    setForm(null);
    setServerIssue(null);
    onClose();
  };
  const shown = issue ?? serverIssue;
  return (
    <Dialog open={Boolean(gameId)} onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-h-[92vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Globe2 className="h-5 w-5 text-primary" aria-hidden />
            {g(L("publish.title"))}
          </DialogTitle>
          <DialogDescription>{g(L("publish.intro"))}</DialogDescription>
        </DialogHeader>
        <p className="flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          {g(L("publish.privacy"))}
        </p>
        {record.isPending ? (
          <Skeleton className="h-48 rounded-xl" />
        ) : !data || !current ? (
          <p role="alert" className="text-sm">
            {g(L("actions.failed"))}
          </p>
        ) : (
          <div className="space-y-3">
            <p className="font-outfit text-lg font-bold">{data.title}</p>
            <MetaFields
              meta={current}
              requireLanguage
              onChange={(m) => (setServerIssue(null), setForm({ ...current, ...m }))}
            />
            <label className="block space-y-1">
              <span className="text-sm font-semibold">
                {g(L("publish.description"))}
                <span className="ml-1.5 text-xs text-muted-foreground">{g(L("publish.optional"))}</span>
              </span>
              <Textarea
                rows={2}
                value={current.description}
                maxLength={LIMITS.description}
                onChange={(e) => setForm({ ...current, description: e.target.value })}
              />
            </label>
            {shown && (
              <p role="alert" className="rounded-lg bg-rose-50 p-2 text-sm font-semibold text-rose-800" data-testid="publish-issue">
                {g(L(`publish.issues.${shown}`))}
              </p>
            )}
          </div>
        )}
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={close}>
            {g(L("publish.cancel"))}
          </Button>
          <Button
            className="rounded-full"
            disabled={!data || Boolean(issue) || publish.isPending}
            onClick={() => publish.mutate()}
          >
            {publish.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden />}
            {g(L(publish.isPending ? "publish.publishing" : "publish.confirm"))}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
const emptyMetaLocal = (): LibraryMeta => ({ language: null, level: null, audience: null, theme: "", tags: [] });

export function ReportDialog({ game, onClose }: { game: { id: string; title: string } | null; onClose: () => void }) {
  const { g } = useGamesText();
  const [reason, setReason] = useState<ReportReason>("inappropriate");
  const [details, setDetails] = useState("");
  const send = useMutation({
    mutationFn: () => reportGame(game!.id, reason, details),
    onSuccess: (r) => {
      toast.success(g(L(r === "already" ? "report.already" : "report.sent")));
      setDetails("");
      onClose();
    },
    onError: () => toast.error(g(L("actions.failed"))),
  });
  return (
    <Dialog open={Boolean(game)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Flag className="h-5 w-5 text-rose-700" aria-hidden />
            {g(L("report.title"))}
          </DialogTitle>
          <DialogDescription>
            <span className="font-semibold text-foreground">{game?.title}</span> — {g(L("report.intro"))}
          </DialogDescription>
        </DialogHeader>
        <fieldset className="space-y-1.5">
          {REPORT_REASONS.map((r) => (
            <label key={r} className="flex items-center gap-2 text-sm">
              <input type="radio" name="report-reason" checked={reason === r} onChange={() => setReason(r)} />
              {g(L(`report.reasons.${r}`))}
            </label>
          ))}
        </fieldset>
        <label className="space-y-1">
          <span className="text-sm font-semibold">{g(L("report.details"))}</span>
          <Textarea rows={3} maxLength={500} value={details} onChange={(e) => setDetails(e.target.value)} />
        </label>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {g(L("publish.cancel"))}
          </Button>
          <Button className="rounded-full bg-rose-700 hover:bg-rose-800" disabled={send.isPending} onClick={() => send.mutate()}>
            {g(L("report.send"))}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** super_admin: reported games (authorization is checked again by the database). */
export function ModerationPanel() {
  const { g, gf } = useGamesText();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const reports = useQuery({
    queryKey: ["games-library-reports", user?.id],
    queryFn: listReportedGames,
    enabled: Boolean(user?.id),
    retry: false,
  });
  const act = useMutation({
    mutationFn: (v: { id: string; action: "remove" | "dismiss" }) =>
      moderateGame(v.id, v.action, reasons[v.id]),
    onSuccess: (_r, v) => {
      toast.success(g(L(v.action === "remove" ? "moderation.removed" : "moderation.dismissed")));
      void queryClient.invalidateQueries({ queryKey: ["games-library-reports", user?.id] });
      void queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY(user?.id) });
    },
    onError: () => toast.error(g(L("actions.failed"))),
  });
  if (reports.isPending) return <Skeleton className="h-40 rounded-2xl" />;
  if (reports.isError)
    return (
      <p role="alert" className="rounded-2xl border border-dashed p-6 text-center text-sm">
        {g(L("actions.failed"))}
      </p>
    );
  if (!reports.data.length)
    return <EmptyState text={g(L("empty.moderation"))} />;
  return (
    <ul className="space-y-3" data-testid="moderation-list">
      {reports.data.map((r) => (
        <li key={r.gameId} className="space-y-2 rounded-2xl border border-border/70 bg-card p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{r.title}</span>
            {r.kind && <span className="text-xs text-muted-foreground">{g(`kinds.${r.kind}.name`)}</span>}
            <LanguageBadge code={r.language} />
            <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-bold text-rose-800">
              {gf(L("moderation.reports"), { n: r.reports })}
            </span>
          </div>
          <p className="text-sm text-muted-foreground">
            {r.reasons.map((x) => g(L(`report.reasons.${x}`))).join(" · ")}
          </p>
          {r.details.filter(Boolean).map((d, i) => (
            <p key={i} className="rounded-lg bg-secondary/50 p-2 text-sm">
              {d}
            </p>
          ))}
          {r.removed ? (
            <p className="text-sm font-semibold text-rose-700">{g(L("moderation.alreadyRemoved"))}</p>
          ) : (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                className="sm:flex-1"
                maxLength={300}
                placeholder={g(L("moderation.reasonPlaceholder"))}
                value={reasons[r.gameId] ?? ""}
                onChange={(e) => setReasons((x) => ({ ...x, [r.gameId]: e.target.value }))}
              />
              <Button
                variant="destructive"
                className="rounded-full"
                disabled={act.isPending}
                onClick={() => act.mutate({ id: r.gameId, action: "remove" })}
              >
                <Trash2 className="mr-1.5 h-4 w-4" aria-hidden />
                {g(L("moderation.remove"))}
              </Button>
              <Button
                variant="outline"
                className="rounded-full"
                disabled={act.isPending}
                onClick={() => act.mutate({ id: r.gameId, action: "dismiss" })}
              >
                <Undo2 className="mr-1.5 h-4 w-4" aria-hidden />
                {g(L("moderation.dismiss"))}
              </Button>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

export function EmptyState({ text, action }: { text: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-3xl border border-dashed border-[#2F4114]/20 bg-[#F7F3EC]/60 px-6 py-12 text-center">
      <Sprout />
      <p className="max-w-sm text-sm text-muted-foreground">{text}</p>
      {action}
    </div>
  );
}

/** Small botanical mark (inline, decorative). */
export function Sprout({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={cn("h-12 w-12 text-[#4C6B2A]", className)} aria-hidden fill="none">
      <path d="M24 42V22" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M24 26c0-8 6-13 14-13 0 8-6 13-14 13Z" fill="currentColor" fillOpacity=".2" stroke="currentColor" strokeWidth="2" />
      <path d="M24 30c0-6-5-10-11-10 0 6 5 10 11 10Z" fill="currentColor" fillOpacity=".12" stroke="currentColor" strokeWidth="2" />
      <path d="M14 42h20" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}
