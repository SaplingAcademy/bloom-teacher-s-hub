import { createFileRoute, Link, Navigate, Outlet } from "@tanstack/react-router";
import { StudentShell } from "@/components/student-portal/StudentShell";
import { StudentAuthCard } from "@/components/student-portal/StudentAuthCard";
import { usePortalText, useStudentSession } from "@/components/student-portal/use-student-portal";

export const Route = createFileRoute("/aluno/_portal")({
  head: () => ({
    meta: [{ title: "Bloom Student" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  component: StudentPortalLayout,
});

/**
 * Guarda de navegação do aluno. A autorização real fica no banco: as RPCs student_portal_*
 * exigem JWT de aluno com conta ativa, e as tabelas recusam leitura/gravação direta de alunos.
 */
function StudentPortalLayout() {
  const { t } = usePortalText();
  const { user, loading, isStudent } = useStudentSession();
  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#FAF6F0]" role="status">
        <span className="sr-only">{t("studentPortal.common.loading")}</span>
        <div className="h-12 w-12 animate-pulse rounded-2xl bg-[#163020]" aria-hidden />
      </div>
    );
  }
  if (!user) return <Navigate to="/aluno/entrar" replace />;
  if (!isStudent) {
    return (
      <StudentAuthCard
        title={t("studentPortal.brand")}
        subtitle={t("studentPortal.login.notStudent")}
      >
        <Link to="/" className="font-semibold text-[#2F6B4F] hover:underline">
          {t("studentPortal.login.teacherLink")}
        </Link>
      </StudentAuthCard>
    );
  }
  return (
    <StudentShell>
      <Outlet />
    </StudentShell>
  );
}
