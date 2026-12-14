import { createFileRoute, Navigate } from "@tanstack/react-router";
import { GameEditorPage } from "@/components/games/GameEditorPage";
import { isLanguageCode } from "@/lib/games/blueprint";
import { isGameKind } from "@/lib/games/types";

export const Route = createFileRoute("/_app/jogos/novo/$kind")({
  // `idioma`: content language preselected from the library filter (the teacher can change it).
  validateSearch: (search: Record<string, unknown>): { idioma?: string } =>
    isLanguageCode(search.idioma) ? { idioma: search.idioma } : {},
  component: function NewGame() {
    const { kind } = Route.useParams();
    const { idioma } = Route.useSearch();
    if (!isGameKind(kind)) return <Navigate to="/jogos" replace />;
    return <GameEditorPage kind={kind} initialLanguage={idioma} />;
  },
});
