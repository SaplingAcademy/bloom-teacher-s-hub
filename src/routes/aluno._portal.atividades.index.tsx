import { createFileRoute } from "@tanstack/react-router";
import { StudentActivities } from "@/components/student-portal/StudentActivities";

export const Route = createFileRoute("/aluno/_portal/atividades/")({
  component: StudentActivities,
});
