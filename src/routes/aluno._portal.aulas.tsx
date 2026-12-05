import { createFileRoute } from "@tanstack/react-router";
import { StudentLessons } from "@/components/student-portal/StudentLessons";

export const Route = createFileRoute("/aluno/_portal/aulas")({ component: StudentLessons });
