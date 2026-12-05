import { createFileRoute } from "@tanstack/react-router";
import { StudentLessonPage } from "@/components/student-portal/eco/StudentLessonPage";

export const Route = createFileRoute("/aluno/_portal/aulas/$eventId")({ component: LessonRoute });

function LessonRoute() {
  const { eventId } = Route.useParams();
  // o ID da URL só é parâmetro da RPC, que confere no banco se a aula é visível ao aluno
  return <StudentLessonPage key={eventId} eventId={eventId} />;
}
