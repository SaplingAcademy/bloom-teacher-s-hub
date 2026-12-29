import { useEffect, type ReactNode } from "react";
import { createFileRoute, Link, Outlet, Navigate, useNavigate, useLocation } from "@tanstack/react-router";
import { AppTopNav, APP_CONTAINER } from "@/components/layout/AppTopNav";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { useScheduledContractActivation } from "@/hooks/use-scheduled-contract-activation";
import { visitorRedirectTarget } from "@/lib/public-landing";
import { onboardingGate } from "@/lib/onboarding-status";
import { consumeReturnTo, formatReturnTo, parseReturnTo } from "@/lib/post-auth-redirect";
import { needsEmailVerification } from "@/lib/email-otp";
import { PlanUpgradeCelebration } from "@/components/bloom/PlanUpgradeCelebration";
import { TrialWelcomeModal } from "@/components/bloom/billing/TrialWelcomeModal";
import { useAccessGate } from "@/hooks/use-access-gate";
import { useLanguage } from "@/hooks/use-language";
import { appShellMode, blockedRedirectTarget, isSubscriptionRoute, pendingOnboardingStep } from "@/lib/billing/access-gate";
import { SubscriptionOnlyShell } from "@/components/bloom/billing/SubscriptionOnlyShell";
import { isImmersivePlayRoute } from "@/lib/games/play-route";
import { isStudentUser } from "@/lib/student-portal/activation";
import { LegalAcceptanceScreen, useLegalAcceptanceGate } from "@/components/legal/LegalAcceptanceGate";
import { INVITE_PATH, peekPendingInvite } from "@/lib/teacher-invites";
import { usePlan } from "@/hooks/use-plan";
import { RESTRICTED_REDIRECT_TO, restrictedModuleForPath, restrictedRouteDecision } from "@/lib/restricted-modules";

export const Route = createFileRoute("/_app")({
  component: AppLayout,
});

function AppLayout() {
  const { user, loading, profile, error, retryProfileSync, signOut } = useAuth();
  const { t } = useLanguage();
  // Card free trial model: blocks expired trials / new accounts without a subscription (data kept).
  // Bloom Student: contas de aluno nunca usam o app do professor (nem as leituras/RPCs dele).
  const isStudent = isStudentUser(user);
  const teacherId = isStudent ? undefined : user?.id;
  const accessGate = useAccessGate(teacherId);
  // Subscribe only to "is this a subscription page" (a boolean), never to the whole location: a full
  // location subscription re-renders this layout on every router update, and while it renders a
  // <Navigate> (visitor → /conheca, pending onboarding) each re-render navigates again → infinite
  // synchronous render loop (production stuck on the loading screen).
  const onSubscriptionRoute = useLocation({ select: (location) => isSubscriptionRoute(location.pathname) });
  // Where a blocked teacher goes from this path (a string, so the layout does not re-render on
  // every router update).
  const blockedTarget = useLocation({ select: (location) => blockedRedirectTarget(location.pathname) });
  const immersive = useLocation({ select: (location) => isImmersivePlayRoute(location.pathname) });
  // Scheduled contract renewals: activation fallback when the app opens (same RPC as the schedule).
  useScheduledContractActivation(teacherId);
  // Accounts created after the legal-acceptance requirement (Google, invite) accept on first access.
  const legalGate = useLegalAcceptanceGate(teacherId);

  const loadingScreen = (
      <div className="flex h-screen w-full flex-col items-center justify-center bg-[#163020] font-figtree">
        <div className="flex flex-col items-center gap-4">
          <div className="h-16 w-16 rounded-2xl bg-[#F4EBE1] flex items-center justify-center shadow-lg animate-pulse">
            <span className="font-outfit font-extrabold text-[#163020] text-3xl">B</span>
          </div>
          <div className="flex flex-col items-center mt-1">
            <h3 className="font-outfit text-xl font-bold text-white tracking-wide">Bloom</h3>
            <div className="mt-2.5 h-1 w-24 overflow-hidden rounded-full bg-emerald-900/50">
              <div className="h-full w-12 rounded-full bg-[#F4EBE1] animate-pulse" />
            </div>
          </div>
        </div>
      </div>
    );

  if (isStudent) {
    return <Navigate to="/aluno" replace />;
  }

  if (loading) {
    return loadingScreen;
  }

  if (error) {
    return (
      <div className="flex h-screen w-full flex-col items-center justify-center bg-background px-4 font-figtree select-none">
        <div className="max-w-md w-full text-center p-8 bg-card rounded-2xl border border-border shadow-lg space-y-6">
          <div className="h-16 w-16 mx-auto rounded-2xl bg-destructive/10 flex items-center justify-center text-destructive">
            <span className="font-outfit font-extrabold text-2xl">!</span>
          </div>
          <div className="space-y-2">
            <h2 className="text-2xl font-bold font-outfit text-[#163020]">Erro de Sincronização</h2>
            <p className="text-sm text-muted-foreground">
              {error?.message ||
                "Ocorreu um erro ao carregar ou criar o seu perfil de usuário no banco de dados."}
            </p>
          </div>
          <div className="flex flex-col gap-3">
            <button
              onClick={() => retryProfileSync()}
              className="w-full flex h-11 items-center justify-center rounded-xl bg-[#163020] text-white hover:bg-[#163020]/90 font-bold text-sm shadow-sm transition-colors cursor-pointer"
            >
              Tentar Novamente
            </button>
            <button
              onClick={() => signOut()}
              className="w-full flex h-11 items-center justify-center rounded-xl border border-border bg-card text-foreground hover:bg-secondary/45 font-bold text-sm shadow-sm transition-colors cursor-pointer"
            >
              Sair / Voltar ao Login
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    // Visitors of the bare root see the public product page; every other protected path (and any
    // auth round-trip carrying parameters) still goes to sign-in, exactly as before.
    const target = typeof window === "undefined"
      ? "/auth"
      : visitorRedirectTarget(window.location.pathname, window.location.search, window.location.hash);
    // Allowlisted destinations (the subscription page and its payment method) are resumed after login.
    const resume =
      target === "/auth" && typeof window !== "undefined"
        ? parseReturnTo(window.location.pathname + window.location.search)
        : null;
    if (resume) return <Navigate to="/auth" search={{ next: formatReturnTo(resume) }} replace />;
    return <Navigate to={target} replace />;
  }

  // E-mail/password account without a Supabase-confirmed address: the code screen on /auth, never
  // the app, terms, onboarding or checkout (Google sign-ins come confirmed by the provider).
  if (needsEmailVerification(user)) return <Navigate to="/auth" replace />;

  // Free access invite opened before sign-up/sign-in: activate it first, so the paywall never sends
  // an invited teacher to the checkout (/convite clears it once the database answers).
  if (!isStudentUser(user) && peekPendingInvite()) return <Navigate to={INVITE_PATH} replace />;

  if (legalGate.state === "loading") return loadingScreen;
  if (legalGate.state !== "ok") {
    return (
      <LegalAcceptanceScreen user={user} state={legalGate.state} onRetry={legalGate.refetch} onSignOut={() => void signOut()} />
    );
  }

  // Onboarding status comes only from the profile loaded from Supabase (never browser storage,
  // which logout purges): wait while it loads, never treat a missing profile as "pending".
  const gate = onboardingGate({ loading, error, profile });
  if (gate === "loading") {
    return loadingScreen;
  }
  if (gate === "pending") {
    // Accounts that must subscribe start the trial first (subscription pages below) and answer the
    // questionnaire once the database confirms it; everyone else goes to it as before.
    const step = pendingOnboardingStep({
      pending: accessGate.isPending,
      error: accessGate.isError,
      gate: accessGate.data?.gate,
    });
    if (step === "wait") return loadingScreen;
    if (step === "onboarding") return <Navigate to="/onboarding" replace />;
  }

  // Only a confirmed "ok"/"trial" gate from the database renders the platform header and menu.
  // Blocked accounts (and gate read errors) never mount AppTopNav, the mega menu, the profile or
  // any module: subscription pages use the standalone shell, everything else redirects.
  const shell = appShellMode({
    pending: accessGate.isPending,
    error: accessGate.isError,
    gate: accessGate.data?.gate,
    onSubscriptionRoute,
  });
  if (shell === "loading") return loadingScreen;
  if (shell === "error") {
    // read failure: never treated as access, never as a block of saved data — retry or sign out
    return (
      <GateScreen
        title={t("billingCheckout.gate.errorTitle")}
        body={t("billingCheckout.gate.errorBody")}
        primary={{ label: t("billingCheckout.gate.retry"), onClick: () => void accessGate.refetch() }}
        signOut={{ label: t("billingCheckout.gate.signOut"), onClick: () => void signOut() }}
      />
    );
  }
  // No confirmed subscription or trial: straight to the subscription page (start the trial or
  // subscribe), or to the restricted account area for /profile. Nothing else renders, so no teacher
  // data is read; the database blocks writes.
  if (shell === "redirect") return <Navigate to={blockedTarget} replace />;
  if (shell === "isolated") {
    return (
      <>
        <ResumeAfterAuth />
        <SubscriptionOnlyShell onSignOut={() => void signOut()}>
          <Outlet />
        </SubscriptionOnlyShell>
        <TrialWelcomeModal teacherId={user.id} />
      </>
    );
  }
  // The game play tab (opened in a new tab) shows only the game: same gates above, no platform shell.
  if (immersive) {
    return (
      <>
        <ResumeAfterAuth />
        <Outlet />
      </>
    );
  }
  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-background">
      {/* Top navigation (header + collapsible mega menu): same on every authenticated page. */}
      <ResumeAfterAuth />
      <AppTopNav />
      {/* The trial is shown only by the header pill (TrialDayPill), never by a second banner. */}
      <main className="min-h-0 flex-1 overflow-y-auto scroll-smooth pb-6 pt-9 lg:pt-10">
        <div className={cn(APP_CONTAINER)}>
          <RestrictedModuleGuard>
            <Outlet />
          </RestrictedModuleGuard>
        </div>
      </main>
      {/* Celebrates a confirmed plan upgrade once per event (database-recorded). */}
      <PlanUpgradeCelebration teacherId={user.id} />
      {/* Welcomes a free trial confirmed by the AbacatePay webhook, once per trial. */}
      <TrialWelcomeModal teacherId={user.id} />
    </div>
  );
}

/** Full-screen gate (subscription required or access check failed). Never deletes anything. */
function GateScreen({
  title,
  body,
  primary,
  signOut,
}: {
  title: string;
  body: string;
  primary: { label: string; onClick?: () => void; to?: "/assinatura" };
  signOut: { label: string; onClick: () => void };
}) {
  const primaryClass =
    "w-full flex h-11 items-center justify-center rounded-xl bg-[#163020] text-white hover:bg-[#163020]/90 font-bold text-sm shadow-sm transition-colors cursor-pointer";
  return (
    <div className="flex h-screen w-full flex-col items-center justify-center bg-background px-4 font-figtree">
      <div className="max-w-md w-full text-center p-8 bg-card rounded-2xl border border-border shadow-lg space-y-6">
        <div className="h-16 w-16 mx-auto rounded-2xl bg-[#F4EBE1] flex items-center justify-center">
          <span className="font-outfit font-extrabold text-[#163020] text-3xl">B</span>
        </div>
        <div className="space-y-2">
          <h2 className="text-2xl font-bold font-outfit text-[#163020]">{title}</h2>
          <p className="text-sm text-muted-foreground">{body}</p>
        </div>
        <div className="flex flex-col gap-3">
          {primary.to ? (
            <Link to={primary.to} className={primaryClass}>
              {primary.label}
            </Link>
          ) : (
            <button type="button" onClick={primary.onClick} className={primaryClass}>
              {primary.label}
            </button>
          )}
          <button
            type="button"
            onClick={signOut.onClick}
            className="w-full flex h-11 items-center justify-center rounded-xl border border-border bg-card text-foreground hover:bg-secondary/45 font-bold text-sm shadow-sm transition-colors cursor-pointer"
          >
            {signOut.label}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Single use: after sign-in (and onboarding), opens the allowlisted destination saved by /auth. */
function ResumeAfterAuth() {
  const navigate = useNavigate();
  useEffect(() => {
    const target = consumeReturnTo();
    if (target) navigate({ to: target.to, search: target.metodo ? { metodo: target.metodo } : {}, replace: true });
  }, [navigate]);
  return null;
}

/**
 * Community and Bloom Academy are temporarily closed ("Em breve"): their pages, by menu, direct URL,
 * old links or notifications, send regular users to the Overview; super_admin keeps access. While the
 * role loads nothing of the module renders, and an unreadable role never opens it (fail closed).
 * Selects only the module id (a string), never the whole location, so the layout does not re-render
 * on every router update (see the note in AppLayout).
 */
function RestrictedModuleGuard({ children }: { children: ReactNode }) {
  const module = useLocation({ select: (location) => restrictedModuleForPath(location.pathname) });
  const { isSuperAdmin, isLoading, error } = usePlan();
  const decision = restrictedRouteDecision({ module, isSuperAdmin, roleLoading: isLoading, roleError: Boolean(error) });
  if (decision === "wait") return null;
  if (decision === "redirect") return <Navigate to={RESTRICTED_REDIRECT_TO} replace />;
  return <>{children}</>;
}
