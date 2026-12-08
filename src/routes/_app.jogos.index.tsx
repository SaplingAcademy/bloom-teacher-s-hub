import { createFileRoute } from "@tanstack/react-router";
import { GamesHub } from "@/components/games/GamesHub";

// Jogos interativos do professor (galeria de modelos + jogos salvos). Dados: public.interactive_games (RLS).
export const Route = createFileRoute("/_app/jogos/")({ component: GamesHub });
