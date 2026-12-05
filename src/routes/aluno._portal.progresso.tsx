import { createFileRoute } from "@tanstack/react-router";
import { StudentProgress } from "@/components/student-portal/StudentProgress";

export const Route = createFileRoute("/aluno/_portal/progresso")({ component: StudentProgress });
