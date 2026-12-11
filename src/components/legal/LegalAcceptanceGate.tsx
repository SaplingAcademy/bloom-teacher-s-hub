import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { User } from "@supabase/supabase-js";
import { useLanguage } from "@/hooks/use-language";
import { LegalAcceptanceCheckbox } from "@/components/legal/LegalAcceptanceCheckbox";
import {
  acceptLegalDocuments,
  fetchMyLegalStatus,
  LegalAcceptanceError,
  legalSourceFor,
  takeOAuthLegalIntent,
} from "@/lib/legal-documents";

export const legalStatusQueryKey = (userId: string | undefined) =>
  ["legal-status", userId] as const;

export type LegalGateState = "loading" | "ok" | "required" | "error";

/**
 * Whether the signed-in teacher still has to accept the current Terms/Privacy. The database decides
 * (`my_legal_status`: only accounts created after the requirement, never students); accounts that
 * existed before, and every account while the migration is not applied, are "ok".
 */
export function useLegalAcceptanceGate(userId: string | undefined) {
  const query = useQuery({
    queryKey: legalStatusQueryKey(userId),
    queryFn: fetchMyLegalStatus,
    enabled: Boolean(userId),
    staleTime: Infinity,
    retry: 1,
  });
  let state: LegalGateState = "loading";
  if (query.isError) state = "error";
  else if (query.data)
    state =
      (query.data.required && !query.data.accepted) || query.data.minorsPending ? "required" : "ok";
  // The minors declaration is shown only while the database says it is pending: once recorded it is
  // never asked again (new Terms versions ask for the Terms only).
  return { state, minorsPending: query.data?.minorsPending === true, refetch: () => void query.refetch() };
}

/**
 * The single place where a teacher accepts the Terms of Use and the Privacy Policy (with the
 * one-time declaration about students under 18 while it is pending): every account created after the requirement (e-mail, Google or invite) sees it
 * on the first access unless the e-mail sign-up already recorded it, before onboarding, the app or
 * the subscription. The box starts unchecked and only an explicit "Aceitar e continuar" records the
 * acceptance (the database sets user, versions and time); "Sair" records nothing. A box the teacher
 * ticked on the sign-up form before "Continuar com Google" is honoured once after the redirect.
 */
export function LegalAcceptanceScreen({
  user,
  state,
  minorsPending = false,
  onRetry,
  onSignOut,
}: {
  user: User;
  state: Exclude<LegalGateState, "ok" | "loading">;
  /** Show (and record) the one-time declaration about students under 18 in the same box. */
  minorsPending?: boolean;
  onRetry: () => void;
  onSignOut: () => void;
}) {
  const { t } = useLanguage();
  const queryClient = useQueryClient();
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const intentHandled = useRef(false);

  const accept = async () => {
    setSaving(true);
    setError("");
    try {
      await acceptLegalDocuments(legalSourceFor(user), { minorsDeclaration: minorsPending });
      await queryClient.invalidateQueries({ queryKey: legalStatusQueryKey(user.id) });
    } catch (err) {
      setError(
        err instanceof LegalAcceptanceError && err.code === "version_mismatch"
          ? t("legal.versionMismatch")
          : t("legal.gateError"),
      );
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (state !== "required" || intentHandled.current) return;
    intentHandled.current = true;
    if (takeOAuthLegalIntent()) {
      setChecked(true);
      void accept();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!checked) {
      setError(t("legal.gateRequired"));
      return;
    }
    void accept();
  };

  const secondaryClass =
    "w-full flex h-11 items-center justify-center rounded-xl border border-border bg-card text-foreground hover:bg-secondary/45 font-bold text-sm shadow-sm transition-colors cursor-pointer";
  const primaryClass =
    "w-full flex h-11 items-center justify-center rounded-xl bg-[#163020] text-white hover:bg-[#163020]/90 font-bold text-sm shadow-sm transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed";

  return (
    <div className="flex min-h-screen w-full flex-col items-center justify-center bg-background px-4 py-10 font-figtree">
      <div className="w-full max-w-md space-y-6 rounded-2xl border border-border bg-card p-8 shadow-lg">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#F4EBE1]">
          <span className="font-outfit text-3xl font-extrabold text-[#163020]">B</span>
        </div>
        {state === "error" ? (
          <>
            <p role="alert" className="text-center text-sm text-muted-foreground">
              {t("legal.statusError")}
            </p>
            <div className="flex flex-col gap-3">
              <button type="button" onClick={onRetry} className={primaryClass}>
                {t("legal.retry")}
              </button>
              <button type="button" onClick={onSignOut} className={secondaryClass}>
                {t("legal.gateSignOut")}
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={submit} noValidate className="space-y-6">
            <div className="space-y-2 text-center">
              <h2 className="font-outfit text-2xl font-bold text-[#163020]">
                {t("legal.gateTitle")}
              </h2>
              <p className="text-sm text-muted-foreground">{t("legal.gateSubtitle")}</p>
            </div>
            <LegalAcceptanceCheckbox
              id="legal-gate-accept"
              withMinors={minorsPending}
              checked={checked}
              onChange={(value) => {
                setChecked(value);
                if (value) setError("");
              }}
              error={error}
            />
            <div className="flex flex-col gap-3">
              <button type="submit" disabled={saving} className={primaryClass}>
                {t("legal.gateContinue")}
              </button>
              <button type="button" onClick={onSignOut} className={secondaryClass}>
                {t("legal.gateSignOut")}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
