import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { CheckCircle2, Clock, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { PLAN_QUERY_KEY } from "@/hooks/use-plan";
import { ACCESS_GATE_QUERY_KEY, trialConfirmedDestination } from "@/lib/billing/access-gate";
import { useAccessGate } from "@/hooks/use-access-gate";
import { onboardingGate } from "@/lib/onboarding-status";
import { TRIAL_WELCOME_QUERY_KEY } from "@/lib/billing/trial-welcome";
import { BLOOM_PRO_TRIAL_DAYS } from "@/lib/billing/pro-plan";
import { supabase } from "@/lib/supabase";
import {
  RETURN_POLL_INTERVAL_MS,
  RETURN_POLL_MAX_ATTEMPTS,
  resolveCheckoutReturnState,
  type LatestOwnSubscription,
  type MyBillingAccess,
} from "@/lib/billing/checkout-return";

/**
 * Shown after the AbacatePay checkout. Arriving here proves nothing: the page polls the teacher's
 * own access (RLS-scoped RPC) and only reports success once the verified webhook has activated it.
 */
export function CheckoutReturnPage() {
  const { t } = useLanguage();
  const { user, profile, loading: authLoading, error: authError } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [attempts, setAttempts] = useState(0);
  // Same cached gate as the app layout: the redirect happens only once it already reads the trial.
  const accessGate = useAccessGate(user?.id);
  const onboarding = onboardingGate({ loading: authLoading, error: authError, profile });
  const [gateChecks, setGateChecks] = useState(0);
  const toastShown = useRef(false);

  const access = useQuery({
    queryKey: ["my-billing-access", user?.id],
    enabled: Boolean(user?.id),
    staleTime: 0,
    queryFn: async (): Promise<MyBillingAccess | null> => {
      const { data, error } = await supabase.rpc("my_billing_access");
      if (error) throw error;
      const row = (Array.isArray(data) ? data[0] : data) as MyBillingAccess | undefined;
      return row ?? null;
    },
  });

  // Sandbox payments never grant commercial access; their result shows only on the own row (RLS).
  const latest = useQuery({
    queryKey: ["my-latest-billing-subscription", user?.id],
    enabled: Boolean(user?.id),
    staleTime: 0,
    queryFn: async (): Promise<LatestOwnSubscription | null> => {
      const { data, error } = await supabase
        .from("billing_subscriptions")
        .select("status, dev_mode")
        .eq("teacher_id", user!.id)
        // a second subscription marked 'duplicate' never represents the teacher's subscription
        .neq("status", "duplicate")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return (data as LatestOwnSubscription | null) ?? null;
    },
  });

  const state = resolveCheckoutReturnState(access.data ?? null, attempts, latest.data ?? null);
  const fetching = access.isFetching || latest.isFetching;

  useEffect(() => {
    if (state !== "processing" || fetching) return;
    const timer = window.setTimeout(() => {
      setAttempts((n) => n + 1);
      void access.refetch();
      void latest.refetch();
    }, RETURN_POLL_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [state, fetching, access, latest]);

  useEffect(() => {
    // refresh the plan (and its upgrade celebration) once the payment is confirmed
    if (state === "confirmed")
      void queryClient.invalidateQueries({ queryKey: PLAN_QUERY_KEY(user?.id) });
    // the app gate leaves "subscription required" once the trial or the payment is recorded
    if (state === "confirmed" || state === "trial_confirmed")
      void queryClient.invalidateQueries({ queryKey: ACCESS_GATE_QUERY_KEY(user?.id) });
    // the welcome pop-up reads the webhook-confirmed trial again (shown once back in the app)
    if (state === "trial_confirmed")
      void queryClient.invalidateQueries({ queryKey: TRIAL_WELCOME_QUERY_KEY(user?.id) });
  }, [state, queryClient, user?.id]);

  // Trial confirmed by the webhook: no intermediate screen. Wait until the app gate reads it too
  // (never earlier, so "/" cannot bounce back to /assinatura), then open the pending questionnaire
  // or, if it was already answered or skipped, the app. If the gate cannot confirm it in time (or
  // cannot be read), the confirmation screen below stays as the fallback with its button.
  const trialStarted = state === "trial_confirmed";
  const destination =
    trialStarted && !accessGate.isFetching
      ? trialConfirmedDestination({ gate: accessGate.data?.gate, onboarding })
      : null;
  const gateGaveUp =
    trialStarted && !destination && (accessGate.isError || gateChecks >= RETURN_POLL_MAX_ATTEMPTS);

  useEffect(() => {
    if (!trialStarted || onboarding !== "pending" || toastShown.current) return;
    toastShown.current = true;
    toast.success(t("billingCheckout.return.trialOnboardingToast"), { id: "bloom-trial-started", duration: 6000 });
  }, [trialStarted, onboarding, t]);

  const redirected = useRef(false);
  useEffect(() => {
    if (!destination || redirected.current) return;
    redirected.current = true;
    navigate({ to: destination, replace: true });
  }, [destination, navigate]);

  useEffect(() => {
    if (!trialStarted || destination || gateGaveUp || accessGate.isFetching) return;
    const timer = window.setTimeout(() => {
      setGateChecks((n) => n + 1);
      void accessGate.refetch();
    }, RETURN_POLL_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [trialStarted, destination, gateGaveUp, accessGate]);

  const retry = () => {
    setAttempts(0);
    void access.refetch();
    void latest.refetch();
  };

  return (
    <div
      className="mx-auto flex w-full max-w-lg flex-col items-center px-4 py-16 text-center"
      aria-live="polite"
    >
      {state === "sandbox_confirmed" ? (
        <>
          <CheckCircle2 className="h-12 w-12 text-primary" aria-hidden />
          <h1 className="mt-4 text-2xl font-semibold text-foreground">
            {t("billingCheckout.return.sandboxTitle")}
          </h1>
          <p className="mt-2 text-muted-foreground">{t("billingCheckout.return.sandboxBody")}</p>
          <Button asChild className="mt-6">
            <Link to="/">{t("billingCheckout.return.goHome")}</Link>
          </Button>
        </>
      ) : trialStarted && !gateGaveUp ? (
        <>
          <Loader2 className="h-12 w-12 animate-spin text-primary" aria-hidden />
          <h1 className="mt-4 text-2xl font-semibold text-foreground">
            {t("billingCheckout.return.trialRedirecting")}
          </h1>
        </>
      ) : state === "trial_confirmed" ? (
        <>
          <CheckCircle2 className="h-12 w-12 text-primary" aria-hidden />
          <h1 className="mt-4 text-2xl font-semibold text-foreground">
            {t("billingCheckout.return.trialTitle")}
          </h1>
          <p className="mt-2 text-muted-foreground">
            {t("billingCheckout.return.trialBody").replace("{days}", String(BLOOM_PRO_TRIAL_DAYS))}
          </p>
          <Button asChild className="mt-6">
            <Link to="/">{t("billingCheckout.return.goHome")}</Link>
          </Button>
        </>
      ) : state === "confirmed" ? (
        <>
          <CheckCircle2 className="h-12 w-12 text-primary" aria-hidden />
          <h1 className="mt-4 text-2xl font-semibold text-foreground">
            {t("billingCheckout.return.confirmedTitle")}
          </h1>
          <p className="mt-2 text-muted-foreground">{t("billingCheckout.return.confirmedBody")}</p>
          <Button asChild className="mt-6">
            <Link to="/">{t("billingCheckout.return.goHome")}</Link>
          </Button>
        </>
      ) : state === "timeout" ? (
        <>
          <Clock className="h-12 w-12 text-muted-foreground" aria-hidden />
          <h1 className="mt-4 text-2xl font-semibold text-foreground">
            {t("billingCheckout.return.timeoutTitle")}
          </h1>
          <p className="mt-2 text-muted-foreground">{t("billingCheckout.return.timeoutBody")}</p>
          <Button variant="outline" className="mt-6" onClick={retry}>
            {t("billingCheckout.return.retry")}
          </Button>
        </>
      ) : (
        <>
          <Loader2 className="h-12 w-12 animate-spin text-primary" aria-hidden />
          <h1 className="mt-4 text-2xl font-semibold text-foreground">
            {t("billingCheckout.return.processingTitle")}
          </h1>
          <p className="mt-2 text-muted-foreground">{t("billingCheckout.return.processingBody")}</p>
        </>
      )}
      {(access.isError || latest.isError) && state === "processing" && (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {t("billingCheckout.return.error")}
        </p>
      )}
    </div>
  );
}
