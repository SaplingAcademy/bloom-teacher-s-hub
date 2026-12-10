import { createFileRoute } from "@tanstack/react-router";
import { TeacherStudentPortal } from "@/components/student-portal/teacher/TeacherStudentPortal";

// Menu (coluna Negócios) quando student_portal_available() confirma o módulo ligado; acesso decidido no banco (paywall), nunca pelo plano.
export const Route = createFileRoute("/_app/portal-aluno")({ component: TeacherStudentPortal });
