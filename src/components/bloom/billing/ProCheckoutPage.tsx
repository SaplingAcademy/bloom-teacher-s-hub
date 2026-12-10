import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CreditCard, Loader2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { languageToLocale } from "@/lib/i18n";
import { PLAN_QUERY_KEY } from "@/hooks/use-plan";
import { useAccessGate } from "@/hooks/use-access-gate";
import { TRIAL_WELCOME_QUERY_KEY } from "@/lib/billing/trial-welcome";
import { ACCESS_GATE_QUERY_KEY } from "@/lib/billing/access-gate";
import {
  cancelProSubscription,
  getBillingOverview,
  startProCheckout,
} from "@/lib/billing/checkout.functions";
import { checkoutErrorKey, formatPriceCents } from "@/lib/billing/checkout-return";
import type { BloomProPaymentMethod } from "@/lib/billing/pro-plan";

const formatDate = (iso: string | null, locale: string) =>
  iso ? new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(new Date(iso)) : "";

/**
 * Bloom Pro subscription page. The server decides availability (environment, testers or public)
 * and creates the hosted checkout; this page only redirects to the AbacatePay URL it returns.
 * New subscriptions are card only: a first subscription starts with the 4-day free trial (card
 * saved, nothing charged), later ones are charged right away. It also shows the current
 * subscription and lets the teacher cancel (during the trial: never charged).
 */
export function ProCheckoutPage(
  // `?metodo=` is accepted for old links; new subscriptions are card only.
  _props: { preferredMethod?: BloomProPaymentMethod | null } = {},
) {
  const { t, lang } = useLanguage();
  const { user } = useAuth();
  const locale = languageToLocale(lang);
  const [pending, setPending] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const queryClient = useQueryClient();

  const overview = useQuery({
    queryKey: ["billing-overview", user?.id],
    enabled: Boolean(user?.id),
    staleTime: 0,
    queryFn: () => getBillingOverview(),
  });
  const availability = overview.data?.checkout;
  const subscription = overview.data?.subscription ?? null;
  const accessGate = useAccessGate(user?.id);
  const blocked = accessGate.data?.gate === "subscription_required";

  const cancel = async () => {
    setCancelling(true);
    setErrorKey(null);
    try {
      await cancelProSubscription();
      await overview.refetch();
      void queryClient.invalidateQueries({ queryKey: PLAN_QUERY_KEY(user?.id) });
      void queryClient.invalidateQueries({ queryKey: ACCESS_GATE_QUERY_KEY(user?.id) });
      void queryClient.invalidateQueries({ queryKey: TRIAL_WELCOME_QUERY_KEY(user?.id) });
    } catch (error) {
      setErrorKey(checkoutErrorKey(error));
    } finally {
      setCancelling(false);
    }
  };

  const start = async () => {
    setPending(true);
    setErrorKey(null);
    try {
      const { url } = await startProCheckout({ data: { method: "CARD" } });
      window.location.assign(url);
    } catch (error) {
      setErrorKey(checkoutErrorKey(error));
      setPending(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-semibold text-foreground">{t("billingCheckout.title")}</h1>
      <p className="mt-1 text-muted-foreground">{t("billingCheckout.subtitle")}</p>
      {blocked && (
        <p
          role="status"
          className="mt-4 rounded-lg border border-primary/30 bg-primary/5 p-4 text-foreground"
        >
          {/* never had a subscription (new account) vs. trial ended / subscription inactive */}
          {t(subscription ? "billingCheckout.required" : "billingCheckout.requiredNew")}
        </p>
      )}
      {overview.data?.mode === "sandbox" && (
        <p className="mt-3 inline-block rounded-md bg-amber-100 px-3 py-1 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-200">
          {t("billingCheckout.sandbox")}
        </p>
      )}

      {overview.isLoading && (
        <p className="mt-8 text-muted-foreground">{t("billingCheckout.loading")}</p>
      )}
      {overview.isError && (
        <p className="mt-8 text-destructive">{t(checkoutErrorKey(overview.error))}</p>
      )}

      {subscription && (
        <section className="mt-8 rounded-xl border border-border bg-card p-5">
          <h2 className="font-semibold text-foreground">
            {t("billingCheckout.subscription.title")}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t(subscription.method === "PIX" ? "billingCheckout.pix" : "billingCheckout.card")} ·{" "}
            {t(
              `billingCheckout.subscription.status.${subscription.inTrial ? "trialing" : subscription.status}`,
            )}
          </p>
          <p className="mt-3 text-foreground">
            {subscription.inTrial
              ? t(
                  subscription.cancelRequested
                    ? "billingCheckout.subscription.trialCancelled"
                    : "billingCheckout.subscription.trialUntil",
                ).replace("{date}", formatDate(subscription.accessUntil, locale))
              : !subscription.hasAccess
                ? t("billingCheckout.subscription.ended")
                : subscription.cancelRequested
                  ? t("billingCheckout.subscription.cancelRequested").replace(
                      "{date}",
                      formatDate(subscription.accessUntil, locale),
                    )
                  : t("billingCheckout.subscription.accessUntil").replace(
                      "{date}",
                      formatDate(subscription.accessUntil, locale),
                    )}
          </p>
          {subscription.canCancel && !subscription.cancelRequested && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline" className="mt-4" disabled={cancelling}>
                  {cancelling ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
                      {t("billingCheckout.subscription.cancelling")}
                    </>
                  ) : (
                    t("billingCheckout.subscription.cancel")
                  )}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    {t("billingCheckout.subscription.confirmTitle")}
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    {t(
                      subscription.inTrial
                        ? "billingCheckout.subscription.confirmTrialBody"
                        : "billingCheckout.subscription.confirmBody",
                    ).replace("{date}", formatDate(subscription.accessUntil, locale))}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t("billingCheckout.subscription.keep")}</AlertDialogCancel>
                  <AlertDialogAction onClick={() => void cancel()}>
                    {t("billingCheckout.subscription.confirm")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </section>
      )}

      {availability &&
        !availability.available &&
        (!subscription || availability.reason === "legal_required") && (
          <p className="mt-8 rounded-lg border border-border bg-card p-4 text-foreground">
            {t(`billingCheckout.states.${availability.reason}`)}
          </p>
        )}

      {availability?.available && (
        <section className="mt-8 flex flex-col rounded-xl border border-primary bg-card p-5 ring-2 ring-primary/30">
          <CreditCard className="h-6 w-6 text-primary" aria-hidden />
          <h2 className="mt-3 font-semibold text-foreground">{t("billingCheckout.card")}</h2>
          {availability.trialDays > 0 && (
            <p className="mt-2 inline-flex w-fit rounded-full bg-primary/10 px-3 py-1 text-sm font-semibold text-primary">
              {t("billingCheckout.trial.badge").replace("{days}", String(availability.trialDays))}
            </p>
          )}
          <p className="mt-2 text-2xl font-semibold text-foreground">
            {formatPriceCents(availability.priceCents, locale)}
            <span className="text-base font-normal text-muted-foreground">
              {t("billingCheckout.perMonth")}
            </span>
          </p>
          {availability.trialDays > 0 ? (
            <ul className="mt-3 space-y-1.5 text-sm text-muted-foreground">
              {(["cardRequired", "noCharge", "thenPrice", "fullPro", "cancel"] as const).map(
                (key) => (
                  <li key={key} className="flex gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                    <span>
                      {t(`billingCheckout.trial.${key}`)
                        .replace("{days}", String(availability.trialDays))
                        .replace("{price}", formatPriceCents(availability.priceCents, locale))}
                    </span>
                  </li>
                ),
              )}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">{t("billingCheckout.cardHint")}</p>
          )}
          <Button className="mt-5" disabled={pending} onClick={() => void start()}>
            {pending ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
                {t("billingCheckout.redirecting")}
              </>
            ) : availability.trialDays > 0 ? (
              t("billingCheckout.trial.start").replace("{days}", String(availability.trialDays))
            ) : (
              t("billingCheckout.subscribe").replace("{method}", t("billingCheckout.card"))
            )}
          </Button>
          <p className="mt-4 text-sm text-muted-foreground">
            {t(
              availability.trialDays > 0
                ? "billingCheckout.trial.secure"
                : "billingCheckout.secure",
            )}
          </p>
        </section>
      )}

      {errorKey && (
        <p role="alert" className="mt-4 text-destructive">
          {t(errorKey)}
        </p>
      )}
    </div>
  );
}
