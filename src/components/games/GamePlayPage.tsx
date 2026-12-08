import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-auth";
import { GameApiError, getGame } from "@/lib/games/api";
import { localChecker, toPlayable } from "@/lib/games/play";
import { GameRunner } from "./GameRunner";
import { GAME_QUERY_KEY } from "./GameEditorPage";
import { useGamesText } from "./shared";

/** Teacher plays a saved game (same players and projection as the shared link). */
export function GamePlayPage({ gameId }: { gameId: string }) {
  const { g } = useGamesText();
  const { user } = useAuth();
  const game = useQuery({
    queryKey: GAME_QUERY_KEY(user?.id, gameId),
    queryFn: () => getGame(gameId),
    enabled: Boolean(user?.id),
    retry: false,
  });
  const playable = useMemo(
    () => (game.data ? toPlayable(game.data, game.data.id) : null),
    [game.data],
  );
  const check = useMemo(
    () => (game.data ? localChecker(game.data, game.data.id) : null),
    [game.data],
  );
  return (
    <div className="mx-auto w-full max-w-5xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button asChild variant="ghost" size="sm" className="-ml-2">
          <Link to="/jogos">
            <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden />
            {g("editor.back")}
          </Link>
        </Button>
        {game.data && (
          <Button asChild variant="outline" size="sm" className="rounded-full">
            <Link to="/jogos/$gameId/editar" params={{ gameId }}>
              <Pencil className="mr-1.5 h-4 w-4" aria-hidden />
              {g("actions.edit")}
            </Link>
          </Button>
        )}
      </div>
      {game.isPending ? (
        <Skeleton className="h-96 rounded-3xl" />
      ) : game.isError || !playable || !check ? (
        <p className="rounded-2xl border p-6 text-center text-sm" role="alert">
          {g(
            game.error instanceof GameApiError && game.error.code === "unavailable"
              ? "unavailable"
              : "editor.loadError",
          )}
        </p>
      ) : (
        <div className="rounded-3xl border border-border/70 bg-gradient-to-b from-[#F7F3EC] to-card p-4 sm:p-8">
          <GameRunner game={playable} check={check} />
        </div>
      )}
    </div>
  );
}
