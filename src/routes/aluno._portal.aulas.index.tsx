import { createFileRoute } from "@tanstack/react-router";
import { StudentJourney } from "@/components/student-portal/eco/StudentJourney";

export const Route = createFileRoute("/aluno/_portal/aulas/")({ component: StudentJourney });
