import { createFileRoute } from "@tanstack/react-router";
import { StudentLibrary } from "@/components/student-portal/StudentLibrary";

export const Route = createFileRoute("/aluno/_portal/biblioteca")({ component: StudentLibrary });
