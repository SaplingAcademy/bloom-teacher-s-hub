import { createFileRoute } from "@tanstack/react-router";
import { GameEditorPage } from "@/components/games/GameEditorPage";

export const Route = createFileRoute("/_app/jogos/$gameId/editar")({
  component: function EditGame() {
    const { gameId } = Route.useParams();
    return <GameEditorPage gameId={gameId} />;
  },
});
