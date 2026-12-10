import { useState } from "react";
import { Loader2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useLanguage } from "@/hooks/use-language";
import { languageToLocale } from "@/lib/i18n";
import { getUserItem, setUserItem } from "@/lib/user-storage";
import { startPixSwitch, type getBillingOverview } from "@/lib/billing/checkout.functions";
import { checkoutErrorKey, formatPriceCents } from "@/lib/billing/checkout-return";
import { CHARGE_NOTICE_DISMISS_KEY } from "@/lib/billing/payment-switch";

type PaymentSwitch = Awaited<ReturnType<typeof getBillingOverview>>["paymentSwitch"];

const formatDateTime = (iso: string | null, locale: string) =>
  iso
    ? new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" }).format(
        new Date(iso),
      )
    : "";

/**
 * Card trial on /assinatura: from trial day 3 the real date/time of the first card charge, and —
 * only when the server offers it (status "available") — the switch to Pix Automático. Presentation
 * only: "Continuar no cartão" just hides the notice on this device (nothing is sent, the charge
 * stays scheduled); the switch only opens the Pix checkout created by the server, and the card is
 * cancelled by the webhook after AbacatePay confirms the first Pix payment.
 */
export function PaymentSwitchSection({
  paymentSwitch,
  trialEndsAt,
}: {
  paymentSwitch: PaymentSwitch;
  trialEndsAt: string | null;
}) {
  const { t, lang } = useLanguage();
  const locale = languageToLocale(lang);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const chargeKey = paymentSwitch.firstChargeAt ?? "";
  const [dismissed, setDismissed] = useState(() => {
    try {
      return chargeKey !== "" && getUserItem(CHARGE_NOTICE_DISMISS_KEY) === chargeKey;
    } catch {
      return false;
    }
  });

  if (paymentSwitch.status === "none" || !paymentSwitch.firstChargeAt) return null;
  const available = paymentSwitch.status === "available";
  const fill = (text: string) =>
    text
      .replace("{trialEnd}", formatDateTime(trialEndsAt ?? paymentSwitch.firstChargeAt, locale))
      .replace("{chargeAt}", formatDateTime(paymentSwitch.firstChargeAt, locale))
      .replace("{deadline}", formatDateTime(paymentSwitch.switchDeadline, locale))
      .replace("{cardPrice}", formatPriceCents(paymentSwitch.cardPriceCents, locale))
      .replace(/\{pixPrice\}/g, formatPriceCents(paymentSwitch.pixPriceCents, locale));

  const keepCard = () => {
    try {
      setUserItem(CHARGE_NOTICE_DISMISS_KEY, chargeKey);
    } catch {
      // device storage unavailable: hidden for this visit only
    }
    setDismissed(true);
  };

  const goToPix = async () => {
    setPending(true);
    setErrorKey(null);
    try {
      const { url } = await startPixSwitch();
      window.location.assign(url);
    } catch (error) {
      setErrorKey(checkoutErrorKey(error));
      setPending(false);
    }
  };

  return (
    <div data-testid="payment-switch">
      {paymentSwitch.showChargeNotice && !dismissed && (
        <div
          role="status"
          data-testid="charge-notice"
          className="mt-5 rounded-xl border border-[#d6dfd6] bg-white px-4 py-3.5"
        >
          <p className="text-[14px] font-semibold text-[#233229]">
            {t("billingSwitch.notice.title")}
          </p>
          <p className="mt-1.5 text-[13.5px] leading-snug text-[#3b4a40]">
            {fill(t("billingSwitch.notice.body"))}
          </p>
          {paymentSwitch.status === "too_late" && (
            <p className="mt-1.5 text-[13px] leading-snug text-[#5b6a60]">
              {t("billingSwitch.notice.tooLate")}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={keepCard}
              className="inline-flex h-9 items-center rounded-full bg-[#2f5a43] px-4 text-[13.5px] font-semibold text-white hover:bg-[#264b37]"
            >
              {t("billingSwitch.notice.keepCard")}
            </button>
            {available && (
              <button
                type="button"
                onClick={() => setOpen(true)}
                className="inline-flex h-9 items-center rounded-full border border-[#c9d3cb] bg-white px-4 text-[13.5px] font-semibold text-[#233229] hover:bg-[#f3f6f2]"
              >
                {t("billingSwitch.notice.requestPix")}
              </button>
            )}
          </div>
        </div>
      )}

      {available && (
        <button
          type="button"
          data-testid="change-payment-method"
          onClick={() => setOpen(true)}
          className="mt-4 block text-[13px] font-medium text-[#3f6b52] underline-offset-2 hover:underline"
        >
          {t("billingSwitch.change")}
        </button>
      )}

      {errorKey && (
        <p role="alert" className="mt-3 text-[13.5px] text-destructive">
          {t(errorKey)}
        </p>
      )}

      <AlertDialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("billingSwitch.dialog.title")}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-left text-[14px] leading-snug">
                <p>{fill(t("billingSwitch.dialog.paysNow"))}</p>
                <p>{t("billingSwitch.dialog.cardKept")}</p>
                <p>{fill(t("billingSwitch.dialog.ifNotDone"))}</p>
                <p>{fill(t("billingSwitch.dialog.monthly"))}</p>
                <p className="text-[13px]">{fill(t("billingSwitch.dialog.deadline"))}</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>{t("billingSwitch.dialog.keep")}</AlertDialogCancel>
            <button
              type="button"
              disabled={pending}
              onClick={() => void goToPix()}
              className="inline-flex h-10 items-center justify-center rounded-md bg-[#2f5a43] px-4 text-sm font-semibold text-white hover:bg-[#264b37] disabled:opacity-70"
            >
              {pending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
                  {t("billingSwitch.dialog.redirecting")}
                </>
              ) : (
                t("billingSwitch.dialog.confirm")
              )}
            </button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
