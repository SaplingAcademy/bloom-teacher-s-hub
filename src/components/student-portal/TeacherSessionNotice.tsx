import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { StudentAuthCard } from "./StudentAuthCard";
import { usePortalText, useStudentSession } from "./use-student-portal";

/**
 * Sessão de professor aberta no mesmo navegador em que se ativa/entra como aluno. As telas do aluno
 * nunca seguem para o Teacher's Hub nem misturam as contas: pedem para sair antes (o professor
 * escolhe), e o fluxo do aluno continua depois, já sem a sessão do professor.
 */
export function TeacherSessionNotice({ message }: { message: string }) {
  const { t } = usePortalText();
  const { signOut } = useStudentSession();
  const [busy, setBusy] = useState(false);
  return (
    <StudentAuthCard title={t("studentPortal.session.teacherTitle")}>
      <p className="text-sm text-foreground/85" role="status">
        {message}
      </p>
      <Button
        className="mt-6 h-11 w-full rounded-xl bg-[#163020] font-bold hover:bg-[#163020]/90"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await signOut();
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? t("studentPortal.session.signingOut") : t("studentPortal.session.signOut")}
      </Button>
      <p className="mt-4 text-center text-sm">
        <Link to="/" className="font-semibold text-[#2F6B4F] hover:underline">
          {t("studentPortal.session.backToHub")}
        </Link>
      </p>
    </StudentAuthCard>
  );
}
