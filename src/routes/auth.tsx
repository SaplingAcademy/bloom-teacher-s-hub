import { reportUserError, toUserMessage } from "@/lib/user-error";
import { useState, useEffect, useRef } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/lib/supabase";
import { useLanguage } from "@/hooks/use-language";
import { t as i18nT } from "@/lib/i18n";
import { Mail, Lock, User, ArrowRight, ShieldCheck, Check, Circle } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BloomMark } from "@/components/bloom/Logo";

import { z } from "zod";
import { onboardingGate, postLoginDestination } from "@/lib/onboarding-status";
import { rememberReturnTo } from "@/lib/post-auth-redirect";
import { INVITE_PATH, peekPendingInvite } from "@/lib/teacher-invites";
import { EmailCodeForm } from "@/components/auth/EmailCodeForm";
import { markSignupCodeSent, needsEmailVerification, SIGNUP_CODE_SENT_AT_KEY } from "@/lib/email-otp";
import { clearOAuthPending, consumeOAuthPending, markOAuthPending, oauthErrorKey, oauthRedirectUrl } from "@/lib/oauth-callback";
import { clearInitialPasswordLink, initialPasswordLink, isExpiredLinkError, type PasswordLinkType } from "@/lib/auth-link";
import { isCaptchaError, readTurnstileSiteKey, withCaptcha } from "@/lib/turnstile";
import { useTurnstile, type TurnstileController } from "@/hooks/use-turnstile";
import { LegalAcceptanceCheckbox } from "@/components/legal/LegalAcceptanceCheckbox";
import {
  forgetOAuthLegalIntent,
  isPublicSignupReady,
  legalSignupMetadata,
  rememberOAuthLegalIntent,
} from "@/lib/legal-documents";

const authSearchSchema = z.object({
  error: z.string().optional(),
  error_code: z.string().optional(),
  error_description: z.string().optional(),
  code: z.string().optional(),
  type: z.string().optional(),
  token_hash: z.string().optional(),
  // Shareable entry point: /auth?mode=login (default) or /auth?mode=signup opens the create-account view.
  mode: z.string().optional(),
  // Destination to resume after sign-in/sign-up; validated against an allowlist (post-auth-redirect.ts).
  next: z.string().optional(),
});

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Sign in · Bloom" },
      { name: "description", content: "Access your Bloom account to organize your teaching routine, for teachers of any subject." },
      { property: "og:title", content: "Sign in · Bloom" },
      { property: "og:description", content: "Access your Bloom account to organize your teaching routine, for teachers of any subject." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      // Bloom's public typography (titles: Bricolage Grotesque, text/UI: Schibsted Grotesk), as on /conheca
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,400..800&family=Schibsted+Grotesk:wght@400..800&display=swap",
      },
    ],
  }),
  validateSearch: (search) => authSearchSchema.parse(search),
  component: AuthPage,
});

const translations = {
  en: {
    titleSignIn: "It's a pleasure to have you here!",
    titleSignUp: "Create your account",
    subtitleSignUp: "Start managing your language teaching business today",
    titleReset: "Reset your password",
    subtitleReset: "Enter your email to receive a password reset link",
    emailLabel: "Email address",
    emailPlaceholder: "name@example.com",
    passwordLabel: "Password",
    passwordPlaceholder: "••••••••",
    nameLabel: "Full Name",
    namePlaceholder: "Jane Doe",
    btnSignIn: "Log in",
    btnSignUp: "Create account",
    btnReset: "Send reset link",
    haveAccount: "Already have an account? Log in",
    noAccount: "Don't have an account? Sign up",
    forgotPassword: "Forgot your password?",
    backToLogin: "Back to log in",
    errorHeader: "Authentication error",
    signUpSuccess: "Account created! Check your email to confirm registration.",
    signInSuccess: "Welcome back to Bloom!",
    resetSuccess: "Password reset link sent to your email.",
    loadingText: "Processing...",
    brandingTitle: "Bloom",
    brandingSubtitle: "The all-in-one workspace built for independent teachers of any subject.",
    brandingStatTeachers: "Every part of your business, all in one place.",
    brandingStatClasses: "Students, scheduling, lessons, and finances growing together.",
    confirmPasswordLabel: "Confirm Password",
    confirmPasswordPlaceholder: "••••••••",
    passwordsDontMatch: "Passwords do not match",
    reqLength: "At least 8 characters",
    reqUppercase: "At least 1 uppercase letter",
    reqLowercase: "At least 1 lowercase letter",
    reqNumber: "At least 1 number",
    reqSpecial: "At least 1 special character (e.g. ! @ # $ % & *)",
    reqMatch: "Passwords match",
    googleBtn: "Continue with Google",
    orDivider: "or",
  },
  pt: {
    titleSignIn: "É um prazer ter você aqui!",
    titleSignUp: "Crie sua conta",
    subtitleSignUp: "Comece a gerenciar suas aulas e alunos hoje mesmo",
    titleReset: "Recuperar senha",
    subtitleReset: "Digite seu e-mail para receber um link de redefinição",
    emailLabel: "Endereço de e-mail",
    emailPlaceholder: "nome@exemplo.com",
    passwordLabel: "Senha",
    passwordPlaceholder: "••••••••",
    nameLabel: "Nome Completo",
    namePlaceholder: "Maria Silva",
    btnSignIn: "Entrar",
    btnSignUp: "Criar conta",
    btnReset: "Enviar link de recuperação",
    haveAccount: "Já tem uma conta? Faça login",
    noAccount: "Não tem uma conta? Cadastre-se",
    forgotPassword: "Esqueceu sua senha?",
    backToLogin: "Voltar para o login",
    errorHeader: "Erro de autenticação",
    signUpSuccess: "Conta criada! Verifique seu e-mail para confirmar o cadastro.",
    signInSuccess: "Bem-vindo de volta ao Bloom!",
    resetSuccess: "Link de recuperação enviado para o seu e-mail.",
    loadingText: "Processando...",
    brandingTitle: "Bloom",
    brandingSubtitle:
      "O espaço de trabalho completo para professores independentes — de qualquer disciplina.",
    brandingStatTeachers: "Todas as ramificações do seu negócio em um só lugar.",
    brandingStatClasses: "Alunos, agenda, aulas e finanças crescendo juntas.",
    confirmPasswordLabel: "Confirmar Senha",
    confirmPasswordPlaceholder: "••••••••",
    passwordsDontMatch: "As senhas não coincidem",
    reqLength: "Mínimo de 8 caracteres",
    reqUppercase: "Pelo menos 1 letra maiúscula",
    reqLowercase: "Pelo menos 1 letra minúscula",
    reqNumber: "Pelo menos 1 número",
    reqSpecial: "Pelo menos 1 caractere especial (ex.: ! @ # $ % & *)",
    reqMatch: "As senhas são idênticas",
    googleBtn: "Continuar com o Google",
    orDivider: "ou",
  },
};
type AuthView =
  | "signin"
  | "signup"
  | "reset"
  | "unconfirmed"
  | "confirmed_success"
  | "confirmed_error"
  // Password links (recovery / invite): choose a new password, then confirmation or link error.
  | "set_password"
  | "password_updated"
  | "link_error";

/** Views the "already signed in" redirect must leave alone (a password link signs the user in). */
const STAY_ON_AUTH_VIEWS: readonly AuthView[] = [
  "confirmed_success",
  "confirmed_error",
  "unconfirmed",
  "set_password",
  "password_updated",
  "link_error",
  // Recovery opened with the signed-in account's own e-mail (see handleRequestNewLink).
  "reset",
];

/** Minimal shape check for an e-mail taken from a verified account (never from URL parameters). */
function isPlausibleEmail(value: unknown): value is string {
  return typeof value === "string" && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function mapSupabaseAuthError(err: any, lang: "pt" | "en"): string {
  const tr = (key: string) => i18nT(key, lang);
  if (!err) return "";
  // Before the other checks: a rejected CAPTCHA token is never a credentials problem.
  if (isCaptchaError(err)) return tr("authCaptcha.failed");
  const msg = err.message?.toLowerCase() || "";
  const status = err.status;

  if (msg.includes("invalid login credentials") || msg.includes("invalid credentials")) {
    return tr("auditUi.invalidEmailOrPassword");
  }
  if (msg.includes("email not confirmed")) {
    return tr("auditUi.emailNotVerifiedYetPleaseCheckYour");
  }
  if (msg.includes("signup is disabled") || msg.includes("signups not allowed")) {
    return tr("auditUi.publicRegistrationIsDisabledBloomIsCurrently");
  }
  if (status === 429 || msg.includes("rate limit") || msg.includes("too many requests")) {
    return tr("auditUi.tooManyRequestsPleaseWaitBeforeTrying");
  }
  if (msg.includes("token has expired") || msg.includes("invalid token") || msg.includes("link is invalid")) {
    return tr("auditUi.theLinkHasExpiredOrIsInvalid");
  }
  if (msg.includes("user already registered") || msg.includes("already registered")) {
    return tr("auditUi.thisEmailIsAlreadyRegisteredPleaseTry");
  }
  if (msg.includes("should be different from the old password") || err.code === "same_password") {
    return tr("passwordSetup.samePassword");
  }
  if (err.code === "weak_password" || msg.includes("weak password") || msg.includes("password should")) {
    return tr("passwordSetup.weakPassword");
  }
  if (err.code === "session_not_found" || msg.includes("auth session missing")) {
    return tr("passwordSetup.sessionMissing");
  }
  return err.message || (tr("auditUi.authenticationError"));
}

/*
 * The "o" of the highlighted word is Bloom's original flower icon (public/auth/bloom-flower.png: the
 * supplied artwork, unchanged, with only the outer white background removed). Sized like a round
 * lowercase letter, keeping the image's own proportions, sitting on the baseline.
 */
function FlowerO() {
  return (
    <img
      src="/auth/bloom-flower.png"
      alt=""
      aria-hidden="true"
      width={659}
      height={650}
      draggable={false}
      className="mx-[0.02em] inline-block h-[0.7em] w-auto align-[-0.05em]"
    />
  );
}

/** Highlighted word with its first "o" replaced by the flower (the word itself is kept for assistive tech). */
function FlowerWord({ word }: { word: string }) {
  const i = word.toLowerCase().indexOf("o");
  if (i < 0) return <>{word}</>;
  return (
    <span className="whitespace-nowrap">
      {word.slice(0, i)}
      <FlowerO />
      {word.slice(i + 1)}
    </span>
  );
}

function AuthPage() {
  const { user, loading: authLoading, profile, error: authError, setLocalUser, signOut } = useAuth();
  // Onboarding status only from the profile loaded from Supabase (see onboarding-status.ts).
  const gate = onboardingGate({ loading: authLoading, error: authError, profile });
  const { lang, t: tr } = useLanguage();
  // Bot protection (Cloudflare Turnstile, Managed, invisible when possible) for e-mail/password sign-in,
  // password recovery and confirmation resend. Inert without VITE_TURNSTILE_SITE_KEY; Supabase
  // validates the token server-side once CAPTCHA is enabled in its dashboard.
  const turnstile = useTurnstile(readTurnstileSiteKey(), {
    action: "auth",
    language: lang === "pt" ? "pt-br" : "en",
  });
  const navigate = useNavigate();
  const searchParams = Route.useSearch();
  const {
    error: urlError,
    error_description: urlErrorDescription,
    code: urlCode,
    type: urlType,
    token_hash: urlTokenHash,
    mode: urlMode,
    next: urlNext,
  } = searchParams;

  // Kept on the device (allowlisted path only) so it survives Google sign-in and e-mail confirmation;
  // the app layout resumes it once the teacher is signed in and past onboarding.
  // The plan picked on the landing page travels in that saved destination (e.g. /assinatura?metodo=…);
  // sign-up shows no plan/price reminder. Client-only (no SSR mismatch).
  useEffect(() => {
    if (urlNext) rememberReturnTo(urlNext);
  }, [urlNext]);
  const callbackProcessedRef = useRef<boolean>(false);

  // Password link (recovery / invite) that opened this tab, captured before supabase-js cleared the URL.
  const [passwordLinkType, setPasswordLinkType] = useState<PasswordLinkType | null>(
    () => initialPasswordLink()?.type ?? null,
  );
  // The set-password form is enabled only after the link has been validated (session from the link).
  const [passwordLinkReady, setPasswordLinkReady] = useState(false);
  const [linkErrorMsg, setLinkErrorMsg] = useState("");
  // Shown on the login form when a new recovery link needs the teacher to type their e-mail first.
  const [askEmailForNewLink, setAskEmailForNewLink] = useState(false);
  // Inline error under the login e-mail when "Forgot your password?" is clicked without a valid e-mail.
  const [forgotEmailError, setForgotEmailError] = useState("");
  // E-mail pre-filled on the login form after a new password is saved (local state only).
  const prefillEmailRef = useRef("");

  const [view, setView] = useState<AuthView>(() => {
    // Starts on the set-password screen so the "signed in" redirect never skips it.
    if (initialPasswordLink()) return "set_password";
    if (typeof window !== "undefined") {
      const savedView = sessionStorage.getItem("bloom.auth.view");
      if (savedView === "unconfirmed") return "unconfirmed";
    }
    return urlMode === "signup" ? "signup" : "signin";
  });
  const [confirmationErrorMsg, setConfirmationErrorMsg] = useState("");
  // Public sign-up opens only once the legal-acceptance schema is applied with the versions this build
  // shows (legal_settings); otherwise the closed-alpha notice stays. The acceptance box always starts
  // unchecked and the database records the acceptance (never a value trusted from the browser).
  const [signupReady, setSignupReady] = useState<"checking" | "ready" | "closed">("checking");
  // Required for e-mail sign-up only; "Continuar com Google" never waits for it (a ticked box is
  // honoured once on the first-access screen, an unticked one means the screen asks there).
  const [legalAccepted, setLegalAccepted] = useState(false);
  const [legalError, setLegalError] = useState("");
  useEffect(() => {
    if (view !== "signup" || signupReady !== "checking") return;
    let active = true;
    void isPublicSignupReady().then((ready) => {
      if (active) setSignupReady(ready ? "ready" : "closed");
    });
    return () => {
      active = false;
    };
  }, [view, signupReady]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [confirmationEmail, setConfirmationEmail] = useState(() => {
    if (typeof window !== "undefined") {
      return sessionStorage.getItem("bloom.confirmation.email") || "";
    }
    return "";
  });

  const [cooldownTime, setCooldownTime] = useState<number>(() => {
    if (typeof window !== "undefined") {
      const savedCooldown = sessionStorage.getItem("bloom.confirmation.cooldown");
      if (savedCooldown) {
        const parsed = parseInt(savedCooldown, 10);
        const savedAt = sessionStorage.getItem("bloom.confirmation.cooldown_at");
        if (savedAt && !isNaN(parsed)) {
          const elapsed = Math.floor((Date.now() - parseInt(savedAt, 10)) / 1000);
          const remaining = parsed - elapsed;
          if (remaining > 0) {
            return remaining;
          }
        }
      }
    }
    return 0;
  });
  const [resendStatus, setResendStatus] = useState<"idle" | "sending" | "success" | "error">("idle");
  const [resendErrorMessage, setResendErrorMessage] = useState("");

  // Keep the URL in step with the login / create-account view (?mode=login|signup), so the address is
  // shareable and a refresh reopens the same form. Callback URLs (code, token, error) are left alone.
  useEffect(() => {
    if (view !== "signin" && view !== "signup") return;
    if (urlCode || urlTokenHash || urlError || urlType) return;
    const mode = view === "signup" ? "signup" : "login";
    if (urlMode !== mode) navigate({ to: "/auth", search: { mode }, replace: true });
  }, [view, urlMode, urlCode, urlTokenHash, urlError, urlType, navigate]);

  // Persist view to sessionStorage
  useEffect(() => {
    if (typeof window !== "undefined") {
      sessionStorage.setItem("bloom.auth.view", view);
      if (view === "signin") {
        sessionStorage.removeItem("bloom.confirmation.email");
        sessionStorage.removeItem("bloom.confirmation.cooldown");
        sessionStorage.removeItem("bloom.confirmation.cooldown_at");
        sessionStorage.removeItem(SIGNUP_CODE_SENT_AT_KEY);
        setConfirmationEmail("");
        setCooldownTime(0);
        setResendStatus("idle");
        setResendErrorMessage("");
      }
    }
  }, [view]);

  // Handle countdown logic
  useEffect(() => {
    if (cooldownTime <= 0) {
      if (typeof window !== "undefined") {
        sessionStorage.removeItem("bloom.confirmation.cooldown");
        sessionStorage.removeItem("bloom.confirmation.cooldown_at");
      }
      return;
    }

    const timer = setInterval(() => {
      setCooldownTime((prev) => {
        const next = prev - 1;
        if (typeof window !== "undefined") {
          sessionStorage.setItem("bloom.confirmation.cooldown", String(next));
          sessionStorage.setItem("bloom.confirmation.cooldown_at", String(Date.now()));
        }
        if (next <= 0) {
          clearInterval(timer);
          return 0;
        }
        return next;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [cooldownTime]);

  const startCooldown = () => {
    setCooldownTime(60);
    if (typeof window !== "undefined") {
      sessionStorage.setItem("bloom.confirmation.cooldown", "60");
      sessionStorage.setItem("bloom.confirmation.cooldown_at", String(Date.now()));
    }
  };

  const handleResendConfirmation = async () => {
    const targetEmail = confirmationEmail || email;
    if (!targetEmail) {
      setResendStatus("error");
      setResendErrorMessage(
        tr("auditUi.emailAddressNotFound")
      );
      return;
    }

    if (cooldownTime > 0) {
      return;
    }

    setResendStatus("sending");
    setResendErrorMessage("");
    setLoading(true);

    try {
      const captchaToken = await turnstile.getToken();
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: targetEmail,
        options: withCaptcha({ emailRedirectTo: `${window.location.origin}/auth` }, captchaToken),
      });

      if (error) {
        throw error;
      }

      setResendStatus("success");
      markSignupCodeSent();
      toast.success(
        tr("auditUi.confirmationEmailResentSuccessfully"),
      );
      startCooldown();
    } catch (err: any) {
      setResendStatus("error");

      // Handle and distinguish errors
      let errMsg = "";
      if (isCaptchaError(err)) {
        errMsg = tr("authCaptcha.failed");
      } else if (err.status === 429 || err.message?.toLowerCase().includes("rate limit") || err.message?.toLowerCase().includes("too many")) {
        errMsg = tr("auditUi.tooManyRequestsPleaseWaitBeforeTrying");
      } else if (err.message?.toLowerCase().includes("already confirmed") || err.message?.toLowerCase().includes("verified")) {
        errMsg = tr("auditUi.thisEmailIsAlreadyConfirmedPleaseTry");
      } else if (typeof window !== "undefined" && !window.navigator.onLine) {
        errMsg = tr("auditUi.connectionErrorPleaseCheckYourInternetConnection");
      } else {
        errMsg = err.message || (tr("auditUi.failedToSendEmail"));
      }

      setResendErrorMessage(errMsg);
      toast.error(errMsg);
    } finally {
      // Tokens are single-use: always start a fresh challenge for the next attempt.
      turnstile.reset();
      setLoading(false);
    }
  };

  // Refs for auto-focusing input elements
  const emailInputRef = useRef<HTMLInputElement>(null);

  const t = {
    titleSignIn: i18nT("auth.titleSignIn", lang),
    titleSignUp: i18nT("auth.titleSignUp", lang),
    subtitleSignUp: i18nT("auth.subtitleSignUp", lang),
    // Invites use the set-password screen (never sign-up); recovery uses its own title.
    titleSetPassword:
      passwordLinkType === "invite" ? i18nT("auth.titleInvite", lang) : tr("passwordSetup.title"),
    subtitleSetPassword:
      passwordLinkType === "invite" ? i18nT("auth.subtitleInvite", lang) : tr("passwordSetup.subtitle"),
    btnSetPassword:
      passwordLinkType === "invite" ? i18nT("auth.btnAcceptInvite", lang) : tr("passwordSetup.submit"),
    titleReset: i18nT("auth.titleReset", lang),
    subtitleReset: i18nT("auth.subtitleReset", lang),
    emailLabel: i18nT("auth.emailLabel", lang),
    emailPlaceholder: i18nT("auth.emailPlaceholder", lang),
    passwordLabel: i18nT("auth.passwordLabel", lang),
    passwordPlaceholder: i18nT("auth.passwordPlaceholder", lang),
    nameLabel: i18nT("auth.nameLabel", lang),
    namePlaceholder: i18nT("auth.namePlaceholder", lang),
    btnSignIn: i18nT("auth.btnSignIn", lang),
    btnSignUp: i18nT("auth.btnSignUp", lang),
    btnReset: i18nT("auth.btnReset", lang),
    haveAccount: i18nT("auth.haveAccount", lang),
    noAccount: i18nT("auth.noAccount", lang),
    closedAlphaTag: i18nT("auth.closedAlphaTag", lang),
    closedAlphaNotice: i18nT("auth.closedAlphaNotice", lang),
    forgotPassword: i18nT("auth.forgotPassword", lang),
    backToLogin: i18nT("auth.backToLogin", lang),
    errorHeader: i18nT("common.error", lang),
    signUpSuccess: i18nT("auth.signUpSuccess", lang, "Account created! Check your email to confirm registration."),
    signInSuccess: i18nT("auth.signInSuccess", lang, "Welcome back to Bloom!"),
    resetSuccess: i18nT("auth.resetSuccess", lang, "Password reset link sent to your email."),
    loadingText: i18nT("common.loading", lang),
    brandingTitle: "Bloom",
    brandingSubtitle: tr("auditUi.theAllInOneWorkspaceBuiltFor"),
    brandingStatTeachers: tr("auditUi.everyPartOfYourBusinessAllIn"),
    brandingStatClasses: tr("auditUi.studentsSchedulingLessonsAndFinancesGrowingTogether"),
    confirmPasswordLabel: i18nT("auth.confirmPasswordLabel", lang),
    confirmPasswordPlaceholder: i18nT("auth.confirmPasswordPlaceholder", lang),
    passwordsDontMatch: i18nT("auth.reqMatch", lang),
    reqLength: i18nT("auth.reqLength", lang),
    reqUppercase: i18nT("auth.reqUppercase", lang),
    reqLowercase: i18nT("auth.reqLowercase", lang),
    reqNumber: i18nT("auth.reqNumber", lang),
    reqSpecial: i18nT("auth.reqSpecial", lang),
    reqMatch: i18nT("auth.reqMatch", lang),
    googleBtn: i18nT("auth.googleBtn", lang),
    orDivider: i18nT("auth.orDivider", lang),
  };

  // Real-time password criteria validations
  const isLengthValid = password.length >= 8;
  const isUppercaseValid = /[A-Z]/.test(password);
  const isLowercaseValid = /[a-z]/.test(password);
  const isNumberValid = /\d/.test(password);
  const isSpecialValid = /[!@#$%&*]/.test(password);
  const isMatchValid = password === confirmPassword && confirmPassword.length > 0;

  const isNewPasswordValid =
    isLengthValid && isUppercaseValid && isLowercaseValid && isNumberValid && isSpecialValid && isMatchValid;


  // Clear inputs, dismiss previous error toasts, and focus the primary field on view change
  useEffect(() => {
    // Login and password recovery carry the e-mail between them (and a saved new password pre-fills
    // the login); every other view starts empty.
    setForgotEmailError("");
    // "Corrigir e-mail" reopens the sign-up form with the address to fix.
    const carriesEmail = view === "signin" || view === "reset" || (view === "signup" && prefillEmailRef.current !== "");
    setEmail(carriesEmail ? prefillEmailRef.current : "");
    if (carriesEmail) prefillEmailRef.current = "";
    setPassword("");
    setConfirmPassword("");
    setLegalAccepted(false);
    setLegalError("");
    toast.dismiss();

    const focusTimer = setTimeout(() => {
      if (view === "signin" && emailInputRef.current?.value) {
        document.getElementById("password")?.focus();
      } else {
        emailInputRef.current?.focus();
      }
    }, 50);

    return () => clearTimeout(focusTimer);
  }, [view]);

  // Helper to continue from confirmed_success to Login or App
  const handleContinueToLogin = () => {
    if (typeof window !== "undefined") {
      sessionStorage.removeItem("bloom.auth.view");
      sessionStorage.removeItem("bloom.confirmation.email");
    }

    if (user) {
      // Profile not loaded yet: "/" waits for it and decides (or shows the load error with retry).
      navigate({ to: peekPendingInvite() ? INVITE_PATH : postLoginDestination(gate) ?? "/" });
    } else {
      if (confirmationEmail) {
        setEmail(confirmationEmail);
      }
      setView("signin");
      navigate({ to: "/auth", replace: true });
    }
  };

  // Auto-redirect timer when confirmation succeeds
  useEffect(() => {
    if (view !== "confirmed_success") return;

    const timer = setTimeout(() => {
      handleContinueToLogin();
    }, 2800);

    return () => clearTimeout(timer);
  }, [view, user, profile]);

  // Inspect and process Supabase Auth callback parameters (PKCE code, token hash, error, implicit hash)
  useEffect(() => {
    const processAuthCallback = async () => {
      if (typeof window === "undefined" || callbackProcessedRef.current) return;

      const hashStr = window.location.hash.replace(/^#/, "");
      const hashParams = new URLSearchParams(hashStr);
      const hashError = hashParams.get("error");
      const hashErrorDesc = hashParams.get("error_description");
      const hashType = hashParams.get("type");
      const passwordLink = initialPasswordLink();

      const hasCallback =
        Boolean(passwordLink) ||
        Boolean(urlCode) ||
        Boolean(urlTokenHash) ||
        Boolean(urlError) ||
        Boolean(urlErrorDescription) ||
        Boolean(hashError) ||
        Boolean(hashErrorDesc) ||
        hashType === "signup" ||
        urlType === "signup" ||
        hashParams.has("access_token");

      if (!hasCallback) {
        // A Google redirect abandoned with the browser's back button leaves no callback: drop its
        // marker so a later confirmation link in this tab is not taken for an OAuth return.
        clearOAuthPending(sessionStorage);
        return;
      }

      callbackProcessedRef.current = true;
      setLoading(true);

      if (typeof window !== "undefined") {
        sessionStorage.removeItem("bloom.auth.view");
      }

      // Password links (recovery / invite): validate the link, then show the set-password form.
      // Never sign-up and never the e-mail confirmation screen.
      if (passwordLink) {
        clearInitialPasswordLink();
        clearOAuthPending(sessionStorage);
        const linkError = urlError || urlErrorDescription || hashError || hashErrorDesc;
        try {
          if (linkError) throw new Error("password_link_error");
          if (urlTokenHash) {
            const { error } = await supabase.auth.verifyOtp({ token_hash: urlTokenHash, type: passwordLink.type });
            if (error) throw error;
          } else if (urlCode) {
            const { error } = await supabase.auth.exchangeCodeForSession(urlCode);
            if (error) throw error;
          }
          // Implicit links: the client has already read the tokens from the URL; getSession waits for it.
          const { data, error } = await supabase.auth.getSession();
          if (error || !data.session) throw error ?? new Error("password_link_no_session");
          setPasswordLinkReady(true);
          setView("set_password");
        } catch {
          setLinkErrorMsg(
            tr(
              isExpiredLinkError(hashParams.get("error_code") || searchParams.error_code, urlErrorDescription || hashErrorDesc) ||
                !linkError
                ? "passwordSetup.linkExpired"
                : "passwordSetup.linkInvalid",
            ),
          );
          setView("link_error");
        } finally {
          setLoading(false);
          navigate({ to: "/auth", replace: true });
        }
        return;
      }

      // Case 0: return of a Google sign-in (marker set right before the redirect). It is never an
      // e-mail confirmation: no confirmation screens, and no second code exchange.
      if (consumeOAuthPending(sessionStorage)) {
        const oauthError = urlError || hashError;
        const oauthErrorDesc = urlErrorDescription || hashErrorDesc;
        if (oauthError || oauthErrorDesc) {
          toast.error(tr(oauthErrorKey(oauthError, oauthErrorDesc)));
        } else {
          // The Supabase client reads the session from the callback URL itself; getSession waits for
          // it. The redirect effect below then continues once the AuthProvider has loaded the profile.
          const { data, error } = await supabase.auth.getSession();
          if (error || !data.session) {
            toast.error(tr("auth.googleFailed"));
          }
        }
        setLoading(false);
        if (window.location.pathname === "/auth") navigate({ to: "/auth", replace: true });
        return;
      }

      // Case 1: link error returned by Supabase. Error redirects carry no link type, so the screen is
      // generic: request a new password link (recovery / invite) or resend the e-mail confirmation.
      if (urlError || urlErrorDescription || hashError || hashErrorDesc) {
        setLinkErrorMsg(
          tr(
            isExpiredLinkError(hashParams.get("error_code") || searchParams.error_code, urlErrorDescription || hashErrorDesc)
              ? "passwordSetup.linkExpired"
              : "passwordSetup.linkInvalid",
          ),
        );
        setView("link_error");
        setLoading(false);
        navigate({ to: "/auth", replace: true });
        return;
      }

      // Case 2: Code parameter present (PKCE flow)
      if (urlCode) {
        try {
          const { data, error } = await supabase.auth.exchangeCodeForSession(urlCode);
          if (error) throw error;

          if (data.user?.email) {
            setEmail(data.user.email);
            setConfirmationEmail(data.user.email);
          }
          setView("confirmed_success");
        } catch (err: any) {
          setConfirmationErrorMsg(
            err.message?.toLowerCase().includes("expired")
              ? (tr("auditUi.theConfirmationLinkHasExpiredPleaseRequest"))
              : (tr("auditUi.failedToValidateConfirmationLink"))
          );
          setView("confirmed_error");
        } finally {
          setLoading(false);
          navigate({ to: "/auth", replace: true });
        }
        return;
      }

      // Case 3: token_hash parameter present (OTP flow)
      if (urlTokenHash) {
        try {
          const { data, error } = await supabase.auth.verifyOtp({
            token_hash: urlTokenHash,
            type: (urlType as any) || "signup",
          });
          if (error) throw error;

          if (data.user?.email) {
            setEmail(data.user.email);
            setConfirmationEmail(data.user.email);
          }
          setView("confirmed_success");
        } catch (err: any) {
          setConfirmationErrorMsg(
            tr("auditUi.confirmationLinkIsExpiredOrInvalid")
          );
          setView("confirmed_error");
        } finally {
          setLoading(false);
          navigate({ to: "/auth", replace: true });
        }
        return;
      }

      // Case 4: Implicit hash token (access_token) or type=signup
      if (hashType === "signup" || urlType === "signup" || hashParams.has("access_token")) {
        setView("confirmed_success");
        setLoading(false);
        navigate({ to: "/auth", replace: true });
      }
    };

    processAuthCallback();
  }, [urlCode, urlTokenHash, urlType, urlError, urlErrorDescription, lang, navigate]);

  // Backup for recovery links: supabase-js emits PASSWORD_RECOVERY once it has read the link session.
  useEffect(() => {
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event !== "PASSWORD_RECOVERY") return;
      setPasswordLinkType((current) => current ?? "recovery");
      setPasswordLinkReady(true);
      setView("set_password");
    });
    return () => subscription.unsubscribe();
  }, []);

  // Redirect to home/onboarding if user is already authenticated (outside of confirmation screens)
  useEffect(() => {
    if (!authLoading && user && needsEmailVerification(user)) {
      // Signed in without a confirmed e-mail (only if Supabase ever allows it): code screen, no app.
      if (view !== "unconfirmed") {
        if (user.email) {
          sessionStorage.setItem("bloom.confirmation.email", user.email);
          setConfirmationEmail(user.email);
        }
        setView("unconfirmed");
      }
      return;
    }
    if (!authLoading && user && !STAY_ON_AUTH_VIEWS.includes(view)) {
      // Waits until the AuthProvider has loaded the profile; a load error goes to "/" (error + retry).
      // a pending free access invite is activated before onboarding/paywall (no checkout)
      const destination = peekPendingInvite() ? INVITE_PATH : postLoginDestination(gate);
      if (destination) navigate({ to: destination });
    }
  }, [user, authLoading, view, gate, navigate]);

  const submittingRef = useRef(false);
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (view === "set_password") {
      await handleSetPassword();
      return;
    }
    if (!email) return;
    if (view === "signup") {
      if (signupReady !== "ready") return;
      if (!legalAccepted) {
        setLegalError(tr("legal.required"));
        document.getElementById("legal-accept")?.focus();
        return;
      }
      if (!isNewPasswordValid) {
        toast.error(isMatchValid ? tr("auditUi.thePasswordDoesNotMeetAllSecurity") : t.passwordsDontMatch);
        return;
      }
    }

    // Synchronous guard: a double click / double Enter before React re-renders never sends a second
    // sign-up, sign-in or recovery (each would spend Auth/e-mail quota and a Turnstile token).
    if (submittingRef.current) return;
    submittingRef.current = true;
    setLoading(true);

    try {
      // Waits for the (usually invisible) Turnstile challenge; without a site key this is undefined
      // and the call is sent exactly as before.
      const captchaToken = await turnstile.getToken();
      if (view === "signin") {
        const { data, error } = await supabase.auth.signInWithPassword({
          email,
          password,
          options: withCaptcha({}, captchaToken),
        });

        if (error) {
          if (isCaptchaError(error)) throw error;
          if (
            error.code === "email_not_confirmed" ||
            error.message?.toLowerCase().includes("confirm")
          ) {
            sessionStorage.setItem("bloom.confirmation.email", email);
            setConfirmationEmail(email);
            setView("unconfirmed");
            toast.error(
              tr("auditUi.pleaseConfirmYourEmailBeforeLoggingIn"),
            );
            return;
          }
          throw error;
        }

        if (data?.user) {
          setLocalUser(data.user);
        }

        toast.success(t.signInSuccess);
        // Navigation happens in the effect above once the AuthProvider has loaded this teacher's
        // profile (onboarding status from Supabase), never from a partial read or browser storage.
      } else if (view === "signup") {
        // Same Supabase Auth sign-up (e-mail confirmation + Turnstile). The required box was ticked:
        // the metadata only names the document versions; the database trigger records the acceptance
        // with its own user id and time, so the "Antes de continuar" screen does not ask again.
        const { error } = await supabase.auth.signUp({
          email,
          password,
          options: withCaptcha(
            { emailRedirectTo: `${window.location.origin}/auth`, data: legalSignupMetadata() },
            captchaToken,
          ),
        });
        if (error) throw error;
        sessionStorage.setItem("bloom.confirmation.email", email);
        setConfirmationEmail(email);
        markSignupCodeSent();
        startCooldown();
        setView("unconfirmed");
        toast.success(t.signUpSuccess);
      } else if (view === "reset") {
        const { error } = await supabase.auth.resetPasswordForEmail(
          email,
          withCaptcha({ redirectTo: `${window.location.origin}/auth` }, captchaToken),
        );
        if (error) throw error;
        toast.success(t.resetSuccess);
        setView("signin");
      }
    } catch (err: any) {
      const userMsg = mapSupabaseAuthError(err, lang);
      toast.error(userMsg);
    } finally {
      // Tokens are single-use: always start a fresh challenge for the next attempt.
      turnstile.reset();
      submittingRef.current = false;
      setLoading(false);
    }
  };

  /**
   * Saves the new password chosen from a recovery / invite link, then ends the link session so the
   * teacher signs in with the new password through the normal login (which stays unchanged).
   */
  /**
   * "Request a new link" after an expired/invalid recovery link. The e-mail is reused only when it
   * comes from the account itself — a session the Supabase Auth server validates (getUser) — never
   * from link/URL parameters. Otherwise the teacher goes back to the login form to type it; the
   * recovery request itself (Turnstile, Supabase rate limits) is unchanged.
   */
  const handleRequestNewLink = async () => {
    setPasswordLinkType(null);
    let accountEmail: string | null = null;
    try {
      const { data, error } = await supabase.auth.getUser();
      if (!error && isPlausibleEmail(data.user?.email)) accountEmail = data.user!.email!.trim();
    } catch {
      accountEmail = null;
    }
    if (accountEmail) {
      prefillEmailRef.current = accountEmail;
      setAskEmailForNewLink(false);
      setView("reset");
    } else {
      setAskEmailForNewLink(true);
      setView("signin");
    }
  };

  const handleSetPassword = async () => {
    if (!passwordLinkReady) return;
    if (!isNewPasswordValid) {
      toast.error(
        isMatchValid ? tr("auditUi.thePasswordDoesNotMeetAllSecurity") : t.passwordsDontMatch,
      );
      return;
    }
    setLoading(true);
    try {
      const { data, error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      prefillEmailRef.current = data.user?.email ?? "";
      await signOut();
      clearInitialPasswordLink();
      setPasswordLinkReady(false);
      setView("password_updated");
    } catch (err: unknown) {
      toast.error(mapSupabaseAuthError(err, lang));
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setLoading(true);
    const redirectTo = oauthRedirectUrl(window.location.origin);
    markOAuthPending(sessionStorage);
    try {
      const response = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo,
        },
      });
      if (response.error) {
        throw response.error;
      }
    } catch (err) {
      const error = err as Error;
      clearOAuthPending(sessionStorage);
      toast.error(reportUserError(error, t.errorHeader));
      setLoading(false);
    }
  };

  // Sign-up is the longest view (stacked passwords, rules, legal box, Turnstile): its own spacing,
  // a slightly wider card and centred header, tuned to fit a 1366×768 laptop without scrolling.
  const compactSignup = view === "signup";

  return (
    <div className="auth-immersive landing-type relative isolate min-h-screen min-h-[100dvh] w-full overflow-hidden bg-[#2f4114]">
      {/* Bloom pattern over the whole screen under a green veil (approved "Imersivo" layout) */}
      <div aria-hidden="true" className="auth-immersive-bg pointer-events-none absolute inset-0 -z-10" />

      <div
        className={cn(
          "relative mx-auto grid min-h-screen min-h-[100dvh] w-full max-w-[82.5rem] grid-cols-1 items-center gap-[1.125rem] px-4 pb-8 pt-[1.125rem] lg:gap-12 lg:px-14 lg:py-[clamp(0.75rem,3vh,2.25rem)]",
          compactSignup ? "lg:grid-cols-[minmax(0,1fr)_540px]" : "lg:grid-cols-[minmax(0,1fr)_500px]",
        )}
      >
        {/* Brand message */}
        <div className="flex select-none flex-col gap-6 self-stretch text-[#f4f7ea] lg:justify-between lg:gap-0">
          <div className="flex items-center gap-[0.5625rem]">
            <BloomMark className="h-[1.875rem] w-[1.875rem] text-[#f4f7ea]" />
            <span className="font-display text-[1.3125rem] font-bold tracking-[-0.02em]">{t.brandingTitle}</span>
          </div>
          <div>
            <h1
              aria-label={`${tr("auditUi.authTitleA")} ${tr("auditUi.authTitleHighlight")}`}
              className="m-0 max-w-[11ch] font-display text-[1.75rem] font-extrabold leading-[0.98] tracking-[-0.045em] sm:text-[2.5rem] lg:text-[clamp(2.625rem,4.6vw,4.25rem)]"
            >
              <span aria-hidden="true">
                {tr("auditUi.authTitleA")} <em className="not-italic text-[#f2b58f]"><FlowerWord word={tr("auditUi.authTitleHighlight")} /></em>
              </span>
            </h1>
            <p className="mt-4 hidden max-w-[25rem] text-[1rem] leading-[1.55] text-[rgb(244_247_234/0.78)] lg:block">{t.brandingSubtitle}</p>
          </div>
          <div className="hidden flex-col gap-1.5 text-[0.8125rem] text-[rgb(244_247_234/0.55)] lg:flex">
            <span>{t.brandingStatClasses}</span>
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-[#c9dd6a]" />
              {tr("auditUi.yourDataIsProtectedWithSecureIndividual")}
            </span>
          </div>
        </div>

        {/* Auth card */}
        <div
          className={cn(
            "auth-immersive-card w-full justify-self-end overflow-hidden rounded-[26px] bg-[rgb(252_250_244/0.96)] px-[1.375rem] shadow-[0_60px_120px_-40px_rgb(0_0_0/0.65),inset_0_1px_0_#fff] backdrop-blur-[12px] lg:rounded-[32px] lg:px-11",
            // sign-up is the longest view: tighter padding so the whole form fits a laptop screen
            compactSignup
              ? "pb-6 pt-7 lg:px-12 lg:pb-[clamp(1.125rem,3.2vh,1.875rem)] lg:pt-[clamp(1.25rem,3.8vh,2.25rem)]"
              : "pb-[1.625rem] pt-8 lg:pb-[clamp(1.125rem,3.6vh,2rem)] lg:pt-[clamp(1.375rem,4.4vh,2.5rem)]",
          )}
        >
        <div
          className={cn(
            "w-full animate-in fade-in slide-in-from-bottom-4 duration-300",
            compactSignup ? "space-y-5 lg:space-y-[clamp(12px,2.2vh,20px)]" : "space-y-8 lg:space-y-[clamp(14px,3vh,32px)]",
          )}
        >
          {/* Header */}
          <div className={cn(compactSignup ? "space-y-1.5 text-center" : "space-y-2 text-left")}>
            {/* Small logo (the page shows the logo above the card on every size) */}
            <div className="hidden">
              <div className="flex items-center gap-2">
                <div className="h-9 w-9 rounded-xl bg-[#163020] flex items-center justify-center">
                  <span className="font-outfit font-extrabold text-[#F4EBE1] text-xl">B</span>
                </div>
                <span className="font-outfit font-bold text-2xl tracking-tight text-[#163020]">
                  {t.brandingTitle}
                </span>
              </div>
            </div>

            <h2
              className={cn(
                "font-extrabold font-outfit tracking-tight text-foreground",
                compactSignup ? "text-[1.75rem] leading-tight" : "text-3xl",
              )}
            >
              {view === "signin" && t.titleSignIn}
              {view === "signup" && t.titleSignUp}
              {view === "reset" && t.titleReset}
              {view === "unconfirmed" &&
                (tr("auditUi.confirmYourEmail"))}
              {view === "confirmed_success" &&
                (tr("auditUi.emailConfirmed"))}
              {view === "confirmed_error" &&
                (tr("auditUi.confirmationLink"))}
              {view === "set_password" && t.titleSetPassword}
              {view === "password_updated" && tr("passwordSetup.successTitle")}
              {view === "link_error" && tr("passwordSetup.linkErrorTitle")}
            </h2>
            {/* login has no subtitle: the element is not rendered, so no empty gap below the title */}
            {view !== "signin" && <p className={cn("text-sm text-muted-foreground font-medium", compactSignup && "mx-auto max-w-[22.5rem]")}>
              {view === "signup" && t.subtitleSignUp}
              {view === "reset" && (email.trim() ? tr("forgotPassword.subtitle") : tr("forgotPassword.missingSubtitle"))}
              {view === "unconfirmed" &&
                (tr("auditUi.almostThereWeNeedYouToConfirm"))}
              {view === "confirmed_success" &&
                (tr("auditUi.yourBloomAccountIsReadyNowJust"))}
              {view === "confirmed_error" &&
                (tr("auditUi.couldNotValidateYourConfirmationLink"))}
              {view === "set_password" && t.subtitleSetPassword}
              {view === "password_updated" && tr("passwordSetup.successSubtitle")}
              {view === "link_error" && tr("passwordSetup.linkErrorSubtitle")}
            </p>}
          </div>

          {/* Google Sign In Option */}
          {(view === "signin" || view === "signup") && (
            <div className={compactSignup ? "space-y-3" : "space-y-4"}>
              <button
                type="button"
                // Google never waits for the box: the Terms/Privacy are accepted on the first-access
                // screen, which records a box already ticked here instead of asking twice.
                onClick={() => {
                  if (view === "signup" && signupReady === "ready") {
                    if (legalAccepted) rememberOAuthLegalIntent();
                    else forgetOAuthLegalIntent();
                  }
                  void handleGoogleSignIn();
                }}
                disabled={loading}
                className={cn(
                  "w-full flex items-center justify-center gap-3 rounded-xl border border-border bg-card text-foreground hover:bg-secondary/45 font-bold text-sm shadow-sm transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
                  "h-11",
                )}
              >
                <svg
                  className="h-5 w-5"
                  viewBox="0 0 24 24"
                  width="24"
                  height="24"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <g transform="matrix(1, 0, 0, 1, 0, 0)">
                    <path
                      d="M21.35,11.1H12v2.7h5.38c-0.24,1.28 -0.96,2.37 -2.04,3.1v2.6h3.3c1.93,-1.78 3.04,-4.4 3.04,-7.4C21.68,11.77 21.56,11.4 21.35,11.1z"
                      fill="#4285F4"
                    />
                    <path
                      d="M12,20.6c2.43,0 4.47,-0.8 5.96,-2.2l-3.3,-2.6c-0.9,0.6 -2.07,0.98 -3.3,0.98 -2.34,0 -4.33,-1.58 -5.04,-3.7H2.88v2.7C4.38,18.78 7.94,20.6 12,20.6z"
                      fill="#34A853"
                    />
                    <path
                      d="M6.96,13.08a5.1,5.1 0 0,1 0,-3.16V7.22H2.88a9.9,9.9 0 0,0 0,8.56l4.08,-3.2v0.5z"
                      fill="#FBBC05"
                    />
                    <path
                      d="M12,6.42c1.3,0 2.5,0.45 3.4,1.3l2.5,-2.5C16.4,3.84 14.4,3.26 12,3.26 7.94,3.26 4.38,5.08 2.88,8.08l4.08,3.2C7.67,9.1 9.66,6.42 12,6.42z"
                      fill="#EA4335"
                    />
                  </g>
                </svg>
                <span>{t.googleBtn}</span>
              </button>

              <div className={cn("relative flex items-center", compactSignup ? "py-0" : "py-2")}>
                <div className="flex-grow border-t border-border/80"></div>
                <span className="flex-shrink mx-4 text-xs font-bold text-muted-foreground/60 uppercase tracking-wider select-none">
                  {t.orDivider}
                </span>
                <div className="flex-grow border-t border-border/80"></div>
              </div>
            </div>
          )}

          {/* Form / Dynamic State Card */}
          {view === "confirmed_success" ? (
            <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-300">
              <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/50 p-6 space-y-4 shadow-sm text-center">
                <div className="h-14 w-14 mx-auto rounded-full bg-emerald-100 flex items-center justify-center text-emerald-800 shadow-inner">
                  <ShieldCheck className="h-7 w-7 text-emerald-800" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="font-outfit font-extrabold text-2xl text-[#163020]">
                    {tr("auditUi.emailConfirmed")}
                  </h3>
                  <p className="text-sm text-emerald-950/80 font-medium leading-relaxed max-w-sm mx-auto">
                    {tr("auditUi.yourBloomAccountIsReadyNowJust")}
                  </p>
                </div>

                <div className="inline-flex items-center gap-2 bg-emerald-100/80 px-3.5 py-1.5 rounded-full text-xs font-semibold text-emerald-800">
                  <span className="h-2 w-2 rounded-full bg-emerald-600 animate-ping" />
                  <span>
                    {tr("auditUi.redirectingToLogin")}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={handleContinueToLogin}
                className="w-full flex h-11 items-center justify-center gap-2 rounded-xl bg-[#163020] text-white hover:bg-emerald-950 font-bold text-sm shadow-md transition-all cursor-pointer"
              >
                <span>{tr("auditUi.logInToBloom")}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          ) : view === "confirmed_error" ? (
            <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-300">
              <div className="rounded-2xl border border-rose-200 bg-rose-50/60 p-6 space-y-4 shadow-sm text-center">
                <div className="h-14 w-14 mx-auto rounded-full bg-rose-100 flex items-center justify-center text-rose-700">
                  <span className="font-outfit font-extrabold text-2xl">⚠️</span>
                </div>
                <div className="space-y-1.5">
                  <h3 className="font-outfit font-extrabold text-xl text-rose-900">
                    {tr("auditUi.invalidOrExpiredConfirmationLink")}
                  </h3>
                  <p className="text-sm text-rose-700 font-medium leading-relaxed">
                    {confirmationErrorMsg ||
                      (tr("auditUi.unableToConfirmYourEmailWithThis"))}
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => {
                    setView("signin");
                    navigate({ to: "/auth", replace: true });
                  }}
                  className="w-full flex h-11 items-center justify-center gap-2 rounded-xl bg-[#163020] text-white hover:bg-emerald-950 font-bold text-sm shadow-md transition-colors cursor-pointer"
                >
                  <span>{tr("auditUi.backToLogin")}</span>
                  <ArrowRight className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setView("unconfirmed");
                    navigate({ to: "/auth", replace: true });
                  }}
                  className="w-full flex h-11 items-center justify-center gap-2 rounded-xl border border-border bg-card text-foreground hover:bg-secondary/45 font-bold text-sm shadow-sm transition-all cursor-pointer"
                >
                  <span>
                    {tr("auditUi.resendConfirmationEmail")}
                  </span>
                </button>
              </div>
            </div>
          ) : view === "set_password" ? (
            <form onSubmit={handleSubmit} className="space-y-5 lg:space-y-[clamp(10px,2vh,20px)]">
              {!passwordLinkReady && (
                <p role="status" className="rounded-xl bg-secondary/40 p-3 text-center text-xs font-semibold text-muted-foreground">
                  {tr("passwordSetup.checkingLink")}
                </p>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="password">{tr("passwordSetup.newPasswordLabel")}</Label>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-muted-foreground/70" />
                  <Input
                    id="password"
                    type="password"
                    autoComplete="new-password"
                    required
                    disabled={!passwordLinkReady}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t.passwordPlaceholder}
                    className="pl-10 h-11 rounded-xl focus:ring-2 focus:ring-primary/20"
                  />
                </div>
                <div className="mt-2 space-y-1.5 rounded-xl bg-secondary/40 p-3 text-xs font-semibold select-none">
                  {[
                    [isLengthValid, t.reqLength],
                    [isUppercaseValid, t.reqUppercase],
                    [isLowercaseValid, t.reqLowercase],
                    [isNumberValid, t.reqNumber],
                    [isSpecialValid, t.reqSpecial],
                  ].map(([ok, label]) => (
                    <div key={String(label)} className="flex items-center gap-2 transition-colors">
                      <span className="text-[0.625rem]">{ok ? "✔️" : "❌"}</span>
                      <span className={ok ? "text-emerald-700" : "text-rose-600/80"}>{label}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="confirmPassword">{t.confirmPasswordLabel}</Label>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-muted-foreground/70" />
                  <Input
                    id="confirmPassword"
                    type="password"
                    autoComplete="new-password"
                    required
                    disabled={!passwordLinkReady}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder={t.confirmPasswordPlaceholder}
                    className="pl-10 h-11 rounded-xl focus:ring-2 focus:ring-primary/20"
                  />
                </div>
                {confirmPassword.length > 0 && !isMatchValid && (
                  <div className="flex items-center gap-1.5 text-xs font-semibold mt-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                    <span className="text-rose-600">{tr("passwordSetup.mismatch")}</span>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={loading || !passwordLinkReady || !isNewPasswordValid}
                className="w-full flex h-11 items-center justify-center gap-2 rounded-xl bg-[#163020] text-white hover:bg-emerald-950 font-bold text-sm shadow-md transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed mt-6"
              >
                {loading ? (
                  <span>{t.loadingText}</span>
                ) : (
                  <>
                    <span>{t.btnSetPassword}</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </form>
          ) : view === "password_updated" ? (
            <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-300">
              <div role="status" className="rounded-2xl border border-emerald-200/80 bg-emerald-50/50 p-6 space-y-4 shadow-sm text-center">
                <div className="h-14 w-14 mx-auto rounded-full bg-emerald-100 flex items-center justify-center text-emerald-800 shadow-inner">
                  <ShieldCheck className="h-7 w-7 text-emerald-800" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="font-outfit font-extrabold text-2xl text-[#163020]">
                    {tr("passwordSetup.successTitle")}
                  </h3>
                  <p className="text-sm text-emerald-950/80 font-medium leading-relaxed max-w-sm mx-auto">
                    {tr("passwordSetup.successBody")}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPasswordLinkType(null);
                  setView("signin");
                }}
                className="w-full flex h-11 items-center justify-center gap-2 rounded-xl bg-[#163020] text-white hover:bg-emerald-950 font-bold text-sm shadow-md transition-all cursor-pointer"
              >
                <span>{tr("passwordSetup.goToLogin")}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          ) : view === "link_error" ? (
            <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-300">
              <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50/60 p-6 space-y-4 shadow-sm text-center">
                <div className="space-y-1.5">
                  <h3 className="font-outfit font-extrabold text-xl text-rose-900">
                    {tr("passwordSetup.linkErrorTitle")}
                  </h3>
                  <p className="text-sm text-rose-700 font-medium leading-relaxed">
                    {linkErrorMsg || tr("passwordSetup.linkInvalid")}
                  </p>
                </div>
              </div>
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => void handleRequestNewLink()}
                  className="w-full flex h-11 items-center justify-center gap-2 rounded-xl bg-[#163020] text-white hover:bg-emerald-950 font-bold text-sm shadow-md transition-colors cursor-pointer"
                >
                  <span>{tr("passwordSetup.requestNewLink")}</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPasswordLinkType(null);
                    setView("signin");
                  }}
                  className="w-full flex h-11 items-center justify-center gap-2 rounded-xl border border-border bg-card text-foreground hover:bg-secondary/45 font-bold text-sm shadow-sm transition-all cursor-pointer"
                >
                  <span>{t.backToLogin}</span>
                </button>
                {!passwordLinkType && (
                  <button
                    type="button"
                    onClick={() => setView("unconfirmed")}
                    className="w-full text-center text-sm font-semibold text-[#33411B]/80 hover:text-[#33411B] hover:underline bg-transparent py-2 transition-all cursor-pointer"
                  >
                    {tr("auditUi.resendConfirmationEmail")}
                  </button>
                )}
              </div>
            </div>
          ) : view === "signup" && signupReady === "checking" ? (
            <p role="status" className="rounded-xl bg-secondary/40 p-3 text-center text-xs font-semibold text-muted-foreground">
              {t.loadingText}
            </p>
          ) : view === "signup" && signupReady === "ready" ? (
            <form onSubmit={handleSubmit} noValidate className="space-y-3.5 lg:space-y-[clamp(10px,1.7vh,16px)]">
              <div className="space-y-1.5">
                <Label htmlFor="email">{t.emailLabel}</Label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-muted-foreground/70" />
                  <Input
                    ref={emailInputRef}
                    id="email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t.emailPlaceholder}
                    className="pl-10 h-11 rounded-xl focus:ring-2 focus:ring-primary/20"
                  />
                </div>
              </div>

              {/* Password and confirmation stacked: one reading line, top to bottom */}
              <div className="space-y-1.5">
                <Label htmlFor="password">{t.passwordLabel}</Label>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-muted-foreground/70" />
                  <Input
                    id="password"
                    type="password"
                    autoComplete="new-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t.passwordPlaceholder}
                    aria-describedby="password-rules"
                    className="pl-10 h-11 rounded-xl focus:ring-2 focus:ring-primary/20"
                  />
                </div>
                {/* Password rules: simple check list (same checks as before); full rule for screen readers */}
                <ul
                  id="password-rules"
                  aria-label={t.passwordLabel}
                  className="grid grid-cols-2 gap-x-4 gap-y-0.5 pt-1 select-none sm:grid-cols-3"
                >
                  {[
                    [isLengthValid, tr("auth.reqLengthShort"), t.reqLength],
                    [isUppercaseValid, tr("auth.reqUppercaseShort"), t.reqUppercase],
                    [isLowercaseValid, tr("auth.reqLowercaseShort"), t.reqLowercase],
                    [isNumberValid, tr("auth.reqNumberShort"), t.reqNumber],
                    [isSpecialValid, tr("auth.reqSpecialShort"), t.reqSpecial],
                  ].map(([ok, short, full]) => (
                    <li
                      key={String(full)}
                      title={String(full)}
                      data-met={ok ? "true" : "false"}
                      className={cn(
                        "flex items-center gap-1.5 text-xs transition-colors",
                        ok ? "font-semibold text-emerald-700" : "font-medium text-muted-foreground/80",
                      )}
                    >
                      {ok ? (
                        <Check aria-hidden="true" strokeWidth={3} className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <Circle aria-hidden="true" strokeWidth={2} className="h-3 w-3 shrink-0 opacity-60" />
                      )}
                      <span aria-hidden="true">{short}</span>
                      <span className="sr-only">
                        {full}: {ok ? tr("auth.reqMet") : tr("auth.reqUnmet")}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="confirmPassword">{t.confirmPasswordLabel}</Label>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-muted-foreground/70" />
                  <Input
                    id="confirmPassword"
                    type="password"
                    autoComplete="new-password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder={t.confirmPasswordPlaceholder}
                    className="pl-10 h-11 rounded-xl focus:ring-2 focus:ring-primary/20"
                  />
                </div>
                {confirmPassword.length > 0 && !isMatchValid && (
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                    <span className="text-rose-600">{tr("passwordSetup.mismatch")}</span>
                  </div>
                )}
              </div>

              {/* Required for e-mail sign-up; "Continuar com Google" does not wait for it */}
              <div className="pt-0.5">
                <LegalAcceptanceCheckbox
                  id="legal-accept"
                  compact
                  checked={legalAccepted}
                  onChange={(checked) => {
                    setLegalAccepted(checked);
                    if (checked) setLegalError("");
                  }}
                  error={legalError}
                />
              </div>

              <TurnstileSlot controller={turnstile} />

              <button
                type="submit"
                disabled={loading}
                className="w-full flex h-11 items-center justify-center gap-2 rounded-xl bg-[#163020] text-white hover:bg-emerald-950 font-bold text-sm shadow-md transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading ? (
                  <span>{t.loadingText}</span>
                ) : (
                  <>
                    <span>{tr("legal.signupSubmit")}</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </form>
          ) : view === "signup" ? (
            <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-300">
              <div className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-6 space-y-4 shadow-sm text-center">
                <div className="h-14 w-14 mx-auto rounded-full bg-amber-100 flex items-center justify-center text-amber-800 shadow-inner">
                  <ShieldCheck className="h-7 w-7 text-amber-800" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="font-outfit font-extrabold text-xl text-foreground">
                    {t.closedAlphaTag}
                  </h3>
                  <p className="text-sm text-muted-foreground font-medium leading-relaxed max-w-sm mx-auto">
                    {t.closedAlphaNotice}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setView("signin")}
                className="w-full flex h-11 items-center justify-center gap-2 rounded-xl bg-[#163020] text-white hover:bg-emerald-950 font-bold text-sm shadow-md transition-all cursor-pointer"
              >
                <span>{t.backToLogin}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          ) : view === "reset" && !email.trim() ? (
            <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-300">
              <div role="alert" className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-6 text-center shadow-sm">
                <p className="text-sm font-medium leading-relaxed text-foreground">{tr("forgotPassword.missingEmail")}</p>
              </div>
              <button
                type="button"
                onClick={() => setView("signin")}
                className="w-full flex h-11 items-center justify-center gap-2 rounded-xl bg-[#163020] text-white hover:bg-emerald-950 font-bold text-sm shadow-md transition-all cursor-pointer"
              >
                <span>{t.backToLogin}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          ) : view !== "unconfirmed" ? (
            <form onSubmit={handleSubmit} className="space-y-5 lg:space-y-[clamp(10px,2vh,20px)]">
              {view === "signin" && askEmailForNewLink && (
                <p role="status" className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-center text-xs font-semibold text-foreground">
                  {tr("forgotPassword.enterEmailForNewLink")}
                </p>
              )}
              {view === "reset" ? (
                // Recovery: the e-mail from the login form shown as fixed text (no input, no caret);
                // it is the address sent to Supabase.
                <div className="space-y-1.5">
                  <p id="reset-email-label" className="text-sm font-medium leading-none">{t.emailLabel}</p>
                  <div
                    data-testid="reset-email"
                    aria-labelledby="reset-email-label"
                    className="flex min-h-11 items-center gap-2.5 rounded-xl border border-[#163020]/10 bg-[#163020]/[0.04] px-3.5 py-2.5"
                  >
                    <Mail className="h-4.5 w-4.5 shrink-0 text-[#163020]/60" aria-hidden="true" />
                    <span className="break-all text-sm font-semibold text-[#163020]">{email}</span>
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label htmlFor="email">{t.emailLabel}</Label>
                  <div className="relative">
                    <Mail className="absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-muted-foreground/70" />
                    <Input
                      ref={emailInputRef}
                      id="email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (forgotEmailError) setForgotEmailError("");
                      }}
                      placeholder={t.emailPlaceholder}
                      aria-invalid={forgotEmailError ? true : undefined}
                      aria-describedby={forgotEmailError ? "email-error" : undefined}
                      className={`pl-10 h-11 rounded-xl focus:ring-2 focus:ring-primary/20${
                        forgotEmailError ? " border-rose-400 focus:ring-rose-200" : ""
                      }`}
                    />
                  </div>
                  {forgotEmailError && (
                    <p id="email-error" role="alert" className="text-xs font-semibold text-rose-600">
                      {forgotEmailError}
                    </p>
                  )}
                </div>
              )}

              {view !== "reset" && (
                <div className="space-y-1.5">
                  <Label htmlFor="password">{t.passwordLabel}</Label>
                  <div className="relative">
                    <Lock className="absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-muted-foreground/70" />
                    <Input
                      id="password"
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t.passwordPlaceholder}
                      className="pl-10 h-11 rounded-xl focus:ring-2 focus:ring-primary/20"
                    />
                  </div>
                  {view === "signin" && (
                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          // Recovery uses exactly the e-mail typed on the login form (fixed text there).
                          // Without a valid e-mail, stay on the login form and point at the field.
                          const typed = email.trim();
                          if (!isPlausibleEmail(typed)) {
                            setForgotEmailError(
                              tr(typed ? "forgotPassword.invalidEmail" : "forgotPassword.emailRequired"),
                            );
                            emailInputRef.current?.focus();
                            return;
                          }
                          setForgotEmailError("");
                          prefillEmailRef.current = typed;
                          setAskEmailForNewLink(false);
                          setView("reset");
                        }}
                        className="text-xs font-semibold text-primary hover:underline cursor-pointer"
                      >
                        {t.forgotPassword}
                      </button>
                    </div>
                  )}
                </div>
              )}

              <TurnstileSlot controller={turnstile} />

              <button
                type="submit"
                disabled={loading}
                className="w-full flex h-11 items-center justify-center gap-2 rounded-xl bg-[#163020] text-white hover:bg-emerald-950 font-bold text-sm shadow-md transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed mt-6"
              >
                {loading ? (
                  <span>{t.loadingText}</span>
                ) : (
                  <>
                    <span>
                      {view === "signin" && t.btnSignIn}
                      {view === "reset" && t.btnReset}
                    </span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </form>
          ) : (
            <div className="space-y-5 animate-in fade-in slide-in-from-bottom-2 duration-200">
              {(() => {
                const getEmailProviderInfo = (emailStr: string) => {
                  if (!emailStr) return null;
                  const domain = emailStr.split("@")[1]?.toLowerCase();
                  if (!domain) return null;

                  if (domain.includes("gmail.com")) {
                    return {
                      name: "Gmail",
                      url: "https://mail.google.com",
                    };
                  }
                  if (
                    domain.includes("outlook.com") ||
                    domain.includes("hotmail.com") ||
                    domain.includes("live.com") ||
                    domain.includes("outlook.com.br") ||
                    domain.includes("hotmail.com.br")
                  ) {
                    return {
                      name: "Outlook",
                      url: "https://outlook.live.com/mail/",
                    };
                  }
                  if (domain.includes("yahoo.com") || domain.includes("yahoo.com.br")) {
                    return {
                      name: "Yahoo Mail",
                      url: "https://mail.yahoo.com",
                    };
                  }
                  if (domain.includes("icloud.com")) {
                    return {
                      name: "iCloud Mail",
                      url: "https://www.icloud.com/mail/",
                    };
                  }
                  return {
                    name: tr("auditUi.email"),
                    url: "mailto:",
                  };
                };

                const emailProvider = getEmailProviderInfo(confirmationEmail);

                return (
                  <>
                    <div className="rounded-2xl border border-border bg-card p-6 space-y-4 shadow-sm text-center">
                      <div className="h-12 w-12 mx-auto rounded-full bg-[#8DA825]/10 flex items-center justify-center text-[#8DA825] animate-pulse">
                        <ShieldCheck className="h-6 w-6" />
                      </div>
                      <div className="space-y-1">
                        <h3 className="font-outfit font-bold text-xl text-[#33411B]">
                          {tr("auditUi.almostThere")}
                        </h3>
                        <p className="text-sm text-muted-foreground">
                          {confirmationEmail ? (
                            tr("emailCode.sentTo")
                          ) : (
                            tr("auditUi.weSentAConfirmationEmailToThe")
                          )}
                        </p>
                      </div>

                      {confirmationEmail && (
                        <div className="flex items-center gap-3 bg-[#33411B]/5 border border-[#33411B]/10 px-4 py-3 rounded-xl">
                          <div className="h-10 w-10 rounded-lg bg-[#33411B]/10 flex items-center justify-center text-[#33411B]">
                            <Mail className="h-5 w-5" />
                          </div>
                          <div className="flex-1 text-left">
                            <p className="text-[0.625rem] text-muted-foreground font-semibold tracking-wide uppercase">
                              {tr("auditUi.confirmationEmail")}
                            </p>
                            <p className="text-sm font-bold text-[#33411B] select-all break-all leading-tight">
                              {confirmationEmail}
                            </p>
                          </div>
                        </div>
                      )}

                      {confirmationEmail && (
                        <div className="space-y-3 pt-2 text-left">
                          <EmailCodeForm
                            email={confirmationEmail}
                            onVerified={() => {
                              // Supabase confirmed the e-mail and started the session: same success
                              // screen as the link, which then continues to terms/onboarding/subscription.
                              sessionStorage.removeItem("bloom.confirmation.cooldown");
                              sessionStorage.removeItem("bloom.confirmation.cooldown_at");
                              sessionStorage.removeItem(SIGNUP_CODE_SENT_AT_KEY);
                              setView("confirmed_success");
                            }}
                          />
                          <p className="text-center text-xs leading-relaxed text-muted-foreground">
                            {tr("emailCode.spamHint")} {tr("emailCode.linkHint")}
                          </p>
                        </div>
                      )}

                      {!confirmationEmail && (
                        <p className="text-xs text-muted-foreground leading-relaxed">
                          {lang === "pt"
                            ? "Por favor, clique no link de confirmação enviado para o seu e-mail para ativar sua conta. Lembre-se de verificar a pasta de spam caso não encontre na caixa de entrada."
                            : "Please click the confirmation link sent to your email to activate your account. Don't forget to check your spam folder if it doesn't arrive in your inbox."}
                        </p>
                      )}
                    </div>

                    {/* Status banners */}
                    {resendStatus === "success" && (
                      <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800 font-semibold animate-in fade-in duration-200 text-center">
                        {tr("auditUi.confirmationEmailSentSuccessfully")}
                      </div>
                    )}

                    {resendStatus === "error" && (
                      <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 font-semibold space-y-1 animate-in fade-in duration-200 text-left">
                        <p>
                          {tr("auditUi.unableToSendTheConfirmationEmailPlease")}
                        </p>
                        {resendErrorMessage && (
                          <p className="text-[0.625rem] text-rose-600/90 font-mono font-normal">
                            {resendErrorMessage}
                          </p>
                        )}
                      </div>
                    )}

                    <TurnstileSlot controller={turnstile} />

                    {/* Action buttons list */}
                    <div className="space-y-3">
                      <button
                        type="button"
                        onClick={handleResendConfirmation}
                        disabled={loading || resendStatus === "sending" || cooldownTime > 0}
                        className="w-full flex h-11 items-center justify-center gap-2 rounded-xl bg-[#33411B] text-white hover:bg-[#33411B]/90 font-bold text-sm shadow-md transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {resendStatus === "sending" ? (
                          <span>{tr("auditUi.sending")}</span>
                        ) : cooldownTime > 0 ? (
                          <span>
                            {tr("emailCode.resendIn").replace("{s}", String(cooldownTime))}
                          </span>
                        ) : (
                          <>
                            <span>
                              {tr("emailCode.resend")}
                            </span>
                            <ArrowRight className="h-4 w-4" />
                          </>
                        )}
                      </button>

                      {emailProvider && (
                        <a
                          href={emailProvider.url}
                          target={emailProvider.url.startsWith("http") ? "_blank" : "_self"}
                          rel="noopener noreferrer"
                          className="w-full flex h-11 items-center justify-center gap-2 rounded-xl border border-[#33411B] bg-white text-[#33411B] hover:bg-[#33411B]/5 font-bold text-sm shadow-sm transition-all cursor-pointer"
                        >
                          <span>
                            {lang === "pt" ? `Abrir ${emailProvider.name}` : `Open ${emailProvider.name}`}
                          </span>
                        </a>
                      )}

                      <button
                        type="button"
                        data-testid="email-code-change"
                        onClick={async () => {
                          // Back to the sign-up form with the address to fix (an unconfirmed session, if
                          // any, is closed first). The pending account is never confirmed.
                          if (user) await signOut();
                          prefillEmailRef.current = confirmationEmail;
                          sessionStorage.removeItem("bloom.confirmation.email");
                          sessionStorage.removeItem(SIGNUP_CODE_SENT_AT_KEY);
                          setConfirmationEmail("");
                          setResendStatus("idle");
                          setResendErrorMessage("");
                          setView("signup");
                        }}
                        className="w-full text-center text-sm font-semibold text-[#33411B] hover:underline bg-transparent py-1 transition-all cursor-pointer"
                      >
                        {tr("emailCode.changeEmail")}
                      </button>

                      <button
                        type="button"
                        onClick={() => setView("signin")}
                        className="w-full text-center text-sm font-semibold text-[#33411B]/80 hover:text-[#33411B] hover:underline bg-transparent py-2 transition-all cursor-pointer"
                      >
                        {tr("auditUi.backToLogin")}
                      </button>
                    </div>
                  </>
                );
              })()}
            </div>
          )}

          {/* Helper links to toggle views */}
          {(view === "signin" || view === "signup" || view === "reset") && (
            <div className={cn("text-center", compactSignup ? "pt-0" : "pt-2")}>
              {view === "signin" && (
                <button
                  onClick={() => setView("signup")}
                  className="text-sm font-semibold text-[#163020] hover:underline cursor-pointer"
                >
                  {t.noAccount}
                </button>
              )}
              {view === "signup" && (
                <button
                  onClick={() => setView("signin")}
                  className="text-sm font-semibold text-[#163020] hover:underline cursor-pointer"
                >
                  {t.haveAccount}
                </button>
              )}
              {view === "reset" && email.trim() && (
                <button
                  onClick={() => {
                    prefillEmailRef.current = email.trim();
                    setView("signin");
                  }}
                  className="text-sm font-semibold text-[#163020] hover:underline cursor-pointer"
                >
                  {t.backToLogin}
                </button>
              )}
            </div>
          )}
        </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Hosts the Turnstile widget (invisible unless Cloudflare asks for an interaction) and explains a
 * failure with a retry. Renders nothing when Turnstile is not configured.
 */
function TurnstileSlot({ controller }: { controller: TurnstileController }) {
  const { t: tr } = useLanguage();
  if (!controller.enabled) return null;
  return (
    <div className="space-y-2">
      <div ref={controller.containerRef} data-testid="turnstile-widget" className="flex justify-center empty:hidden" />
      {controller.status === "error" && (
        <div role="alert" className="flex flex-wrap items-center justify-center gap-2 rounded-xl bg-rose-50 p-2.5 text-center text-xs font-semibold text-rose-800">
          <span>{tr("authCaptcha.error")}</span>
          <button type="button" onClick={controller.reset} className="underline underline-offset-2 cursor-pointer">
            {tr("authCaptcha.retry")}
          </button>
        </div>
      )}
    </div>
  );
}
