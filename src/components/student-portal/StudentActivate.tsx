import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTurnstile } from "@/hooks/use-turnstile";
import { supabase } from "@/lib/supabase";
import { passwordSignInCredentials, readTurnstileSiteKey } from "@/lib/turnstile";
import {
  isStudentUser,
  normalizeStudentCode,
  readCodeFromHash,
  studentEntrySession,
  toActivationErrorCode,
  validateStudentPassword,
} from "@/lib/student-portal/activation";
import { activateStudentAccess } from "@/lib/student-portal/activation.functions";
import { StudentAuthCard } from "./StudentAuthCard";
import { TeacherSessionNotice } from "./TeacherSessionNotice";
import { usePortalText, useStudentSession } from "./use-student-portal";

export function StudentActivate() {
  const { t, lang } = usePortalText();
  const navigate = useNavigate();
  const { user, loading: sessionLoading } = useStudentSession();
  const session = studentEntrySession(user, sessionLoading);
  const turnstile = useTurnstile(readTurnstileSiteKey(), {
    action: "student_activate",
    language: lang,
  });
  const [code, setCode] = useState("");
  const [codeFromLink, setCodeFromLink] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<"signedIn" | "manual" | null>(null);

  useEffect(() => {
    const fromHash = readCodeFromHash(window.location.hash);
    if (fromHash) {
      setCode(fromHash);
      setCodeFromLink(true);
      // tira o código da barra de endereços e do histórico
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, []);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const normalized = normalizeStudentCode(code);
    if (!normalized) return setError(t("studentPortal.activate.errors.INVALID_CODE"));
    if (!validateStudentPassword(password))
      return setError(t("studentPortal.activate.errors.INVALID_PASSWORD"));
    if (password !== confirm) return setError(t("studentPortal.activate.mismatch"));
    setBusy(true);
    try {
      const result = await activateStudentAccess({ data: { code: normalized, password } });
      setCode("");
      try {
        const captchaToken = await turnstile.getToken();
        const { data, error: signInError } = await supabase.auth.signInWithPassword(
          passwordSignInCredentials(result.email, password, captchaToken),
        );
        if (signInError) throw signInError;
        // só segue para o portal com uma sessão de aluno; nunca para o Teacher's Hub
        if (!isStudentUser(data.user)) {
          await supabase.auth.signOut();
          throw new Error("not_student_session");
        }
        setDone("signedIn");
        void navigate({ to: "/aluno", replace: true });
      } catch {
        setDone("manual");
      } finally {
        turnstile.reset();
      }
    } catch (err) {
      setError(t(`studentPortal.activate.errors.${toActivationErrorCode(err)}`));
    } finally {
      setBusy(false);
    }
  };

  // Sessão de professor aberta neste navegador: sair antes (o código digitado/colado continua aqui).
  if (!done && session === "teacher")
    return <TeacherSessionNotice message={t("studentPortal.session.teacherActivate")} />;

  if (done) {
    return (
      <StudentAuthCard title={t("studentPortal.activate.title")}>
        <p className="text-sm text-foreground/85" role="status">
          {done === "signedIn"
            ? t("studentPortal.activate.success")
            : t("studentPortal.activate.successManual")}
        </p>
        {done === "manual" && (
          <Button
            asChild
            className="mt-6 h-11 w-full rounded-xl bg-[#163020] font-bold hover:bg-[#163020]/90"
          >
            <Link to="/aluno/entrar">{t("studentPortal.activate.goToLogin")}</Link>
          </Button>
        )}
      </StudentAuthCard>
    );
  }

  return (
    <StudentAuthCard
      title={t("studentPortal.activate.title")}
      subtitle={t("studentPortal.activate.subtitle")}
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        {!codeFromLink && (
          <div className="space-y-1.5">
            <Label htmlFor="sp-code">{t("studentPortal.activate.codeLabel")}</Label>
            <Input
              id="sp-code"
              autoComplete="off"
              spellCheck={false}
              placeholder={t("studentPortal.activate.codePlaceholder")}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="rounded-xl font-mono text-xs"
            />
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="sp-new-password">{t("studentPortal.activate.password")}</Label>
          <Input
            id="sp-new-password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-describedby="sp-password-rules"
            className="rounded-xl"
          />
          <p id="sp-password-rules" className="text-xs text-muted-foreground">
            {t("studentPortal.activate.rules")}
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="sp-confirm">{t("studentPortal.activate.confirm")}</Label>
          <Input
            id="sp-confirm"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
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
          disabled={busy}
          className="h-11 w-full rounded-xl bg-[#163020] font-bold hover:bg-[#163020]/90"
        >
          {busy ? t("studentPortal.activate.submitting") : t("studentPortal.activate.submit")}
        </Button>
      </form>
      <p className="mt-6 text-center text-sm">
        <Link to="/aluno/entrar" className="font-semibold text-[#2F6B4F] hover:underline">
          {t("studentPortal.login.submit")}
        </Link>
      </p>
    </StudentAuthCard>
  );
}
