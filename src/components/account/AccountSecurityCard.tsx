import { useState } from "react";
import { ExternalLink, KeyRound, ShieldCheck } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { useTurnstile } from "@/hooks/use-turnstile";
import { supabase } from "@/lib/supabase";
import { readTurnstileSiteKey } from "@/lib/turnstile";
import {
  hasPasswordLogin,
  passwordChecks,
  validatePasswordChange,
  validatePasswordSet,
} from "@/lib/account/account-security";
import { changePassword, setFirstPassword } from "@/lib/account/change-password";
import { AccountTurnstile } from "./AccountTurnstile";

const K = "accountSettings";

/**
 * "Segurança" → Alterar senha (accounts with a password: current + new + confirmation) or, for
 * Google-only accounts, the Google notice plus "Definir senha" (new + confirmation), so they can also
 * sign in with e-mail and password. Google sign-in keeps working either way.
 */
export function AccountSecurityCard() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const hasPassword = hasPasswordLogin(user);

  return (
    <section
      aria-labelledby="account-security-title"
      className="space-y-4 rounded-2xl border border-border bg-card p-6 shadow-[var(--shadow-sm)]"
    >
      <div className="border-b border-border/60 pb-4">
        <h3
          id="account-security-title"
          className="flex items-center gap-2 font-display text-lg font-bold text-foreground"
        >
          <ShieldCheck className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          {t(`${K}.securityTitle`)}
        </h3>
        <p className="mt-0.5 text-xs text-muted-foreground">{t(`${K}.securityDescription`)}</p>
      </div>
      {hasPassword && user?.email ? (
        <PasswordForm mode="change" email={user.email} />
      ) : (
        <>
          <GoogleManagedNotice />
          {user?.email && <PasswordForm mode="set" email={user.email} />}
        </>
      )}
    </section>
  );
}

function GoogleManagedNotice() {
  const { t } = useLanguage();
  return (
    <div data-testid="google-managed" className="space-y-3 rounded-xl bg-secondary/40 p-4">
      <p className="text-sm font-bold text-foreground">{t(`${K}.googleOnlyTitle`)}</p>
      <p className="text-sm text-muted-foreground">{t(`${K}.googleOnlyBody`)}</p>
      <a
        href="https://myaccount.google.com/security"
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline"
      >
        {t(`${K}.googleManage`)}
        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
      </a>
    </div>
  );
}

function PasswordForm({ mode, email }: { mode: "change" | "set"; email: string }) {
  const { t, lang } = useLanguage();
  const { setLocalUser } = useAuth();
  const setting = mode === "set";
  const turnstile = useTurnstile(readTurnstileSiteKey(), {
    action: "auth",
    language: lang === "pt" ? "pt-br" : "en",
  });
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [nonce, setNonce] = useState("");
  const [needsNonce, setNeedsNonce] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const checks = passwordChecks(next);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    setSuccess("");
    const invalid = setting
      ? validatePasswordSet({ next, confirm })
      : validatePasswordChange({ current, next, confirm });
    if (invalid) {
      setError(t(`${K}.${invalid}`));
      return;
    }
    if (needsNonce && !nonce.trim()) {
      setError(t(`${K}.nonceInvalid`));
      return;
    }
    setBusy(true);
    try {
      const pendingNonce = needsNonce ? nonce.trim() : undefined;
      const result = setting
        ? await setFirstPassword(supabase, { next, nonce: pendingNonce })
        : await changePassword(supabase, {
            email,
            current,
            next,
            captchaToken: needsNonce ? undefined : await turnstile.getToken(),
            nonce: pendingNonce,
          });
      if (result.status === "updated") {
        setCurrent("");
        setNext("");
        setConfirm("");
        setNonce("");
        setNeedsNonce(false);
        setSuccess(t(setting ? `${K}.passwordSet` : `${K}.passwordUpdated`));
        // Supabase returns the account with its new e-mail identity: the card becomes "Alterar senha".
        if (setting && result.user && hasPasswordLogin(result.user)) setLocalUser(result.user);
      } else if (result.status === "nonce_required") {
        setNeedsNonce(true);
        setSuccess(t(`${K}.nonceSent`));
      } else {
        setError(t(`${K}.${result.key}`));
      }
    } catch {
      setError(t(`${K}.passwordError`));
    } finally {
      turnstile.reset();
      setBusy(false);
    }
  };

  const field = (
    id: string,
    label: string,
    value: string,
    onChange: (v: string) => void,
    autoComplete: string,
  ) => (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs font-semibold text-foreground">
        {label}
      </Label>
      <Input
        id={id}
        type="password"
        autoComplete={autoComplete}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={busy}
        className="h-10 rounded-xl"
      />
    </div>
  );

  return (
    <form
      onSubmit={submit}
      noValidate
      className="space-y-4"
      aria-describedby="change-password-help"
      data-testid={setting ? "set-password-form" : "change-password-form"}
    >
      <div>
        <p className="flex items-center gap-2 text-sm font-bold text-foreground">
          <KeyRound className="h-4 w-4 text-primary" aria-hidden="true" />
          {t(setting ? `${K}.setPasswordTitle` : `${K}.changePasswordTitle`)}
        </p>
        <p id="change-password-help" className="mt-0.5 text-xs text-muted-foreground">
          {t(setting ? `${K}.setPasswordDescription` : `${K}.changePasswordDescription`)}
        </p>
      </div>
      <div className={`grid gap-4 ${setting ? "sm:grid-cols-2" : "sm:grid-cols-3"}`}>
        {!setting &&
          field(
            "current-password",
            t(`${K}.currentPassword`),
            current,
            setCurrent,
            "current-password",
          )}
        {field("new-password", t(`${K}.newPassword`), next, setNext, "new-password")}
        {field(
          "confirm-new-password",
          t(`${K}.confirmPassword`),
          confirm,
          setConfirm,
          "new-password",
        )}
      </div>
      {next.length > 0 && (
        <ul className="grid gap-1 rounded-xl bg-secondary/40 p-3 text-xs font-semibold sm:grid-cols-2">
          {(
            [
              ["length", "reqLength"],
              ["uppercase", "reqUppercase"],
              ["lowercase", "reqLowercase"],
              ["number", "reqNumber"],
              ["special", "reqSpecial"],
            ] as const
          ).map(([check, label]) => (
            <li key={check} className={checks[check] ? "text-emerald-700" : "text-rose-600/80"}>
              {checks[check] ? "✓" : "•"} {t(`${K}.${label}`)}
            </li>
          ))}
        </ul>
      )}
      {needsNonce &&
        field("password-nonce", t(`${K}.nonceLabel`), nonce, setNonce, "one-time-code")}
      {!setting && <AccountTurnstile controller={turnstile} />}
      {error && (
        <p role="alert" className="rounded-xl bg-rose-50 p-3 text-xs font-semibold text-rose-700">
          {error}
        </p>
      )}
      {success && (
        <p
          role="status"
          className="rounded-xl bg-emerald-50 p-3 text-xs font-semibold text-emerald-800"
        >
          {success}
        </p>
      )}
      <div className="flex justify-end">
        <button
          type="submit"
          disabled={busy}
          className="inline-flex h-10 w-full items-center justify-center rounded-xl bg-[#163020] px-5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-emerald-950 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
        >
          {busy ? t(`${K}.saving`) : t(setting ? `${K}.submitSetPassword` : `${K}.submitPassword`)}
        </button>
      </div>
    </form>
  );
}
