import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Copy, Link2, MoreHorizontal, Pencil, Play, Plus, Printer, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-auth";
import {
  deleteGame,
  duplicateGame,
  GAMES_QUERY_KEY,
  GameApiError,
  listGames,
} from "@/lib/games/api";
import { KIND_META } from "@/lib/games/catalog";
import { mainItems } from "@/lib/games/validate";
import { GAME_KINDS, type GameKind, type GameRecord } from "@/lib/games/types";
import { cn } from "@/lib/utils";
import { NEW_TAB } from "@/lib/games/play-route";
import { PrintActivityDialog } from "./PrintActivityDialog";
import { ShareControls } from "./ShareControls";
import { useGamesText } from "./shared";

export function StatusBadge({ game }: { game: Pick<GameRecord, "status" | "shared"> }) {
  const { g } = useGamesText();
  return (
    <span className="inline-flex items-center gap-1">
      <span
        className={cn(
          "rounded-full px-2 py-0.5 text-[0.7rem] font-bold uppercase tracking-wide",
          game.status === "ready"
            ? "bg-emerald-100 text-emerald-800"
            : "bg-amber-100 text-amber-800",
        )}
      >
        {g(`status.${game.status}`)}
      </span>
      {game.shared && (
        <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 text-[0.7rem] font-bold uppercase tracking-wide text-sky-800">
          <Link2 className="h-3 w-3" aria-hidden />
          {g("status.shared")}
        </span>
      )}
    </span>
  );
}

export function KindCard({ kind, onPick }: { kind: GameKind; onPick: (k: GameKind) => void }) {
  const { g } = useGamesText();
  const meta = KIND_META[kind];
  const Icon = meta.icon;
  return (
    <button
      type="button"
      onClick={() => onPick(kind)}
      data-testid={`kind-${kind}`}
      className="group flex h-full flex-col gap-3 rounded-2xl border border-border/70 bg-card p-4 text-left shadow-[var(--shadow-sm)] transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/25"
    >
      <span className={cn("flex h-24 w-full items-center justify-center rounded-xl", meta.tone)}>
        <Icon className="h-10 w-10 transition-transform group-hover:scale-110" aria-hidden />
      </span>
      <span className="font-outfit text-base font-bold text-foreground">
        {g(`kinds.${kind}.name`)}
      </span>
      <span className="flex-1 text-sm leading-snug text-muted-foreground">
        {g(`kinds.${kind}.description`)}
      </span>
      <span className="inline-flex items-center gap-1 text-sm font-bold text-primary">
        <Plus className="h-4 w-4" aria-hidden />
        {g("useTemplate")}
      </span>
    </button>
  );
}

/** /jogos: gallery of templates + the teacher's saved games (search, filter, edit/play/duplicate/delete/share). */
export function GamesHub() {
  const { g, gf, lang } = useGamesText();
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const games = useQuery({
    queryKey: GAMES_QUERY_KEY(user?.id),
    queryFn: listGames,
    enabled: Boolean(user?.id),
    retry: false,
  });
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<GameKind | "all">("all");
  const [chooser, setChooser] = useState(false);
  const [toDelete, setToDelete] = useState<GameRecord | null>(null);
  const [sharing, setSharing] = useState<GameRecord | null>(null);
  const [printing, setPrinting] = useState<string | null>(null);
  const invalidate = () => queryClient.invalidateQueries({ queryKey: GAMES_QUERY_KEY(user?.id) });
  const failMessage = (e: unknown) =>
    g(
      e instanceof GameApiError && e.code === "unavailable"
        ? "unavailable"
        : e instanceof GameApiError && e.code === "subscription"
          ? "subscription"
          : "actions.failed",
    );
  const remove = useMutation({
    mutationFn: (id: string) => deleteGame(id),
    onSuccess: () => (toast.success(g("actions.deleted")), void invalidate()),
    onError: (e) => toast.error(failMessage(e)),
  });
  const duplicate = useMutation({
    mutationFn: (game: GameRecord) => duplicateGame(game, g("actions.copySuffix")),
    onSuccess: () => (toast.success(g("actions.duplicated")), void invalidate()),
    onError: (e) => toast.error(failMessage(e)),
  });
  const pick = (kind: GameKind) => void navigate({ to: "/jogos/novo/$kind", params: { kind } });

  const visible = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return (games.data ?? []).filter(
      (x) =>
        (filter === "all" || x.kind === filter) && (!q || x.title.toLocaleLowerCase().includes(q)),
    );
  }, [games.data, query, filter]);
  const dateFmt = new Intl.DateTimeFormat(lang === "en" ? "en-US" : "pt-BR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const unavailable = games.error instanceof GameApiError && games.error.code === "unavailable";

  return (
    <div className="mx-auto w-full max-w-6xl space-y-10">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-outfit text-3xl font-extrabold tracking-tight text-foreground">
            {g("title")}
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground sm:text-base">
            {g("subtitle")}
          </p>
        </div>
        <Button size="lg" className="rounded-full" onClick={() => setChooser(true)}>
          <Plus className="mr-1.5 h-5 w-5" aria-hidden />
          {g("create")}
        </Button>
      </header>

      <section aria-labelledby="games-gallery" className="space-y-4">
        <div>
          <h2 id="games-gallery" className="font-outfit text-xl font-bold">
            {g("gallery")}
          </h2>
          <p className="text-sm text-muted-foreground">{g("galleryHint")}</p>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {GAME_KINDS.map((kind) => (
            <KindCard key={kind} kind={kind} onPick={pick} />
          ))}
        </div>
      </section>

      <section aria-labelledby="my-games" className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 id="my-games" className="font-outfit text-xl font-bold">
            {g("myGames")}
          </h2>
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={g("search")}
                aria-label={g("search")}
                className="pl-9 sm:w-64"
              />
            </div>
            <select
              aria-label={g("filterLabel")}
              value={filter}
              onChange={(e) => setFilter(e.target.value as GameKind | "all")}
              className="h-10 rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="all">{g("filterAll")}</option>
              {GAME_KINDS.map((k) => (
                <option key={k} value={k}>
                  {g(`kinds.${k}.name`)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {games.isPending ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 min-[1800px]:grid-cols-4">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-36 rounded-2xl" />
            ))}
          </div>
        ) : games.isError ? (
          <div
            className="space-y-3 rounded-2xl border border-dashed p-6 text-center text-sm"
            role="alert"
          >
            <p>{unavailable ? g("unavailable") : g("loadError")}</p>
            {!unavailable && (
              <Button variant="outline" onClick={() => void games.refetch()}>
                {g("retry")}
              </Button>
            )}
          </div>
        ) : visible.length === 0 ? (
          <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            {games.data.length ? g("emptyFiltered") : g("empty")}
          </p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 min-[1800px]:grid-cols-4">
            {visible.map((game) => {
              const meta = KIND_META[game.kind];
              const Icon = meta.icon;
              return (
                <li
                  key={game.id}
                  className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-card p-4 shadow-[var(--shadow-sm)]"
                  data-testid="my-game"
                >
                  <div className="flex items-start gap-3">
                    <span
                      className={cn(
                        "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl",
                        meta.tone,
                      )}
                    >
                      <Icon className="h-5 w-5" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate font-semibold text-foreground" title={game.title}>
                        {game.title}
                      </h3>
                      <p className="text-xs text-muted-foreground">
                        {g(`kinds.${game.kind}.name`)} ·{" "}
                        {gf("items", { n: mainItems(game.kind, game.content).length })}
                      </p>
                    </div>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 shrink-0"
                          aria-label={`${g("actions.more")}: ${game.title}`}
                        >
                          <MoreHorizontal className="h-4 w-4" aria-hidden />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => duplicate.mutate(game)}>
                          <Copy className="mr-2 h-4 w-4" aria-hidden />
                          {g("actions.duplicate")}
                        </DropdownMenuItem>
                        {game.status === "ready" && (
                          <DropdownMenuItem onSelect={() => setPrinting(game.id)}>
                            <Printer className="mr-2 h-4 w-4" aria-hidden />
                            {g("print.action")}
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem onSelect={() => setSharing(game)}>
                          <Link2 className="mr-2 h-4 w-4" aria-hidden />
                          {g("actions.share")}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          className="text-rose-700 focus:text-rose-800"
                          onSelect={() => setToDelete(game)}
                        >
                          <Trash2 className="mr-2 h-4 w-4" aria-hidden />
                          {g("actions.delete")}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <StatusBadge game={game} />
                    <span className="text-xs text-muted-foreground">
                      {gf("updated", { date: dateFmt.format(new Date(game.updated_at)) })}
                    </span>
                  </div>
                  <div className="mt-auto flex gap-2">
                    <Button asChild variant="outline" size="sm" className="flex-1 rounded-full">
                      <Link to="/jogos/$gameId/editar" params={{ gameId: game.id }}>
                        <Pencil className="mr-1.5 h-4 w-4" aria-hidden />
                        {g("actions.edit")}
                      </Link>
                    </Button>
                    {game.status === "ready" ? (
                      <Button asChild size="sm" className="flex-1 rounded-full">
                        <Link to="/jogos/$gameId/jogar" params={{ gameId: game.id }} {...NEW_TAB}>
                          <Play className="mr-1.5 h-4 w-4" aria-hidden />
                          {g("actions.play")}
                        </Link>
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <Dialog open={chooser} onOpenChange={setChooser}>
        <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{g("chooseTitle")}</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {GAME_KINDS.map((kind) => (
              <KindCard key={kind} kind={kind} onPick={pick} />
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(sharing)} onOpenChange={(o) => !o && setSharing(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{sharing?.title}</DialogTitle>
          </DialogHeader>
          {sharing && (
            <ShareControls
              game={(games.data ?? []).find((x) => x.id === sharing.id) ?? sharing}
              onChange={(r) => {
                setSharing(r);
                queryClient.setQueryData<GameRecord[]>(GAMES_QUERY_KEY(user?.id), (list) =>
                  list?.map((x) => (x.id === r.id ? r : x)),
                );
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <PrintActivityDialog gameId={printing} onClose={() => setPrinting(null)} />

      <AlertDialog open={Boolean(toDelete)} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{g("actions.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {gf("actions.deleteBody", { title: toDelete?.title ?? "" })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{g("actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-rose-700 hover:bg-rose-800"
              onClick={() => toDelete && remove.mutate(toDelete.id)}
            >
              {g("actions.confirmDelete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
