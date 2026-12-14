import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Eye, Loader2, Pencil, Play, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { GAMES_QUERY_KEY, GameApiError, getGame, libraryInstalled, saveGame } from "@/lib/games/api";
import { emptyMeta } from "@/lib/games/blueprint";
import { LIBRARY_QUERY_KEY } from "@/lib/games/library-api";
import { emptyDraft, KIND_META } from "@/lib/games/catalog";
import { localChecker, toPlayable } from "@/lib/games/play";
import { LIMITS, prepareDraft, validateGame, type Issue } from "@/lib/games/validate";
import type { GameDraft, GameKind, GameRecord, GameStatus } from "@/lib/games/types";
import { cn } from "@/lib/utils";
import { ContentEditor } from "./editors/ContentEditor";
import { GameRunner } from "./GameRunner";
import { ShareControls } from "./ShareControls";
import { StatusBadge } from "./GamesHub";
import { LifecycleBadge, MetaFields } from "./library-parts";
import { NEW_TAB } from "@/lib/games/play-route";
import { useGamesText } from "./shared";

export const GAME_QUERY_KEY = (teacherId: string | undefined, id: string) =>
  ["interactive-game", teacherId, id] as const;

const toDraft = (r: GameRecord): GameDraft => ({
  id: r.id,
  kind: r.kind,
  title: r.title,
  description: r.description,
  content: r.content,
  settings: r.settings,
  ...(r.library ? { meta: r.library.meta } : {}),
});
const snapshot = (d: GameDraft) =>
  JSON.stringify([d.title, d.description, d.content, d.settings, d.meta ?? null]);

/** Loads an existing game (by id) or starts an empty draft of `kind`. */
export function GameEditorPage({
  kind,
  gameId,
  initialLanguage,
}: {
  kind?: GameKind;
  gameId?: string;
  initialLanguage?: string;
}) {
  const { user } = useAuth();
  const { g } = useGamesText();
  const game = useQuery({
    queryKey: GAME_QUERY_KEY(user?.id, gameId ?? ""),
    queryFn: () => getGame(gameId!),
    enabled: Boolean(gameId && user?.id),
    retry: false,
  });
  if (!gameId)
    return (
      <Editor
        key={`new-${kind}`}
        initial={{ ...emptyDraft(kind!), meta: emptyMeta(initialLanguage ?? null) }}
        record={null}
      />
    );
  if (game.isPending) return <Skeleton className="mx-auto h-96 w-full max-w-5xl rounded-3xl" />;
  if (game.isError)
    return (
      <div className="mx-auto max-w-xl space-y-3 rounded-2xl border p-6 text-center">
        <p className="text-sm">
          {g(
            game.error instanceof GameApiError && game.error.code === "unavailable"
              ? "unavailable"
              : game.error instanceof GameApiError && game.error.code === "not_found"
                ? "editor.notFound"
                : "editor.loadError",
          )}
        </p>
        <div className="flex justify-center gap-2">
          <Button variant="outline" onClick={() => void game.refetch()}>
            {g("retry")}
          </Button>
          <Button asChild variant="ghost">
            <Link to="/jogos">{g("editor.back")}</Link>
          </Button>
        </div>
      </div>
    );
  return <Editor key={game.data.id} initial={toDraft(game.data)} record={game.data} />;
}

function Editor({
  initial,
  record: initialRecord,
}: {
  initial: GameDraft;
  record: GameRecord | null;
}) {
  const { g, gf } = useGamesText();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [draft, setDraft] = useState<GameDraft>(initial);
  const [record, setRecord] = useState<GameRecord | null>(initialRecord);
  const [saved, setSaved] = useState(initialRecord ? snapshot(initial) : "");
  const [seed, setSeed] = useState(() => Date.now());
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [saving, setSaving] = useState<GameStatus | null>(null);
  const [round, setRound] = useState(0);

  const prepared = useMemo(() => prepareDraft(draft, seed), [draft, seed]);
  const issues = useMemo<Issue[]>(() => {
    const list = validateGame(prepared.draft);
    if (prepared.issue) list.unshift(prepared.issue);
    // generation issues replace the generic "regenerate the grid" ones
    return prepared.issue
      ? list.filter((i) => i.key !== "crosswordLayout" && i.key !== "wordsearchLayout")
      : list;
  }, [prepared]);
  const message = (i: Issue) => gf(`issues.${i.key}`, i.params ?? {});
  const issueAt = (index: number) => {
    const list = issues.filter((i) => i.index === index).map(message);
    return list.length ? list.join(" ") : null;
  };
  const general = issues.filter((i) => i.index === undefined);
  const dirty = snapshot(draft) !== saved;
  const meta = KIND_META[draft.kind];
  const Icon = meta.icon;
  const kindName = g(`kinds.${draft.kind}.name`);
  const secret = draft.id ?? "preview";
  const playable = useMemo(() => toPlayable(prepared.draft, secret), [prepared, secret]);
  const checker = useMemo(() => localChecker(prepared.draft, secret), [prepared, secret]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const save = async (status: GameStatus) => {
    if (status === "ready" && issues.length) return;
    setSaving(status);
    try {
      const result = await saveGame(prepared.draft, status, g("untitled"));
      setRecord(result);
      const next = toDraft(result);
      setDraft(next);
      setSaved(snapshot(next));
      queryClient.setQueryData(GAME_QUERY_KEY(user?.id, result.id), result);
      void queryClient.invalidateQueries({ queryKey: GAMES_QUERY_KEY(user?.id) });
      void queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY(user?.id) });
      toast.success(g(status === "ready" ? "editor.saved" : "editor.savedDraft"));
      if (!initial.id)
        void navigate({
          to: "/jogos/$gameId/editar",
          params: { gameId: result.id },
          replace: true,
        });
    } catch (e) {
      const code = e instanceof GameApiError ? e.code : "failed";
      // The database validates "ready" too (same issue keys as the editor).
      if (code === "invalid") {
        const detail = (e as GameApiError).detail;
        const problem =
          detail && /^[A-Za-z_]+$/.test(detail)
            ? g(`issues.${detail}`).replace(/\s*\{\w+\}/g, "")
            : "";
        toast.error(gf("editor.serverInvalid", { problem }));
        return;
      }
      toast.error(
        g(
          code === "unavailable"
            ? "unavailable"
            : code === "subscription"
              ? "subscription"
              : "editor.saveFailed",
        ),
      );
    } finally {
      setSaving(null);
    }
  };
  const patch = (p: Partial<GameDraft>) => setDraft((d) => ({ ...d, ...p }));

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button asChild variant="ghost" size="sm" className="-ml-2">
          <Link to="/jogos">
            <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden />
            {g("editor.back")}
          </Link>
        </Button>
        <div className="flex items-center gap-2">
          {record?.library ? (
            <LifecycleBadge
              status={record.status}
              visibility={record.library.visibility}
              removed={record.library.removed}
            />
          ) : (
            record && <StatusBadge game={record} />
          )}
          {dirty && (
            <span className="text-xs font-semibold text-amber-700">{g("editor.unsaved")}</span>
          )}
        </div>
      </div>

      <header className="flex items-center gap-3">
        <span
          className={cn(
            "flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl",
            meta.tone,
          )}
        >
          <Icon className="h-6 w-6" aria-hidden />
        </span>
        <h1 className="font-outfit text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
          {gf(initial.id ? "editor.editTitle" : "editor.newTitle", { kind: kindName })}
        </h1>
      </header>

      <div className="sticky top-0 z-20 -mx-1 flex flex-wrap items-center gap-2 rounded-2xl border border-border/70 bg-background/95 p-2 backdrop-blur">
        <div className="flex rounded-full bg-secondary/60 p-1" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "edit"}
            onClick={() => setMode("edit")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold",
              mode === "edit" && "bg-card shadow-sm",
            )}
          >
            <Pencil className="h-4 w-4" aria-hidden />
            {g("editor.content")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "preview"}
            onClick={() => (setMode("preview"), setRound((r) => r + 1))}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold",
              mode === "preview" && "bg-card shadow-sm",
            )}
          >
            <Eye className="h-4 w-4" aria-hidden />
            {g("editor.preview")}
          </button>
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button
            variant="outline"
            className="rounded-full"
            disabled={Boolean(saving)}
            onClick={() => void save("draft")}
          >
            {saving === "draft" ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Save className="mr-1.5 h-4 w-4" aria-hidden />
            )}
            {g("editor.saveDraft")}
          </Button>
          <Button
            className="rounded-full"
            disabled={Boolean(saving) || issues.length > 0}
            onClick={() => void save("ready")}
          >
            {saving === "ready" ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Save className="mr-1.5 h-4 w-4" aria-hidden />
            )}
            {g("editor.save")}
          </Button>
          {record?.status === "ready" && !dirty && (
            <Button asChild variant="secondary" className="rounded-full">
              <Link to="/jogos/$gameId/jogar" params={{ gameId: record.id }} {...NEW_TAB}>
                <Play className="mr-1.5 h-4 w-4" aria-hidden />
                {g("editor.play")}
              </Link>
            </Button>
          )}
        </div>
      </div>

      {mode === "preview" ? (
        <div className="rounded-3xl border border-border/70 bg-gradient-to-b from-[#F7F3EC] to-card p-4 sm:p-8">
          <GameRunner key={round} game={playable} check={checker} preview />
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <div className="space-y-5">
            <div className="grid gap-3 rounded-2xl border border-border/70 bg-card p-4">
              <label className="space-y-1">
                <span className="text-sm font-semibold">{g("editor.titleLabel")}</span>
                <Input
                  value={draft.title}
                  maxLength={LIMITS.title}
                  placeholder={g("editor.titlePlaceholder")}
                  onChange={(e) => patch({ title: e.target.value })}
                />
              </label>
              <label className="space-y-1">
                <span className="text-sm font-semibold">{g("editor.descriptionLabel")}</span>
                <Textarea
                  rows={2}
                  value={draft.description}
                  maxLength={LIMITS.description}
                  placeholder={g("editor.descriptionPlaceholder")}
                  onChange={(e) => patch({ description: e.target.value })}
                />
              </label>
            </div>
            {/* Library metadata: only where the library columns exist (else the save drops them). */}
            {(record?.library || (!record && libraryInstalled() !== false)) && (
              <section className="space-y-2 rounded-2xl border border-[#2F4114]/15 bg-[#F7F3EC]/70 p-4" data-testid="editor-library-meta">
                <h2 className="font-outfit text-base font-bold">{g("library.meta.title")}</h2>
                <p className="text-xs text-muted-foreground">{g("library.meta.hint")}</p>
                <MetaFields
                  meta={draft.meta ?? emptyMeta()}
                  onChange={(meta) => patch({ meta })}
                />
              </section>
            )}
            <section className="space-y-3">
              <h2 className="font-outfit text-lg font-bold">{g("editor.content")}</h2>
              <ContentEditor
                kind={draft.kind}
                content={draft.content}
                onChange={(content) => patch({ content })}
                settings={draft.settings}
                onSettings={(settings) => patch({ settings })}
                issueAt={issueAt}
                issues={issues}
                prepared={prepared.draft}
                onRegenerate={() => {
                  setSeed(Date.now());
                  setDraft((d) => ({
                    ...d,
                    content: { ...d.content, layout: null } as GameDraft["content"],
                  }));
                }}
              />
            </section>
          </div>
          <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
            <div
              className={cn(
                "rounded-2xl border p-4 text-sm",
                issues.length ? "border-amber-300 bg-amber-50" : "border-emerald-300 bg-emerald-50",
              )}
              aria-live="polite"
              data-testid="editor-readiness"
            >
              <p className="font-semibold">
                {issues.length ? g("editor.notReady") : g("editor.readyHint")}
              </p>
              {general.length > 0 && (
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {general.map((i) => (
                    <li key={i.key}>{message(i)}</li>
                  ))}
                </ul>
              )}
              {issues.some((i) => i.index !== undefined) && (
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {issues
                    .filter((i) => i.index !== undefined)
                    .slice(0, 6)
                    .map((i, k) => (
                      <li key={k}>
                        {gf("editor.itemPrefix", { n: (i.index ?? 0) + 1 })}
                        {message(i)}
                      </li>
                    ))}
                </ul>
              )}
            </div>
            {record && (
              <ShareControls
                game={record}
                onChange={(r) => (
                  setRecord(r),
                  queryClient.setQueryData(GAME_QUERY_KEY(user?.id, r.id), r),
                  void queryClient.invalidateQueries({ queryKey: GAMES_QUERY_KEY(user?.id) })
                )}
              />
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
