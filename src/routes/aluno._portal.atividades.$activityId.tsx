import { createFileRoute } from "@tanstack/react-router";
import { StudentActivityPage } from "@/components/student-portal/StudentActivityPage";

export const Route = createFileRoute("/aluno/_portal/atividades/$activityId")({
  component: ActivityRoute,
});

function ActivityRoute() {
  const { activityId } = Route.useParams();
  // o ID da URL só é usado como parâmetro da RPC, que confere a atribuição no banco
  return <StudentActivityPage key={activityId} activityId={activityId} />;
}
