import { createFileRoute } from "@tanstack/react-router";
import { TeacherStudentPortal } from "@/components/student-portal/teacher/TeacherStudentPortal";

// Rota fora dos menus (piloto): disponibilidade decidida no banco por student_portal_available().
export const Route = createFileRoute("/_app/portal-aluno")({ component: TeacherStudentPortal });
