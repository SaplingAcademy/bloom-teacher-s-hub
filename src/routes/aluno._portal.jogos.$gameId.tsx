import { createFileRoute } from "@tanstack/react-router";
import { StudentGamePage } from "@/components/student-portal/eco/StudentGames";

export const Route = createFileRoute("/aluno/_portal/jogos/$gameId")({ component: GameRoute });

function GameRoute() {
  const { gameId } = Route.useParams();
  // a RPC confere publicação e atribuição; o gabarito nunca chega ao navegador
  return <StudentGamePage key={gameId} gameId={gameId} />;
}
