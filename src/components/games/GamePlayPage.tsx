import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Copy, Heart, Pencil } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-auth";
import { GameApiError, getGame } from "@/lib/games/api";
import { blueprintSupport, languageName } from "@/lib/games/blueprint";
import {
  copyFromLibrary,
  getLibraryGame,
  LIBRARY_QUERY_KEY,
  setFavorite,
  type LibraryGame,
} from "@/lib/games/library-api";
import { localChecker, toPlayable } from "@/lib/games/play";
import type { GameDraft } from "@/lib/games/types";
import { cn } from "@/lib/utils";
import { GameRunner } from "./GameRunner";
import { GAME_QUERY_KEY } from "./GameEditorPage";
import { LanguageBadge, uiLocale } from "./library-parts";
import { useGamesText } from "./shared";

type Loaded =
  | { source: "library"; game: LibraryGame }
  | { source: "legacy"; game: GameDraft & { id: string } };

/**
 * Reads the blueprint of an own or community game through `game_library_get`; without the library
 * migration, own games are read from the table as before.
 */
export async function loadPlayableGame(id: string): Promise<Loaded | null> {
  try {
    const game = await getLibraryGame(id);
    return game ? { source: "library", game } : null;
  } catch (e) {
    if (!(e instanceof GameApiError && e.code === "unavailable")) throw e;
    const r = await getGame(id);
    return { source: "legacy", game: r };
  }
}

/** Plays a saved game (own or published to the community) with the same players as the shared link. */
export function GamePlayPage({ gameId }: { gameId: string }) {
  const { g, gf, lang } = useGamesText();
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const key = [...GAME_QUERY_KEY(user?.id, gameId), "play"] as const;
  const loaded = useQuery({
    queryKey: key,
    queryFn: () => loadPlayableGame(gameId),
    enabled: Boolean(user?.id),
    retry: false,
  });
  const data = loaded.data ?? null;
  const library = data?.source === "library" ? data.game : null;
  const support = library
    ? blueprintSupport({
        engine: library.kind,
        schemaVersion: library.schemaVersion,
        engineVersion: library.engineVersion,
      })
    : "ok";
  const draft = data?.game ?? null;
  const playable = useMemo(() => (draft ? toPlayable(draft, draft.id) : null), [draft]);
  const check = useMemo(() => (draft ? localChecker(draft, draft.id) : null), [draft]);
  const isOwner = data?.source === "legacy" || Boolean(library?.isOwner);

  const favorite = useMutation({
    mutationFn: () => setFavorite(gameId, !library!.isFavorite),
    onSuccess: () => {
      queryClient.setQueryData(key, (d: Loaded | null | undefined) =>
        d?.source === "library" ? { ...d, game: { ...d.game, isFavorite: !d.game.isFavorite } } : d,
      );
      void queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY(user?.id) });
    },
    onError: () => toast.error(g("library.actions.failed")),
  });
  const copy = useMutation({
    mutationFn: () => copyFromLibrary(gameId),
    onSuccess: (id) => {
      toast.success(g("library.actions.copied"));
      void queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_KEY(user?.id) });
      void navigate({ to: "/jogos/$gameId/editar", params: { gameId: id } });
    },
    onError: (e) =>
      toast.error(
        g(e instanceof GameApiError && e.code === "subscription" ? "subscription" : "library.actions.failed"),
      ),
  });

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button asChild variant="ghost" size="sm" className="-ml-2">
          <Link to="/jogos">
            <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden />
            {g(library ? "library.player.back" : "editor.back")}
          </Link>
        </Button>
        {data && isOwner && (
          <Button asChild variant="outline" size="sm" className="rounded-full">
            <Link to="/jogos/$gameId/editar" params={{ gameId }}>
              <Pencil className="mr-1.5 h-4 w-4" aria-hidden />
              {g("actions.edit")}
            </Link>
          </Button>
        )}
        {library && !isOwner && (
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              className="rounded-full"
              aria-pressed={library.isFavorite}
              disabled={favorite.isPending}
              onClick={() => favorite.mutate()}
            >
              <Heart
                className={cn("mr-1.5 h-4 w-4", library.isFavorite && "fill-rose-600 text-rose-600")}
                aria-hidden
              />
              {g(library.isFavorite ? "library.actions.unfavorite" : "library.actions.favorite")}
            </Button>
            <Button size="sm" className="rounded-full" disabled={copy.isPending} onClick={() => copy.mutate()}>
              <Copy className="mr-1.5 h-4 w-4" aria-hidden />
              {g("library.actions.useTemplate")}
            </Button>
          </div>
        )}
      </div>
      {library && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground" data-testid="play-meta">
          <LanguageBadge code={library.meta.language} className="bg-[#E8F0E3]" />
          {library.meta.language && <span>{languageName(library.meta.language, uiLocale(lang))}</span>}
          {library.meta.level && <span>· {library.meta.level}</span>}
          {!isOwner && library.authorName && (
            <span className="font-semibold text-[#4C6B2A]">
              · {gf("library.player.author", { name: library.authorName })}
            </span>
          )}
          {library.sourceTitle && <span>· {gf("library.player.copyOf", { title: library.sourceTitle })}</span>}
        </div>
      )}
      {loaded.isPending ? (
        <Skeleton className="h-96 rounded-3xl" />
      ) : loaded.isError || !data ? (
        <p className="rounded-2xl border p-6 text-center text-sm" role="alert">
          {g(
            loaded.error instanceof GameApiError && loaded.error.code === "unavailable"
              ? "unavailable"
              : loaded.error instanceof GameApiError && loaded.error.code === "subscription"
                ? "subscription"
                : !loaded.isError || (loaded.error instanceof GameApiError && loaded.error.code === "not_found")
                  ? "library.player.notFound"
                  : "editor.loadError",
          )}
        </p>
      ) : support !== "ok" ? (
        <p className="rounded-2xl border p-6 text-center text-sm" role="alert">
          {g("library.player.newerVersion")}
        </p>
      ) : playable && check ? (
        <div className="rounded-3xl border border-border/70 bg-gradient-to-b from-[#F7F3EC] to-card p-4 sm:p-8">
          <GameRunner game={playable} check={check} />
        </div>
      ) : null}
    </div>
  );
}
