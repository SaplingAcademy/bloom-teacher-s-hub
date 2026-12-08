import { createFileRoute } from "@tanstack/react-router";
import { PublicGamePage } from "@/components/games/PublicGamePage";

// Link público de um jogo compartilhado (sem conta). Fora do layout autenticado; não indexar.
export const Route = createFileRoute("/jogar/$token")({
  head: () => ({
    meta: [
      { title: "Jogo · Bloom" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: function PublicGame() {
    const { token } = Route.useParams();
    return <PublicGamePage token={token} />;
  },
});
