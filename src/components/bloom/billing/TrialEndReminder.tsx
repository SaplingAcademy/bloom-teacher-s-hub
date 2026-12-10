import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { languageToLocale } from "@/lib/i18n";
import { getBillingOverview } from "@/lib/billing/checkout.functions";
import {
  fetchTrialIndicatorSource,
  TRIAL_INDICATOR_QUERY_KEY,
  trialDayIndicator,
} from "@/lib/billing/trial-indicator";
import {
  fetchPaymentPreference,
  PAYMENT_PREFERENCE_QUERY_KEY,
} from "@/lib/billing/payment-preference";
import {
  TRIAL_REMINDER_SEEN_KEY,
  trialEndReminder,
  trialReminderMarker,
  type TrialEndReminderKind,
} from "@/lib/billing/payment-switch";

const MESSAGE: Record<TrialEndReminderKind, string> = {
  card: "billingSwitch.reminder.card",
  pix_switch: "billingSwitch.reminder.pixSwitch",
  pix_too_late: "billingSwitch.reminder.pixTooLate",
  none_chosen: "billingSwitch.reminder.none",
};

function readSeen(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeSeen(key: string, value: string) {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // storage unavailable: shown once for this page view only
  }
}

/**
 * Last-day reminder (trial day 4 of 4) in the app shell, according to the saved payment preference.
 * Presentation only: it never writes billing data. Dates come from the webhook-confirmed trial
 * (same source and rule as the header trial pill: own production 'trialing' row with no paid
 * cycle, never manual Pro or super_admin). Shown at most once per sign-in (sessionStorage marker
 * keyed by the session's last sign-in instant, so a new login shows it again) and dismissible.
 * When it does not apply, `children` (the regular trial banner) renders instead.
 */
export function TrialEndReminder({ children, disabled = false }: { children?: ReactNode; disabled?: boolean }) {
  const { user, session } = useAuth();
  const teacherId = user?.id;
  const { t, lang } = useLanguage();
  const locale = languageToLocale(lang);

  const { data: source } = useQuery({
    queryKey: TRIAL_INDICATOR_QUERY_KEY(teacherId),
    queryFn: () => fetchTrialIndicatorSource(teacherId!),
    enabled: Boolean(teacherId),
    staleTime: 60_000,
    retry: false,
  });
  const trial = trialDayIndicator(source ?? null, new Date());
  const lastDay = trial !== null && trial.day === trial.total && !disabled;

  const preference = useQuery({
    queryKey: PAYMENT_PREFERENCE_QUERY_KEY(teacherId),
    queryFn: () => fetchPaymentPreference(teacherId!),
    enabled: Boolean(teacherId) && lastDay,
    retry: false,
  });
  // only a Pix preference needs to know whether the switch is still possible (server decides)
  const needsSwitchStatus = lastDay && preference.data === "PIX";
  const overview = useQuery({
    queryKey: ["billing-overview", teacherId],
    queryFn: () => getBillingOverview(),
    enabled: Boolean(teacherId) && needsSwitchStatus,
    retry: false,
  });

  const ready =
    lastDay && preference.isSuccess && (!needsSwitchStatus || overview.isSuccess || overview.isError);
  const kind = ready
    ? trialEndReminder({
        trialDay: trial!.day,
        trialDays: trial!.total,
        preference: preference.data ?? null,
        switchStatus: overview.data?.paymentSwitch.status ?? null,
      })
    : null;

  const trialEndsAt = source?.trialEndsAt ?? null;
  const storageKey = teacherId ? `${TRIAL_REMINDER_SEEN_KEY}:${teacherId}` : null;
  const marker = trialEndsAt ? trialReminderMarker(session?.user.last_sign_in_at, trialEndsAt) : null;
  const [visible, setVisible] = useState<string | null>(null);

  useEffect(() => {
    if (!kind || !storageKey || !marker || visible === marker) return;
    if (readSeen(storageKey) === marker) return; // already shown in this session
    writeSeen(storageKey, marker);
    setVisible(marker);
  }, [kind, storageKey, marker, visible]);

  if (!kind || !marker || visible !== marker) return <>{children}</>;

  const time = trialEndsAt
    ? new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(new Date(trialEndsAt))
    : "";
  const dismiss = () => setVisible(null);

  return (
    <div
      role="status"
      data-testid="trial-end-reminder"
      data-kind={kind}
      className="flex items-center justify-center gap-3 border-b border-primary/20 bg-primary/5 px-4 py-2 text-sm text-foreground"
    >
      <span>{t(MESSAGE[kind]).replace("{time}", time)}</span>
      {kind === "pix_switch" ? (
        <Link
          to="/assinatura"
          onClick={dismiss}
          className="shrink-0 font-semibold text-primary underline-offset-2 hover:underline"
        >
          {t("billingSwitch.reminder.switch")}
        </Link>
      ) : (
        <button
          type="button"
          onClick={dismiss}
          className="shrink-0 font-semibold text-primary underline-offset-2 hover:underline"
        >
          {t("billingSwitch.reminder.ok")}
        </button>
      )}
      <button
        type="button"
        onClick={dismiss}
        aria-label={t("billingSwitch.reminder.dismiss")}
        className="shrink-0 rounded p-0.5 text-foreground/60 hover:text-foreground"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}
