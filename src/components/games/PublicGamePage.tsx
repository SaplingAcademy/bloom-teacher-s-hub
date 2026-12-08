import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Sprout } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fetchPublicGame, publicChecker } from "@/lib/games/api";
import { GameRunner } from "./GameRunner";
import { useGamesText } from "./shared";

/**
 * /jogar/$token — public, no teacher account. Reads only the playable projection through
 * interactive_game_public and checks answers through interactive_game_check inside a play opened by
 * interactive_game_start (one play per round: answers count once, limited checks, rate limits).
 */
export function PublicGamePage({ token }: { token: string }) {
  const { g } = useGamesText();
  const valid = /^[A-Za-z0-9_-]{32,128}$/.test(token);
  const game = useQuery({
    queryKey: ["public-game", token],
    queryFn: () => fetchPublicGame(token),
    enabled: valid,
    retry: 1,
    staleTime: 60_000,
  });
  const play = useMemo(() => publicChecker(token), [token]);
  return (
    <div className="min-h-dvh bg-gradient-to-b from-[#F4EBE1] via-background to-background">
      <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:py-12">
        {!valid || (game.isSuccess && !game.data) ? (
          <p className="mx-auto max-w-md rounded-3xl border bg-card p-8 text-center" role="alert">
            {g("public.notFound")}
          </p>
        ) : game.isPending ? (
          <p
            className="flex items-center justify-center gap-2 py-20 text-muted-foreground"
            role="status"
          >
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
            {g("public.loading")}
          </p>
        ) : game.isError ? (
          <div
            className="mx-auto max-w-md space-y-3 rounded-3xl border bg-card p-8 text-center"
            role="alert"
          >
            <p>{g("public.error")}</p>
            <Button variant="outline" onClick={() => void game.refetch()}>
              {g("retry")}
            </Button>
          </div>
        ) : (
          <div className="rounded-[2rem] border border-border/60 bg-card/90 p-4 shadow-sm sm:p-8">
            <GameRunner game={game.data!} check={play.check} onRestart={play.reset} />
          </div>
        )}
        <p className="mt-8 flex items-center justify-center gap-1.5 text-xs font-semibold text-muted-foreground">
          <Sprout className="h-3.5 w-3.5 text-primary" aria-hidden />
          {g("public.madeWith")}
        </p>
      </main>
    </div>
  );
}
