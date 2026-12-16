import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2 } from "lucide-react";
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
import { BloomMark } from "@/components/bloom/Logo";
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { languageToLocale } from "@/lib/i18n";
import { PLAN_QUERY_KEY } from "@/hooks/use-plan";
import { useAccessGate } from "@/hooks/use-access-gate";
import { TRIAL_WELCOME_QUERY_KEY } from "@/lib/billing/trial-welcome";
import { ACCESS_GATE_QUERY_KEY, appShellMode } from "@/lib/billing/access-gate";
import {
  cancelProSubscription,
  getBillingOverview,
  restoreRegularizedAccess,
  startProCheckout,
} from "@/lib/billing/checkout.functions";
import {
  CHECKOUT_BUSY_RETRY_MS,
  checkoutErrorKey,
  formatPriceCents,
  autoRetryWaitingKey,
  withCheckoutTimeout,
} from "@/lib/billing/checkout-return";
import type { BloomProPaymentMethod } from "@/lib/billing/pro-plan";
import {
  subscriptionLineKey,
  subscriptionStatusKey,
  subscriptionViewKind,
  type SubscriptionViewKind,
} from "@/lib/billing/subscription-view";
import { cn } from "@/lib/utils";

/** The owner's arch pattern artwork, used as delivered (only cropped by object-fit). */
export const BLOOM_PRO_ART = "/billing/bloom-signature-pattern.webp";

/** "Como funciona o teste": owner-approved copy, shown verbatim (billingSignature.trialStep1–5). */
const TRIAL_STEPS = ["trialStep1", "trialStep2", "trialStep3", "trialStep4", "trialStep5"] as const;

const formatDate = (iso: string | null, locale: string) =>
  iso ? new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(new Date(iso)) : "";

const STATUS_PILL: Record<SubscriptionViewKind, string> = {
  none: "",
  trial: "bg-[#dfe9df] text-[#2f5a43]",
  active: "bg-[#dfe9df] text-[#2f5a43]",
  pending: "bg-amber-100 text-amber-900",
  expired: "bg-stone-200 text-stone-700",
  cancelled: "bg-stone-200 text-stone-700",
};

const PILL_CTA =
  "flex h-11 w-full items-center justify-center rounded-full bg-[#2f5a43] px-5 text-[0.9375rem] font-semibold text-white transition-colors hover:bg-[#264b37] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2f5a43] disabled:cursor-not-allowed disabled:opacity-70";

/**
 * Bloom Pro subscription page ("Bloom Signature" layout: artwork strip, plan panel, conditions).
 * The server decides availability (environment, testers or public) and creates the hosted
 * checkout; this page only redirects to the AbacatePay URL it returns. New subscriptions are card
 * only: a first subscription starts with the free trial (card saved, nothing charged), later ones
 * are charged right away. It also shows the current subscription in its real state (trial, paid,
 * payment pending, expired, cancelled) and lets the teacher cancel (during the trial: never
 * charged). Nothing here grants access.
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
  const [busyWaiting, setBusyWaiting] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [cancelling, setCancelling] = useState(false);
  // regularization (trial ended unpaid): method choice and the authorization to cancel the old one
  const [choosingMethod, setChoosingMethod] = useState(false);
  const [cancelAsk, setCancelAsk] = useState<BloomProPaymentMethod | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [noticeKey, setNoticeKey] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const overview = useQuery({
    queryKey: ["billing-overview", user?.id],
    enabled: Boolean(user?.id),
    staleTime: 0,
    // a temporary Auth failure (5xx/429) gets a few spaced retries (1 s, 2 s, 4 s, 8 s); other
    // errors keep the app default
    retry: (failures, error) =>
      failures < (error instanceof Error && error.message === "CHECKOUT_AUTH_UNAVAILABLE" ? 4 : 1),
    queryFn: () => getBillingOverview(),
  });
  const availability = overview.data?.checkout;
  const regularization = overview.data?.regularization ?? null;
  const subscription = overview.data?.subscription ?? null;
  const kind = subscriptionViewKind(subscription);
  const accessGate = useAccessGate(user?.id);
  const blocked = accessGate.data?.gate === "subscription_required";
  // Same rule as the _app layout: in the isolated subscription shell (blocked or unreadable gate)
  // its header already shows the Bloom logo, so the card's brand row is left out.
  const isolatedShell =
    appShellMode({
      pending: accessGate.isPending,
      error: accessGate.isError,
      gate: accessGate.data?.gate,
      onSubscriptionRoute: true,
    }) === "isolated";

  // access comes back from the database (reconciliation event): every access cache is re-read
  const refreshAccess = () => {
    void overview.refetch();
    void queryClient.invalidateQueries({ queryKey: PLAN_QUERY_KEY(user?.id) });
    void queryClient.invalidateQueries({ queryKey: ACCESS_GATE_QUERY_KEY(user?.id) });
    void queryClient.invalidateQueries({ queryKey: TRIAL_WELCOME_QUERY_KEY(user?.id) });
  };

  // "Atualizar meu acesso": the server checks AbacatePay now; only a proven paid cycle restores it
  const restore = async () => {
    setRestoring(true);
    setErrorKey(null);
    setNoticeKey(null);
    try {
      const result = await restoreRegularizedAccess();
      if (result.restored) setNoticeKey("billingCheckout.regularize.restored");
      else if (result.state === "payment_confirmed")
        setErrorKey("billingCheckout.regularize.restoreFailed");
      refreshAccess();
    } catch (error) {
      setErrorKey(checkoutErrorKey(error));
    } finally {
      setRestoring(false);
    }
  };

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

  // Synchronous guard: a double click before React re-renders never sends a second request.
  const starting = useRef(false);
  const start = async (
    request: { method: BloomProPaymentMethod; regularize?: boolean; confirmCancel?: boolean } = {
      method: "CARD",
    },
  ) => {
    if (starting.current) return;
    starting.current = true;
    setPending(true);
    setErrorKey(null);
    const clicked = performance.now();
    for (;;) {
      try {
        const { url } = await withCheckoutTimeout(startProCheckout({ data: request }));
        // durations only; same tab (no pop-up), as soon as the URL is known
        console.info("[billing] checkout ready", Math.round(performance.now() - clicked), "ms");
        window.location.assign(url);
        return;
      } catch (error) {
        // a previous attempt still holds the reservation, or Auth is briefly unavailable (5xx/429):
        // wait and try again (same click)
        const waitingKey = autoRetryWaitingKey(error, performance.now() - clicked);
        if (mounted.current && waitingKey) {
          setBusyWaiting(waitingKey);
          await new Promise((resolve) => setTimeout(resolve, CHECKOUT_BUSY_RETRY_MS));
          if (mounted.current) continue;
        }
        console.info(
          "[billing] checkout failed after",
          Math.round(performance.now() - clicked),
          "ms",
        );
        if (!mounted.current) return;
        setBusyWaiting(null);
        setPending(false);
        starting.current = false;
        const code = error instanceof Error ? error.message : "";
        if (request.regularize && code === "CHECKOUT_ACCESS_RESTORED") {
          // the payment was proven at AbacatePay and recorded: nothing to pay
          setChoosingMethod(false);
          setNoticeKey("billingCheckout.regularize.restored");
          refreshAccess();
          return;
        }
        if (request.regularize && code === "CHECKOUT_CANCEL_CONFIRMATION_REQUIRED") {
          // the server found the old subscription still able to charge: ask before cancelling it
          setCancelAsk(request.method);
          return;
        }
        setErrorKey(checkoutErrorKey(error));
        // the state at AbacatePay changed (payment found, processing, cancelled): show the new one
        if (request.regularize) void overview.refetch();
        return;
      }
    }
  };

  const checkout = availability?.available ? availability : null;
  const trialDays = checkout?.trialDays ?? 0;
  const price = formatPriceCents(checkout?.priceCents ?? 0, locale);
  const fill = (text: string) =>
    text.replace("{days}", String(trialDays)).replace("{price}", price);
  const accessDate = (key: string) =>
    t(key).replace("{date}", formatDate(subscription?.accessUntil ?? null, locale));
  const unavailableMessage =
    availability &&
    !availability.available &&
    (!subscription || availability.reason === "legal_required")
      ? t(`billingCheckout.states.${availability.reason}`)
      : null;

  const subscriptionPanel = subscription && (
    <div data-testid="subscription-panel">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[0.8125rem] font-semibold text-[#3f6b52]">
          {t("billingSignature.yourSubscription")}
        </p>
        <span
          data-testid="subscription-status"
          data-kind={kind}
          className={cn(
            "rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold",
            STATUS_PILL[kind],
          )}
        >
          {t(subscriptionStatusKey(subscription))}
        </span>
      </div>
      <p className="mt-3 text-[0.9375rem] leading-snug text-[#233229]">
        {accessDate(subscriptionLineKey(subscription))}
      </p>
      {kind === "pending" && (
        <p className="mt-2 text-[0.8438rem] leading-snug text-[#5b6a60]">
          {t("billingSignature.pendingHint")}
        </p>
      )}
      {subscription.canCancel && !subscription.cancelRequested && (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <button
              type="button"
              disabled={cancelling}
              className="mt-4 inline-flex h-10 items-center justify-center rounded-full border border-[#c9d3cb] bg-white px-5 text-[0.875rem] font-semibold text-[#233229] transition-colors hover:bg-[#f3f6f2] disabled:opacity-70"
            >
              {cancelling ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
                  {t("billingCheckout.subscription.cancelling")}
                </>
              ) : (
                t("billingCheckout.subscription.cancel")
              )}
            </button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("billingCheckout.subscription.confirmTitle")}</AlertDialogTitle>
              <AlertDialogDescription>
                {accessDate(
                  subscription.inTrial
                    ? "billingCheckout.subscription.confirmTrialBody"
                    : "billingCheckout.subscription.confirmBody",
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
    </div>
  );

  const regularizationPanel = regularization && (
    <div data-testid="regularization-panel" data-state={regularization.state}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[0.8125rem] font-semibold text-[#3f6b52]">
          {t("billingCheckout.regularize.title")}
        </p>
        {subscription && (
          <span
            data-testid="regularization-status"
            className={cn(
              "rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold",
              subscription.paymentState === "failed"
                ? "bg-red-100 text-red-900"
                : STATUS_PILL.pending,
            )}
          >
            {t(subscriptionStatusKey(subscription))}
          </span>
        )}
      </div>
      <p className="mt-3 text-[0.9375rem] leading-snug text-[#233229]">
        {t("billingCheckout.regularize.body")}
      </p>
      {regularization.state === "payment_confirmed" && (
        <>
          <p role="status" className="mt-4 text-[0.875rem] leading-snug text-[#5b6a60]">
            {t("billingCheckout.regularize.paymentConfirmed")}
          </p>
          <button
            type="button"
            data-testid="regularize-restore"
            className={cn(PILL_CTA, "mt-4")}
            disabled={restoring}
            onClick={() => void restore()}
          >
            {restoring && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
            {t("billingCheckout.regularize.restore")}
          </button>
        </>
      )}
      {(regularization.state === "processing" ||
        regularization.state === "awaiting_result" ||
        regularization.state === "unavailable") && (
        <>
          <p role="status" className="mt-4 text-[0.875rem] leading-snug text-[#5b6a60]">
            {t(
              regularization.state === "processing"
                ? "billingCheckout.regularize.processing"
                : regularization.state === "awaiting_result"
                  ? "billingCheckout.regularize.awaiting"
                  : "billingCheckout.regularize.unavailable",
            )}
          </p>
          <button
            type="button"
            className="mt-4 inline-flex h-10 items-center justify-center rounded-full border border-[#c9d3cb] bg-white px-5 text-[0.875rem] font-semibold text-[#233229] transition-colors hover:bg-[#f3f6f2] disabled:opacity-70"
            disabled={overview.isFetching}
            onClick={() => void overview.refetch()}
          >
            {t("billingCheckout.regularize.retry")}
          </button>
        </>
      )}
      {(regularization.state === "ready" || regularization.state === "needs_cancel") &&
        (!choosingMethod ? (
          <button
            type="button"
            data-testid="regularize-button"
            className={cn(PILL_CTA, "mt-6")}
            onClick={() => {
              setErrorKey(null);
              setChoosingMethod(true);
            }}
          >
            {t("billingCheckout.regularize.button")}
          </button>
        ) : (
          <div className="mt-5" role="group" aria-label={t("billingCheckout.regularize.choose")}>
            <p className="text-[0.875rem] font-semibold">
              {t("billingCheckout.regularize.choose")}
            </p>
            <div className="mt-3 space-y-2.5">
              {regularization.options.map((option) => (
                <button
                  key={option.method}
                  type="button"
                  data-testid={`regularize-${option.method.toLowerCase()}`}
                  className={cn(
                    PILL_CTA,
                    option.method === "PIX" &&
                      "border border-[#2f5a43] bg-white text-[#2f5a43] hover:bg-[#f3f6f2]",
                  )}
                  disabled={pending}
                  aria-busy={pending}
                  onClick={() =>
                    regularization.state === "needs_cancel"
                      ? setCancelAsk(option.method)
                      : void start({ method: option.method, regularize: true })
                  }
                >
                  {t("billingCheckout.regularize.pay").replace(
                    "{method}",
                    t(option.method === "PIX" ? "billingCheckout.pix" : "billingCheckout.card"),
                  )}
                  <span className="ml-1.5 whitespace-nowrap font-normal tabular-nums opacity-90">
                    · {formatPriceCents(option.priceCents, locale)}
                    {t("billingCheckout.perMonth")}
                  </span>
                </button>
              ))}
            </div>
            {pending && (
              <p role="status" className="mt-3 flex items-center text-[0.8125rem] text-[#5b6a60]">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
                {t("billingCheckout.preparing")}
              </p>
            )}
            <p className="mt-3 text-[0.7812rem] leading-snug text-[#5b6a60]">
              {t("billingCheckout.regularize.noTrial")}
            </p>
            <button
              type="button"
              className="mt-2 text-[0.8125rem] font-semibold text-[#3f6b52] underline-offset-2 hover:underline disabled:opacity-60"
              disabled={pending}
              onClick={() => setChoosingMethod(false)}
            >
              {t("billingCheckout.regularize.back")}
            </button>
          </div>
        ))}
      <p className="mt-4 text-[0.7812rem] leading-snug text-[#5b6a60]">
        {t("billingCheckout.regularize.secure")}
      </p>
      <AlertDialog open={cancelAsk !== null} onOpenChange={(open) => !open && setCancelAsk(null)}>
        <AlertDialogContent data-testid="regularize-cancel-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("billingCheckout.regularize.cancelTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("billingCheckout.regularize.cancelBody")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("billingCheckout.regularize.cancelKeep")}</AlertDialogCancel>
            <AlertDialogAction
              data-testid="regularize-cancel-confirm"
              onClick={() => {
                const method = cancelAsk;
                setCancelAsk(null);
                if (method) void start({ method, regularize: true, confirmCancel: true });
              }}
            >
              {t("billingCheckout.regularize.cancelConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );

  const planPanel = checkout && (
    <div data-testid="plan-panel">
      {trialDays > 0 && (
        <p className="text-[0.8125rem] font-semibold text-[#3f6b52]">
          {fill(t("billingCheckout.trial.badge"))}
        </p>
      )}
      {trialDays > 0 ? (
        // Trial first: today's total is R$ 0,00; the struck price is only what is NOT charged today
        // (no permanent discount) and the monthly price after the trial stays on one line.
        <>
          <p
            className="mt-3 text-[1.125rem] font-medium text-[#8c9890] tabular-nums"
            data-testid="price-not-charged"
          >
            <span className="sr-only">{t("billingSignature.notChargedToday")} </span>
            <del className="decoration-[#8c9890] decoration-[1.5px]">{price}</del>
          </p>
          <dl className="mt-3">
            <dt className="text-[1rem] font-semibold text-[#233229]">
              {t("billingSignature.dueToday")}
            </dt>
            <dd
              className="mt-1 font-display text-[2.5rem] font-bold leading-none tracking-tight tabular-nums text-[#163020]"
              data-testid="price-due-today"
            >
              {formatPriceCents(0, locale)}
            </dd>
            <dt className="mt-4 text-[0.8125rem] text-[#5b6a60]">
              {t("billingSignature.afterTrial")}
            </dt>
            <dd
              className="whitespace-nowrap text-[0.875rem] font-medium tabular-nums text-[#233229]"
              data-testid="price-after-trial"
            >
              {price}
              {t("billingCheckout.perMonth")}
            </dd>
          </dl>
        </>
      ) : (
        <>
          <p className="flex items-baseline gap-1.5">
            <span className="font-display text-[2.125rem] font-bold leading-none tracking-tight tabular-nums">
              {price}
            </span>
            <span className="text-[0.875rem] text-[#5b6a60]">
              {t("billingSignature.perMonthLong")}
            </span>
          </p>
          <p className="mt-4 text-[0.875rem] leading-snug text-[#5b6a60]">
            {t("billingCheckout.cardHint")}
          </p>
        </>
      )}
      <button
        type="button"
        className={cn(PILL_CTA, "mt-6")}
        disabled={pending}
        aria-busy={pending}
        onClick={() => void start()}
      >
        {pending ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
            {t("billingCheckout.preparing")}
          </>
        ) : trialDays > 0 ? (
          fill(t("billingCheckout.trial.start"))
        ) : (
          t("billingCheckout.subscribe").replace("{method}", t("billingCheckout.card"))
        )}
      </button>
      <p className="mt-3 text-center text-[0.7812rem] leading-snug text-[#5b6a60]">
        {t(trialDays > 0 ? "billingCheckout.trial.secure" : "billingCheckout.secure")}
      </p>
    </div>
  );

  // Left: the decision (plan + CTA when the checkout is open, else the subscription).
  // Right: how the trial works, or the subscription details beside the plan.
  const left =
    regularizationPanel ||
    planPanel ||
    subscriptionPanel ||
    (unavailableMessage && (
      <p className="text-[0.9375rem] leading-snug text-[#233229]">{unavailableMessage}</p>
    ));
  const right = checkout ? (
    trialDays > 0 ? (
      <TrialConditions
        title={t("billingSignature.trialHow")}
        lines={TRIAL_STEPS.map((k) => t(`billingSignature.${k}`))}
      />
    ) : (
      subscriptionPanel || null
    )
  ) : subscription ? (
    <div>
      <p className="text-[0.875rem] font-semibold">{t("billingSignature.details")}</p>
      <dl className="mt-4 space-y-3 text-[0.9375rem] text-[#3b4a40]">
        <div className="flex justify-between gap-4 border-b border-[#e3e8e2] pb-3">
          <dt className="text-[#5b6a60]">{t("billingSignature.method")}</dt>
          <dd>
            {t(subscription.method === "PIX" ? "billingCheckout.pix" : "billingCheckout.card")}
          </dd>
        </div>
        <div className="flex justify-between gap-4 border-b border-[#e3e8e2] pb-3">
          <dt className="text-[#5b6a60]">{t("billingSignature.status")}</dt>
          <dd>{t(subscriptionStatusKey(subscription))}</dd>
        </div>
      </dl>
      {(kind === "expired" || (kind === "cancelled" && !subscription.hasAccess)) && (
        <p className="mt-4 text-[0.875rem] leading-snug text-[#5b6a60]">
          {t("billingSignature.renew")}
        </p>
      )}
    </div>
  ) : null;

  return (
    <div className="mx-auto w-full max-w-[73.75rem] font-sans text-[#233229]">
      <div className="grid overflow-hidden rounded-3xl bg-[#fafbf8] ring-1 ring-[#e3e8e2] lg:min-h-[calc(100dvh-11rem)] lg:grid-cols-[8.75rem_1fr]">
        <div className="h-16 overflow-hidden sm:h-20 lg:h-auto">
          <img
            src={BLOOM_PRO_ART}
            alt=""
            draggable={false}
            data-bloom-pro-art
            className="block h-full w-full object-cover"
            style={{ objectPosition: "30% 50%" }}
          />
        </div>

        <section className="w-full max-w-[65rem] px-5 py-8 sm:px-10 lg:flex lg:flex-col lg:justify-center lg:px-16 lg:py-12">
          {!isolatedShell && (
            <div
              data-testid="signature-brand"
              className="mb-7 flex items-center gap-2 font-display text-[0.9375rem] font-bold"
            >
              <BloomMark className="h-6 w-6 text-[#3f6b52]" />
              Bloom
            </div>
          )}
          <h1 className="font-display text-[2.25rem] font-bold leading-[1.05] tracking-[-0.025em] sm:text-[2.75rem]">
            {t("billingCheckout.title")}
          </h1>
          <p className="mt-2 text-[1rem] text-[#5b6a60]">{t("billingCheckout.subtitle")}</p>

          {/* only after a trial/subscription ended; new accounts get no notice above the plan */}
          {blocked && subscription && (
            <p
              role="status"
              className="mt-5 max-w-[40rem] rounded-xl bg-[#eef2ec] px-4 py-3 text-[0.9062rem] leading-snug"
            >
              {t("billingCheckout.required")}
            </p>
          )}
          {overview.data?.mode === "sandbox" && (
            <p className="mt-3 w-fit rounded-md bg-amber-100 px-3 py-1 text-sm text-amber-900">
              {t("billingCheckout.sandbox")}
            </p>
          )}

          {overview.isLoading && (
            <p className="mt-8 text-[#5b6a60]">{t("billingCheckout.loading")}</p>
          )}
          {overview.isError && (
            <p className="mt-8 text-destructive">{t(checkoutErrorKey(overview.error))}</p>
          )}

          {left && (
            <div className="mt-7 grid gap-8 lg:grid-cols-[minmax(0,25rem)_1fr] lg:gap-14">
              <div className="rounded-2xl bg-[#eef2ec] p-6 sm:p-7">{left}</div>
              <div>
                {right}
                <p className={cn("text-[0.75rem] text-[#8c9890]", right ? "mt-8" : "lg:mt-2")}>
                  {t("billingSignature.poweredBy")}
                  <span aria-hidden> · </span>
                  <a
                    href="/termos"
                    target="_blank"
                    rel="noreferrer"
                    className="underline-offset-2 hover:underline"
                  >
                    {t("billingSignature.terms")}
                  </a>
                  <span aria-hidden> · </span>
                  <a
                    href="/privacidade"
                    target="_blank"
                    rel="noreferrer"
                    className="underline-offset-2 hover:underline"
                  >
                    {t("billingSignature.privacy")}
                  </a>
                </p>
              </div>
            </div>
          )}

          {busyWaiting && pending && (
            <p role="status" className="mt-4 text-muted-foreground" data-testid="checkout-busy">
              {t(busyWaiting)}
            </p>
          )}
          {noticeKey && (
            <p role="status" className="mt-4 text-[#2f5a43]" data-testid="checkout-notice">
              {t(noticeKey)}
            </p>
          )}
          {errorKey && (
            <p role="alert" className="mt-4 text-destructive">
              {t(errorKey)}
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

function TrialConditions({ title, lines }: { title: string; lines: string[] }) {
  return (
    <div>
      <p className="text-[0.875rem] font-semibold">{title}</p>
      <ul className="mt-5 space-y-4 text-[0.9375rem] leading-relaxed text-[#3b4a40]">
        {lines.map((line) => (
          <li key={line} className="flex gap-3">
            <Check className="mt-1 h-4 w-4 shrink-0 text-[#c4683f]" strokeWidth={2.5} aria-hidden />
            {line}
          </li>
        ))}
      </ul>
    </div>
  );
}
