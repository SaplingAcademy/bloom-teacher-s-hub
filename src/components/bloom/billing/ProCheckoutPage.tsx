import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CreditCard, Loader2, QrCode } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { languageToLocale } from "@/lib/i18n";
import { getProCheckoutAvailability, startProCheckout } from "@/lib/billing/checkout.functions";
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

/**
 * Sandbox Bloom Pro checkout. The server decides availability (tester-only, sandbox key) and
 * creates the hosted checkout; this page only redirects to the AbacatePay URL it returns.
 */
export function ProCheckoutPage() {
  const { t, lang } = useLanguage();
  const { user } = useAuth();
  const locale = languageToLocale(lang);
  const [pending, setPending] = useState<BloomProPaymentMethod | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const availability = useQuery({
    queryKey: ["billing-checkout-availability", user?.id],
    enabled: Boolean(user?.id),
    staleTime: 0,
    queryFn: () => getProCheckoutAvailability(),
  });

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
      <p className="mt-3 inline-block rounded-md bg-amber-100 px-3 py-1 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-200">
        {t("billingCheckout.sandbox")}
      </p>

      {availability.isLoading && (
        <p className="mt-8 text-muted-foreground">{t("billingCheckout.loading")}</p>
      )}
      {availability.isError && (
        <p className="mt-8 text-destructive">{t(checkoutErrorKey(availability.error))}</p>
      )}
      {availability.data && !availability.data.available && (
        <p className="mt-8 rounded-lg border border-border bg-card p-4 text-foreground">
          {t(`billingCheckout.states.${availability.data.reason}`)}
        </p>
      )}

      {availability.data?.available && (
        <>
          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            {METHODS.map(({ method, icon: Icon, label, hint }) => (
              <div
                key={method}
                className="flex flex-col rounded-xl border border-border bg-card p-5"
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
