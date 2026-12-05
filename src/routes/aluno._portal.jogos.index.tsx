import { createFileRoute } from "@tanstack/react-router";
import { StudentGames } from "@/components/student-portal/eco/StudentGames";

export const Route = createFileRoute("/aluno/_portal/jogos/")({ component: StudentGames });
