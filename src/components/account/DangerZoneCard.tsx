import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { AlertTriangle, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { useTurnstile } from "@/hooks/use-turnstile";
import { supabase } from "@/lib/supabase";
import { readTurnstileSiteKey } from "@/lib/turnstile";
import { markOAuthPending, oauthRedirectUrl, clearOAuthPending } from "@/lib/oauth-callback";
import { hasPasswordLogin, isRecentAuthentication } from "@/lib/account/account-security";
import { reverifyPassword } from "@/lib/account/change-password";
import { deleteMyAccount } from "@/lib/account/account.functions";
import { LEGAL_PRIVACY_PATH } from "@/lib/legal-documents";
import type { useDataExport } from "@/hooks/use-data-export";
import { AccountTurnstile } from "./AccountTurnstile";
import { DataExportStatusText } from "./DataExportCard";

type DataExporter = ReturnType<typeof useDataExport>;

const K = "accountSettings";
const KNOWN_ERRORS = new Set([
  "ACCOUNT_DELETION_AUTH_REQUIRED",
  "ACCOUNT_DELETION_REAUTH_REQUIRED",
  "ACCOUNT_DELETION_CONFIRMATION_REQUIRED",
  "ACCOUNT_DELETION_UNAVAILABLE",
  "ACCOUNT_DELETION_NOT_ALLOWED",
  "ACCOUNT_DELETION_IN_PROGRESS",
  "BILLING_UNAVAILABLE",
  "BILLING_CANCEL_FAILED",
  "BILLING_STATUS_UNAVAILABLE",
  "BILLING_CANCEL_UNCONFIRMED",
  "BILLING_CHECKOUT_PENDING",
  "BILLING_CHECKOUT_UNCONFIRMED",
  "BILLING_OTHER_ENVIRONMENT",
  "ACCOUNT_DELETION_FAILED",
]);

export function deletionErrorKey(error: unknown): string {
  const code = error instanceof Error ? error.message : "";
  return `${K}.errors.${KNOWN_ERRORS.has(code) ? code : "ACCOUNT_DELETION_FAILED"}`;
}

/** "Zona de perigo" → Excluir minha conta (confirmation window, reauthentication, server deletion). */
export function DangerZoneCard({ exporter }: { exporter: DataExporter }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  return (
    <section
      aria-labelledby="danger-zone-title"
      className="space-y-4 rounded-2xl border border-rose-200/70 bg-card p-6 shadow-[var(--shadow-sm)]"
    >
      <div className="border-b border-border/60 pb-4">
        <h3
          id="danger-zone-title"
          className="flex items-center gap-2 font-display text-lg font-bold text-rose-700"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          {t(`${K}.dangerTitle`)}
        </h3>
        <p className="mt-0.5 text-xs text-muted-foreground">{t(`${K}.dangerDescription`)}</p>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">{t(`${K}.deleteAccountHint`)}</p>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex h-10 w-full shrink-0 items-center justify-center gap-2 rounded-xl border border-rose-300 bg-card px-4 text-sm font-bold text-rose-700 transition-colors hover:bg-rose-50 sm:w-auto"
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          {t(`${K}.deleteAccount`)}
        </button>
      </div>
      {open && <DeleteAccountDialog exporter={exporter} onClose={() => setOpen(false)} />}
    </section>
  );
}

function DeleteAccountDialog({
  exporter,
  onClose,
}: {
  exporter: DataExporter;
  onClose: () => void;
}) {
  const { t, lang } = useLanguage();
  const { user, session, signOut } = useAuth();
  const navigate = useNavigate();
  const hasPassword = hasPasswordLogin(user);
  const turnstile = useTurnstile(hasPassword ? readTurnstileSiteKey() : null, {
    action: "auth",
    language: lang === "pt" ? "pt-br" : "en",
  });
  const [understood, setUnderstood] = useState(false);
  const [typed, setTyped] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [needsReauth, setNeedsReauth] = useState(false);
  // Google-only accounts confirm by signing in again (fresh `amr` in the session token).
  const googleFresh =
    !hasPassword &&
    Boolean(session?.access_token && isRecentAuthentication(session.access_token, new Date()));
  useEffect(() => {
    if (!hasPassword && !googleFresh) setNeedsReauth(true);
  }, [hasPassword, googleFresh]);

  const word = t(`${K}.confirmWord`);
  const confirmed = typed.trim().toUpperCase() === word;
  const canSubmit =
    understood && confirmed && !busy && (hasPassword ? password.length > 0 : googleFresh);

  const reauthWithGoogle = async () => {
    markOAuthPending(sessionStorage);
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: oauthRedirectUrl(window.location.origin) },
    });
    if (oauthError) {
      clearOAuthPending(sessionStorage);
      setError(t(`${K}.errors.ACCOUNT_DELETION_REAUTH_REQUIRED`));
    }
  };

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setError("");
    try {
      if (hasPassword) {
        const failed = await reverifyPassword(
          supabase,
          user?.email ?? "",
          password,
          await turnstile.getToken(),
        );
        if (failed) {
          setError(t(`${K}.${failed.status === "error" ? failed.key : "passwordError"}`));
          return;
        }
      }
      await deleteMyAccount({ data: { confirmation: typed.trim() } });
      toast.success(t(`${K}.deleted`));
      try {
        await signOut();
      } catch {
        /* the account no longer exists: local data is purged by signOut anyway */
      }
      navigate({ to: "/auth", replace: true });
    } catch (err) {
      const key = deletionErrorKey(err);
      if (key.endsWith("ACCOUNT_DELETION_REAUTH_REQUIRED") && !hasPassword) setNeedsReauth(true);
      setError(t(key));
    } finally {
      if (hasPassword) turnstile.reset();
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] gap-4 overflow-y-auto rounded-2xl p-5 sm:max-w-md">
        <DialogHeader className="space-y-1.5 text-left">
          <DialogTitle className="font-display text-lg font-extrabold text-foreground">
            {t(`${K}.dialogTitle`)}
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {t(`${K}.dialogBodyBefore`)}
            <a
              href={LEGAL_PRIVACY_PATH}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-foreground underline underline-offset-2 hover:text-primary"
            >
              {t(`${K}.dialogPrivacyLink`)}
            </a>
            {t(`${K}.dialogBodyAfter`)}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-sm">
          <p className="text-xs text-muted-foreground">
            {t(`${K}.exportPrompt`)}{" "}
            <button
              type="button"
              onClick={() => void exporter.run()}
              disabled={exporter.status === "running" || busy}
              className="font-semibold text-primary underline underline-offset-2 hover:text-primary/80 disabled:cursor-wait disabled:opacity-60"
            >
              {t(`${K}.exportLink`)}
            </button>
          </p>
          <DataExportStatusText exporter={exporter} className="text-xs" />

          <div className="flex items-start gap-3">
            <Checkbox
              id="delete-understand"
              checked={understood}
              onCheckedChange={(value) => setUnderstood(value === true)}
              disabled={busy}
              className="mt-0.5"
            />
            <label htmlFor="delete-understand" className="text-sm leading-snug text-foreground">
              {t(`${K}.understand`)}
            </label>
          </div>

          <div className="space-y-1">
            <Label htmlFor="delete-confirm-word" className="text-xs font-semibold">
              {t(`${K}.confirmLabel`)}
            </Label>
            <Input
              id="delete-confirm-word"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              disabled={busy}
              className="h-10 rounded-xl"
            />
          </div>

          {hasPassword ? (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="delete-password" className="text-xs font-semibold">
                  {t(`${K}.reauthPasswordLabel`)}
                </Label>
                <Input
                  id="delete-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={busy}
                  className="h-10 rounded-xl"
                />
              </div>
              <AccountTurnstile controller={turnstile} />
            </>
          ) : (
            needsReauth && (
              <div className="space-y-2 rounded-xl bg-secondary/40 p-3">
                <p className="text-xs text-muted-foreground">{t(`${K}.reauthGoogle`)}</p>
                <button
                  type="button"
                  onClick={reauthWithGoogle}
                  className="inline-flex h-9 items-center rounded-xl border border-border bg-card px-3 text-xs font-bold text-foreground hover:bg-secondary/60"
                >
                  {t(`${K}.reauthGoogleButton`)}
                </button>
              </div>
            )
          )}

          {error && (
            <p
              role="alert"
              className="rounded-xl bg-rose-50 p-3 text-xs font-semibold text-rose-700"
            >
              {error}
            </p>
          )}
        </div>

        <DialogFooter className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end sm:space-x-0">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="inline-flex h-10 items-center justify-center rounded-xl bg-[#163020] px-4 text-sm font-bold text-white hover:bg-emerald-950 disabled:opacity-50"
          >
            {t(`${K}.cancel`)}
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={!canSubmit}
            className="inline-flex h-10 items-center justify-center rounded-xl border border-rose-300 bg-rose-600 px-4 text-sm font-bold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? t(`${K}.deleting`) : t(`${K}.deletePermanently`)}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
