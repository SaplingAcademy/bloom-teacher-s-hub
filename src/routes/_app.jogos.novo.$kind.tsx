import { createFileRoute, Navigate } from "@tanstack/react-router";
import { GameEditorPage } from "@/components/games/GameEditorPage";
import { isGameKind } from "@/lib/games/types";

export const Route = createFileRoute("/_app/jogos/novo/$kind")({
  component: function NewGame() {
    const { kind } = Route.useParams();
    if (!isGameKind(kind)) return <Navigate to="/jogos" replace />;
    return <GameEditorPage kind={kind} />;
  },
});
