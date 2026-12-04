import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CreditCard, Loader2, QrCode } from "lucide-react";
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
import {
  cancelProSubscription,
  getBillingOverview,
  startProCheckout,
} from "@/lib/billing/checkout.functions";
import { checkoutErrorKey, formatPriceCents } from "@/lib/billing/checkout-return";
import { BLOOM_PRO_MONTHLY_PRICE_CENTS, type BloomProPaymentMethod } from "@/lib/billing/pro-plan";

const METHODS: {
  method: BloomProPaymentMethod;
  icon: typeof QrCode;
  label: string;
  hint: string;
}[] = [
  { method: "PIX", icon: QrCode, label: "billingCheckout.pix", hint: "billingCheckout.pixHint" },
  {
    method: "CARD",
    icon: CreditCard,
    label: "billingCheckout.card",
    hint: "billingCheckout.cardHint",
  },
];

const formatDate = (iso: string | null, locale: string) =>
  iso ? new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(new Date(iso)) : "";

/**
 * Bloom Pro subscription page. The server decides availability (environment, testers or public)
 * and creates the hosted checkout; this page only redirects to the AbacatePay URL it returns.
 * It also shows the current subscription and lets the teacher cancel at the end of the paid period.
 */
export function ProCheckoutPage({
  preferredMethod = null,
}: {
  /** From `?metodo=`: only highlights an option; the checkout starts on the teacher's click. */
  preferredMethod?: BloomProPaymentMethod | null;
} = {}) {
  const { t, lang } = useLanguage();
  const { user } = useAuth();
  const locale = languageToLocale(lang);
  const [pending, setPending] = useState<BloomProPaymentMethod | null>(null);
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

  const cancel = async () => {
    setCancelling(true);
    setErrorKey(null);
    try {
      await cancelProSubscription();
      await overview.refetch();
      void queryClient.invalidateQueries({ queryKey: PLAN_QUERY_KEY(user?.id) });
    } catch (error) {
      setErrorKey(checkoutErrorKey(error));
    } finally {
      setCancelling(false);
    }
  };

  const start = async (method: BloomProPaymentMethod) => {
    setPending(method);
    setErrorKey(null);
    try {
      const { url } = await startProCheckout({ data: { method } });
      window.location.assign(url);
    } catch (error) {
      setErrorKey(checkoutErrorKey(error));
      setPending(null);
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-semibold text-foreground">{t("billingCheckout.title")}</h1>
      <p className="mt-1 text-muted-foreground">{t("billingCheckout.subtitle")}</p>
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
            {t(`billingCheckout.subscription.status.${subscription.status}`)}
          </p>
          <p className="mt-3 text-foreground">
            {!subscription.hasAccess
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
                    {t("billingCheckout.subscription.confirmBody").replace(
                      "{date}",
                      formatDate(subscription.accessUntil, locale),
                    )}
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

      {availability && !availability.available && !subscription && (
        <p className="mt-8 rounded-lg border border-border bg-card p-4 text-foreground">
          {t(`billingCheckout.states.${availability.reason}`)}
        </p>
      )}

      {availability?.available && (
        <>
          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            {METHODS.map(({ method, icon: Icon, label, hint }) => (
              <div
                key={method}
                className={`flex flex-col rounded-xl border bg-card p-5 ${
                  preferredMethod === method
                    ? "border-primary ring-2 ring-primary"
                    : "border-border"
                }`}
                aria-current={preferredMethod === method ? "true" : undefined}
              >
                <Icon className="h-6 w-6 text-primary" aria-hidden />
                <h2 className="mt-3 font-semibold text-foreground">{t(label)}</h2>
                <p className="mt-1 text-2xl font-semibold text-foreground">
                  {formatPriceCents(BLOOM_PRO_MONTHLY_PRICE_CENTS[method], locale)}
                  <span className="text-base font-normal text-muted-foreground">
                    {t("billingCheckout.perMonth")}
                  </span>
                </p>
                <p className="mt-2 flex-1 text-sm text-muted-foreground">{t(hint)}</p>
                <Button
                  className="mt-4"
                  disabled={pending !== null}
                  onClick={() => void start(method)}
                >
                  {pending === method ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
                      {t("billingCheckout.redirecting")}
                    </>
                  ) : (
                    t("billingCheckout.subscribe").replace("{method}", t(label))
                  )}
                </Button>
              </div>
            ))}
          </div>
          <p className="mt-4 text-sm text-muted-foreground">{t("billingCheckout.secure")}</p>
        </>
      )}

      {errorKey && (
        <p role="alert" className="mt-4 text-destructive">
          {t(errorKey)}
        </p>
      )}
    </div>
  );
}
