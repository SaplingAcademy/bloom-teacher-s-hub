import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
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
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { languageToLocale } from "@/lib/i18n";
import { startPixSwitch, type getBillingOverview } from "@/lib/billing/checkout.functions";
import { checkoutErrorKey, formatPriceCents } from "@/lib/billing/checkout-return";
import { shouldAskPreference, type PaymentPreference } from "@/lib/billing/payment-switch";
import {
  fetchPaymentPreference,
  PAYMENT_PREFERENCE_QUERY_KEY,
  savePaymentPreference,
} from "@/lib/billing/payment-preference";

type PaymentSwitch = Awaited<ReturnType<typeof getBillingOverview>>["paymentSwitch"];

export const formatDateTime = (iso: string | null, locale: string) =>
  iso
    ? new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" }).format(
        new Date(iso),
      )
    : "";

const CHOICE =
  "inline-flex h-9 items-center rounded-full border border-[#c9d3cb] bg-white px-4 text-[13.5px] font-semibold text-[#233229] transition-colors hover:bg-[#f3f6f2] disabled:opacity-70";

/**
 * Card trial on /assinatura: the early "card or Pix?" preference (trial days 1–3, asked once,
 * changeable here) and — only when the server reports it as `available` — the optional early
 * switch to Pix Automático. Saving the preference only writes teacher_payment_preferences: no
 * checkout, no card cancellation, no charge. The switch opens the Pix checkout created by the
 * server; the card is cancelled by the webhook after AbacatePay confirms the first Pix payment.
 */
export function PaymentSwitchSection({ paymentSwitch }: { paymentSwitch: PaymentSwitch }) {
  const { t, lang } = useLanguage();
  const { user } = useAuth();
  const teacherId = user?.id;
  const locale = languageToLocale(lang);
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const active = paymentSwitch.status !== "none" && Boolean(paymentSwitch.firstChargeAt);
  const preferenceQuery = useQuery({
    queryKey: PAYMENT_PREFERENCE_QUERY_KEY(teacherId),
    queryFn: () => fetchPaymentPreference(teacherId!),
    enabled: Boolean(teacherId) && active,
    retry: false,
  });

  if (!active) return null;
  const available = paymentSwitch.status === "available";
  const preference = preferenceQuery.data ?? null;
  const fill = (text: string) =>
    text
      .replace("{chargeAt}", formatDateTime(paymentSwitch.firstChargeAt, locale))
      .replace("{deadline}", formatDateTime(paymentSwitch.switchDeadline, locale))
      .replace("{cardPrice}", formatPriceCents(paymentSwitch.cardPriceCents, locale))
      .replace(/\{pixPrice\}/g, formatPriceCents(paymentSwitch.pixPriceCents, locale));

  const save = async (method: PaymentPreference) => {
    if (!teacherId || saving) return;
    setSaving(true);
    setErrorKey(null);
    try {
      await savePaymentPreference(teacherId, method);
      queryClient.setQueryData(PAYMENT_PREFERENCE_QUERY_KEY(teacherId), method);
      setEditing(false);
    } catch {
      setErrorKey("billingSwitch.preference.saveError");
    } finally {
      setSaving(false);
    }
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

  const ask =
    preferenceQuery.isSuccess && (editing || shouldAskPreference(paymentSwitch, preference));
  const pixStatusKey = available
    ? "billingSwitch.preference.pixAvailable"
    : paymentSwitch.status === "too_late"
      ? "billingSwitch.preference.pixTooLate"
      : "billingSwitch.preference.pixUnavailable";

  return (
    <div data-testid="payment-switch">
      {ask && (
        <div
          data-testid="payment-preference-question"
          className="mt-5 rounded-xl border border-[#d6dfd6] bg-white px-4 py-3.5"
        >
          <p className="text-[14px] font-semibold text-[#233229]">
            {t("billingSwitch.preference.question")}
          </p>
          <p className="mt-1 text-[13px] leading-snug text-[#5b6a60]">
            {t("billingSwitch.preference.hint")}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={saving} onClick={() => void save("CARD")} className={CHOICE}>
              {t("billingSwitch.preference.card")}
            </button>
            <button type="button" disabled={saving} onClick={() => void save("PIX")} className={CHOICE}>
              {t("billingSwitch.preference.pix")}
            </button>
          </div>
        </div>
      )}

      {!ask && preference && (
        <div data-testid="payment-preference" data-preference={preference} className="mt-5 text-[13.5px] leading-snug text-[#3b4a40]">
          <p>
            {preference === "CARD"
              ? fill(t("billingSwitch.preference.savedCard"))
              : t("billingSwitch.preference.savedPix")}
          </p>
          {preference === "PIX" && (
            <p data-testid="pix-preference-status" className="mt-1 text-[#5b6a60]">
              {fill(t(pixStatusKey))}
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-3">
            {preference === "PIX" && available && (
              <button
                type="button"
                data-testid="switch-now"
                onClick={() => setOpen(true)}
                className="inline-flex h-9 items-center rounded-full bg-[#2f5a43] px-4 text-[13.5px] font-semibold text-white hover:bg-[#264b37]"
              >
                {t("billingSwitch.preference.switchNow")}
              </button>
            )}
            <button
              type="button"
              data-testid="change-preference"
              onClick={() => setEditing(true)}
              className="text-[13px] font-medium text-[#3f6b52] underline-offset-2 hover:underline"
            >
              {t("billingSwitch.preference.change")}
            </button>
          </div>
        </div>
      )}

      {available && !(preference === "PIX" && !ask) && (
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
