import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Gift, Loader2, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { needsEmailVerification } from "@/lib/email-otp";
import { isStudentUser } from "@/lib/student-portal/activation";
import { fmt } from "@/lib/i18n";
import { ACCESS_GATE_QUERY_KEY } from "@/lib/billing/access-gate";
import { PLAN_QUERY_KEY } from "@/hooks/use-plan";
import {
  activateTeacherInvite,
  clearPendingInvite,
  inviteTokenFromHash,
  keepsPendingInvite,
  MY_TEACHER_INVITE_QUERY_KEY,
  peekPendingInvite,
  rememberPendingInvite,
  type InviteActivationResult,
} from "@/lib/teacher-invites";

type Phase =
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "signedOut" }
  | { kind: "verify" }
  | { kind: "activating" }
  | { kind: "result"; result: InviteActivationResult }
  | { kind: "error" };

/**
 * /convite#convite=<código>: o professor entra (ou cria a conta) com o e-mail convidado e o banco
 * ativa o acesso gratuito (teacher_invite_activate). Nenhum cartão, nenhum checkout: esta página
 * nunca leva à assinatura. O código fica no navegador até a ativação, para sobreviver ao cadastro
 * e à confirmação do e-mail; o _app e o /auth trazem o professor de volta para cá.
 */
export function TeacherInviteActivate() {
  const { t, lang } = useLanguage();
  const { user, loading, signOut } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const attempted = useRef<string | null>(null);

  // código do fragmento → navegador; o fragmento sai da barra de endereços
  useEffect(() => {
    const fromHash = inviteTokenFromHash(window.location.hash);
    if (fromHash) {
      rememberPendingInvite(fromHash);
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    setToken(fromHash ?? peekPendingInvite());
  }, []);

  useEffect(() => {
    if (token === undefined || loading) return;
    if (!token) return setPhase({ kind: "missing" });
    if (!user) return setPhase({ kind: "signedOut" });
    if (isStudentUser(user)) {
      return setPhase({ kind: "result", result: { ok: false, code: "not_teacher", accessEndsAt: null, invitedEmail: null } });
    }
    if (needsEmailVerification(user)) return setPhase({ kind: "verify" });
    const attemptKey = `${user.id}:${token}`;
    if (attempted.current === attemptKey) return;
    attempted.current = attemptKey;
    setPhase({ kind: "activating" });
    activateTeacherInvite(token)
      .then(async (result) => {
        if (!keepsPendingInvite(result.code)) clearPendingInvite();
        if (result.ok) {
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ACCESS_GATE_QUERY_KEY(user.id) }),
            queryClient.invalidateQueries({ queryKey: PLAN_QUERY_KEY(user.id) }),
            queryClient.invalidateQueries({ queryKey: MY_TEACHER_INVITE_QUERY_KEY(user.id) }),
          ]);
        }
        setPhase({ kind: "result", result });
      })
      .catch(() => setPhase({ kind: "error" }));
  }, [token, user, loading, queryClient]);

  const date = (iso: string | null) =>
    iso ? new Intl.DateTimeFormat(lang === "en" ? "en" : "pt-BR", { dateStyle: "long" }).format(new Date(iso)) : "—";
  const retry = () => {
    attempted.current = null;
    setToken(peekPendingInvite());
  };
  const switchAccount = async () => {
    attempted.current = null;
    await signOut();
    setPhase({ kind: "signedOut" });
  };

  let body: React.ReactNode;
  if (phase.kind === "loading" || phase.kind === "activating") {
    body = (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        {phase.kind === "activating" ? t("teacherInvites.page.activating") : null}
      </p>
    );
  } else if (phase.kind === "missing") {
    body = <Notice tone="warn" text={t("teacherInvites.page.missing")} />;
  } else if (phase.kind === "signedOut") {
    body = (
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">{t("teacherInvites.page.signupHint")}</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button asChild className="h-11 flex-1 rounded-xl" data-testid="invite-signup">
            <Link to="/auth" search={{ mode: "signup" }}>{t("teacherInvites.page.createAccount")}</Link>
          </Button>
          <Button asChild variant="outline" className="h-11 flex-1 rounded-xl" data-testid="invite-signin">
            <Link to="/auth">{t("teacherInvites.page.signIn")}</Link>
          </Button>
        </div>
      </div>
    );
  } else if (phase.kind === "verify") {
    body = (
      <div className="space-y-4">
        <Notice tone="info" text={t("teacherInvites.page.verifyEmail")} />
        <Button asChild className="h-11 w-full rounded-xl"><Link to="/auth">{t("teacherInvites.page.goToAuth")}</Link></Button>
      </div>
    );
  } else if (phase.kind === "error") {
    body = (
      <div className="space-y-4">
        <Notice tone="warn" text={t("teacherInvites.page.error")} />
        <Button className="h-11 w-full rounded-xl" onClick={retry}>{t("teacherInvites.page.retry")}</Button>
      </div>
    );
  } else if (phase.result.ok) {
    body = (
      <div className="space-y-4" data-testid="invite-activated">
        <p className="flex items-center gap-2 font-display text-lg font-bold text-foreground">
          <CheckCircle2 className="h-5 w-5 text-[#4E6B1D]" aria-hidden />
          {t("teacherInvites.page.activatedTitle")}
        </p>
        <p className="text-sm text-muted-foreground">{fmt(t("teacherInvites.page.activatedBody"), date(phase.result.accessEndsAt))}</p>
        <Button className="h-11 w-full rounded-xl" onClick={() => void navigate({ to: "/", replace: true })}>
          {t("teacherInvites.page.continue")}
        </Button>
      </div>
    );
  } else {
    const { code, invitedEmail } = phase.result;
    const text =
      code === "email_mismatch"
        ? invitedEmail
          ? fmt(t("teacherInvites.page.codes.email_mismatch"), invitedEmail)
          : t("teacherInvites.page.codes.email_mismatch_plain")
        : t(`teacherInvites.page.codes.${code}`);
    body = (
      <div className="space-y-4" data-testid="invite-refused" data-code={code}>
        <Notice tone="warn" text={text} />
        {code === "email_mismatch" ? (
          <Button className="h-11 w-full rounded-xl" onClick={() => void switchAccount()}>{t("teacherInvites.page.signOut")}</Button>
        ) : code === "email_not_verified" ? (
          <Button asChild className="h-11 w-full rounded-xl"><Link to="/auth">{t("teacherInvites.page.goToAuth")}</Link></Button>
        ) : (
          <Button variant="outline" className="h-11 w-full rounded-xl" onClick={() => void navigate({ to: "/", replace: true })}>
            {t("teacherInvites.page.home")}
          </Button>
        )}
      </div>
    );
  }

  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-[#F4F1E8] px-4 py-10">
      <section className="w-full max-w-md rounded-3xl border border-black/5 bg-white p-7 shadow-sm" aria-labelledby="invite-title">
        <span className="mb-4 inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-[#E8EFD5] text-[#4E6B1D]">
          <Gift className="h-5 w-5" aria-hidden />
        </span>
        <h1 id="invite-title" className="font-display text-2xl font-bold text-foreground">{t("teacherInvites.page.title")}</h1>
        <p className="mb-6 mt-2 text-sm text-muted-foreground">{t("teacherInvites.page.intro")}</p>
        {body}
      </section>
    </main>
  );
}

function Notice({ tone, text }: { tone: "warn" | "info"; text: string }) {
  return (
    <p
      role={tone === "warn" ? "alert" : "status"}
      className={`flex gap-2 rounded-xl px-3 py-2.5 text-sm ${tone === "warn" ? "bg-amber-50 text-amber-900" : "bg-[#EEF3E2] text-[#2F4114]"}`}
    >
      {tone === "warn" ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> : null}
      <span>{text}</span>
    </p>
  );
}
