import { createFileRoute } from "@tanstack/react-router";
import { GamePlayPage } from "@/components/games/GamePlayPage";

export const Route = createFileRoute("/_app/jogos/$gameId/jogar")({
  component: function PlayGame() {
    const { gameId } = Route.useParams();
    return <GamePlayPage gameId={gameId} />;
  },
});
