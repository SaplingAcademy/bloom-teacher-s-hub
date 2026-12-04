import { createFileRoute } from "@tanstack/react-router";
import { StudentHome } from "@/components/student-portal/StudentHome";

export const Route = createFileRoute("/aluno/_portal/")({ component: StudentHome });
