import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTurnstile } from "@/hooks/use-turnstile";
import { supabase } from "@/lib/supabase";
import { isCaptchaError, passwordSignInCredentials, readTurnstileSiteKey } from "@/lib/turnstile";
import { isStudentUser, studentEntrySession } from "@/lib/student-portal/activation";
import { StudentAuthCard } from "./StudentAuthCard";
import { TeacherSessionNotice } from "./TeacherSessionNotice";
import { usePortalText, useStudentSession } from "./use-student-portal";

export function StudentLogin() {
  const { t, lang } = usePortalText();
  const { user, loading: sessionLoading } = useStudentSession();
  const session = studentEntrySession(user, sessionLoading);
  const navigate = useNavigate();
  const turnstile = useTurnstile(readTurnstileSiteKey(), {
    action: "student_login",
    language: lang,
  });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Aluno já conectado segue para o portal. Professor conectado NUNCA é levado ao Teacher's Hub
  // a partir da tela do aluno: precisa sair antes de entrar como aluno.
  if (session === "student") return <Navigate to="/aluno" replace />;
  if (session === "teacher")
    return <TeacherSessionNotice message={t("studentPortal.session.teacherLogin")} />;

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const captchaToken = await turnstile.getToken();
      const { data, error: signInError } = await supabase.auth.signInWithPassword(
        // o token vai em options.captchaToken (no nível de cima o supabase-js o ignora)
        passwordSignInCredentials(email.trim(), password, captchaToken),
      );
      if (signInError) throw signInError;
      // A tela do aluno só abre sessão de aluno: conta de professor é desconectada aqui mesmo.
      if (!isStudentUser(data.user)) {
        await supabase.auth.signOut();
        setError(t("studentPortal.login.notStudent"));
        return;
      }
      void navigate({ to: "/aluno", replace: true });
    } catch (err) {
      setError(isCaptchaError(err) ? t("authCaptcha.failed") : t("studentPortal.login.invalid"));
    } finally {
      turnstile.reset(); // tokens são de uso único
      setBusy(false);
    }
  };

  return (
    <StudentAuthCard
      title={t("studentPortal.login.title")}
      subtitle={t("studentPortal.login.subtitle")}
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="sp-email">{t("studentPortal.login.email")}</Label>
          <Input
            id="sp-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="rounded-xl"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sp-password">{t("studentPortal.login.password")}</Label>
          <Input
            id="sp-password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="rounded-xl"
          />
        </div>
        <div ref={turnstile.containerRef} />
        {error && (
          <p className="text-sm font-medium text-red-700" role="alert">
            {error}
          </p>
        )}
        <Button
          type="submit"
          disabled={busy || !email || !password}
          className="h-11 w-full rounded-xl bg-[#163020] font-bold hover:bg-[#163020]/90"
        >
          {busy ? t("studentPortal.login.submitting") : t("studentPortal.login.submit")}
        </Button>
      </form>
      <div className="mt-6 space-y-2 text-center text-sm text-muted-foreground">
        <p>{t("studentPortal.login.help")}</p>
        <p>{t("studentPortal.login.forgot")}</p>
        <p>
          <Link to="/auth" className="font-semibold text-[#2F6B4F] hover:underline">
            {t("studentPortal.login.teacherLink")}
          </Link>
        </p>
      </div>
    </StudentAuthCard>
  );
}
