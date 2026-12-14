import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { GamesLibrary } from "@/components/games/GamesLibrary";
import { parseLibrarySearch, type LibrarySearch } from "@/lib/games/blueprint";

// Biblioteca de jogos educacionais (Explorar, Meus jogos, Favoritos, Comunidade + filtro de idioma).
// Dados: public.interactive_games (RLS) + RPCs game_library_* (docs/migrations/20261228120000_games_library_manual.sql).
export const Route = createFileRoute("/_app/jogos/")({
  validateSearch: (search: Record<string, unknown>): LibrarySearch => parseLibrarySearch(search),
  component: function GamesLibraryRoute() {
    const search = Route.useSearch();
    const navigate = useNavigate({ from: "/jogos/" });
    return <GamesLibrary search={search} onSearch={(next) => void navigate({ search: next, replace: true })} />;
  },
});
