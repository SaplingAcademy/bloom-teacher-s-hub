import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CheckCircle2, Clock, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { PLAN_QUERY_KEY } from "@/hooks/use-plan";
import { supabase } from "@/lib/supabase";
import {
  RETURN_POLL_INTERVAL_MS,
  resolveCheckoutReturnState,
  type MyBillingAccess,
} from "@/lib/billing/checkout-return";

/**
 * Shown after the AbacatePay checkout. Arriving here proves nothing: the page polls the teacher's
 * own access (RLS-scoped RPC) and only reports success once the verified webhook has activated it.
 */
export function CheckoutReturnPage() {
  const { t } = useLanguage();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [attempts, setAttempts] = useState(0);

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

  const state = resolveCheckoutReturnState(access.data ?? null, attempts);

  useEffect(() => {
    if (state !== "processing" || access.isFetching) return;
    const timer = window.setTimeout(() => {
      setAttempts((n) => n + 1);
      void access.refetch();
    }, RETURN_POLL_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [state, access.isFetching, access]);

  useEffect(() => {
    // refresh the plan (and its upgrade celebration) once the payment is confirmed
    if (state === "confirmed")
      void queryClient.invalidateQueries({ queryKey: PLAN_QUERY_KEY(user?.id) });
  }, [state, queryClient, user?.id]);

  const retry = () => {
    setAttempts(0);
    void access.refetch();
  };

  return (
    <div
      className="mx-auto flex w-full max-w-lg flex-col items-center px-4 py-16 text-center"
      aria-live="polite"
    >
      {state === "confirmed" ? (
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
      {access.isError && state !== "confirmed" && (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {t("billingCheckout.return.error")}
        </p>
      )}
    </div>
  );
}
