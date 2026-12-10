import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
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
  startProCheckout,
} from "@/lib/billing/checkout.functions";
import {
  CHECKOUT_BUSY_RETRY_MS,
  checkoutErrorKey,
  formatPriceCents,
  shouldRetryBusyCheckout,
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
import { ArchMark, SIGNATURE_PALETTE, SIGNATURE_PATTERN } from "./SignatureAccents";

/** The owner's botanical artwork, used as delivered (only cropped by object-fit). */
export const BLOOM_PRO_ART = "/billing/bloom-pro-art.webp";

const TRIAL_CONDITIONS = ["cardRequired", "noCharge", "thenPrice", "fullPro", "cancel"] as const;

const formatDate = (iso: string | null, locale: string) =>
  iso ? new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(new Date(iso)) : "";

const STATUS_PILL: Record<SubscriptionViewKind, string> = {
  none: "",
  trial: "bg-[#e9f0d2] text-[#3d4f12]",
  active: "bg-[#e9f0d2] text-[#3d4f12]",
  pending: "bg-[#fde6d8] text-[#9a4115]",
  expired: "bg-[#eee6f3] text-[#4b2e66]",
  cancelled: "bg-[#eee6f3] text-[#4b2e66]",
};

const PILL_CTA =
  "flex h-12 w-full items-center justify-center rounded-full bg-[#33421c] px-6 text-[15px] font-semibold text-[#fbf9f4] shadow-[0_10px_24px_-14px_rgb(51_66_28/0.9)] transition-[background-color,transform] duration-200 hover:-translate-y-px hover:bg-[#26331a] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ec7134] disabled:translate-y-0 disabled:cursor-not-allowed disabled:opacity-70";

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
  const [busyWaiting, setBusyWaiting] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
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
  const start = async () => {
    if (starting.current) return;
    starting.current = true;
    setPending(true);
    setErrorKey(null);
    const clicked = performance.now();
    for (;;) {
      try {
        const { url } = await withCheckoutTimeout(startProCheckout({ data: { method: "CARD" } }));
        // durations only; same tab (no pop-up), as soon as the URL is known
        console.info("[billing] checkout ready", Math.round(performance.now() - clicked), "ms");
        window.location.assign(url);
        return;
      } catch (error) {
        // a previous attempt still holds the reservation: wait and try again (same click)
        if (mounted.current && shouldRetryBusyCheckout(error, performance.now() - clicked)) {
          setBusyWaiting(true);
          await new Promise((resolve) => setTimeout(resolve, CHECKOUT_BUSY_RETRY_MS));
          if (mounted.current) continue;
        }
        console.info(
          "[billing] checkout failed after",
          Math.round(performance.now() - clicked),
          "ms",
        );
        if (!mounted.current) return;
        setBusyWaiting(false);
        setErrorKey(checkoutErrorKey(error));
        setPending(false);
        starting.current = false;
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
        <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-[#603b81]">
          {t("billingSignature.yourSubscription")}
        </p>
        <span
          data-testid="subscription-status"
          data-kind={kind}
          className={cn("rounded-full px-2.5 py-0.5 text-[12px] font-semibold", STATUS_PILL[kind])}
        >
          {t(subscriptionStatusKey(subscription))}
        </span>
      </div>
      <p className="mt-3 text-[15px] leading-snug text-[#26331a]">
        {accessDate(subscriptionLineKey(subscription))}
      </p>
      {kind === "pending" && (
        <p className="mt-2 text-[13.5px] leading-snug text-[#6b6a5c]">
          {t("billingSignature.pendingHint")}
        </p>
      )}
      {subscription.canCancel && !subscription.cancelRequested && (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <button
              type="button"
              disabled={cancelling}
              className="mt-5 inline-flex h-10 items-center justify-center rounded-full border border-[#d9d2c4] bg-[#fbf9f4] px-5 text-[14px] font-semibold text-[#26331a] transition-colors hover:bg-[#f2eee4] disabled:opacity-70"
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

  const planPanel = checkout && (
    <div data-testid="plan-panel">
      {trialDays > 0 && (
        <p className="inline-flex items-center gap-2 rounded-full bg-[#fde6d8] py-1 pl-2 pr-3 text-[13px] font-semibold text-[#9a4115]">
          <ArchMark color={SIGNATURE_PALETTE.orange} className="h-3.5 w-3.5" />
          {fill(t("billingCheckout.trial.badge"))}
        </p>
      )}
      <p className={cn("flex items-baseline gap-2", trialDays > 0 && "mt-5")}>
        <span className="font-display text-[44px] font-bold leading-none tracking-[-0.03em] text-[#26331a] tabular-nums">
          {price}
        </span>
        <span className="text-[14px] text-[#6b6a5c]">{t("billingSignature.perMonthLong")}</span>
      </p>
      {trialDays > 0 ? (
        <dl className="mt-6 divide-y divide-dashed divide-[#e2dccd] border-y border-dashed border-[#e2dccd] text-[14px]">
          <div className="flex justify-between gap-4 py-2.5">
            <dt className="text-[#6b6a5c]">{t("billingSignature.dueToday")}</dt>
            <dd className="font-semibold text-[#26331a] tabular-nums">{formatPriceCents(0, locale)}</dd>
          </div>
          <div className="flex justify-between gap-4 py-2.5">
            <dt className="text-[#6b6a5c]">{t("billingSignature.afterTrial")}</dt>
            <dd className="tabular-nums">
              {price}
              {t("billingCheckout.perMonth")}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="mt-4 text-[14px] leading-snug text-[#6b6a5c]">
          {t("billingCheckout.cardHint")}
        </p>
      )}
      <button
        type="button"
        className={cn(PILL_CTA, "mt-7")}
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
      <p className="mt-3 text-center text-[12.5px] leading-snug text-[#6b6a5c]">
        {t(trialDays > 0 ? "billingCheckout.trial.secure" : "billingCheckout.secure")}
      </p>
    </div>
  );

  // Left: the decision (plan + CTA when the checkout is open, else the subscription).
  // Right: how the trial works, or the subscription details beside the plan.
  const left =
    planPanel ||
    subscriptionPanel ||
    (unavailableMessage && (
      <p className="text-[15px] leading-snug text-[#26331a]">{unavailableMessage}</p>
    ));
  const right = checkout ? (
    trialDays > 0 ? (
      <TrialConditions
        title={t("billingSignature.trialHow")}
        lines={TRIAL_CONDITIONS.map((k) => fill(t(`billingCheckout.trial.${k}`)))}
      />
    ) : (
      subscriptionPanel || null
    )
  ) : subscription ? (
    <div>
      <SectionTitle>{t("billingSignature.details")}</SectionTitle>
      <dl className="mt-4 space-y-3 text-[15px] text-[#3a4430]">
        <div className="flex justify-between gap-4 border-b border-dashed border-[#e2dccd] pb-3">
          <dt className="text-[#6b6a5c]">{t("billingSignature.method")}</dt>
          <dd className="text-right">
            {t(subscription.method === "PIX" ? "billingCheckout.pix" : "billingCheckout.card")}
          </dd>
        </div>
        <div className="flex justify-between gap-4 border-b border-dashed border-[#e2dccd] pb-3">
          <dt className="text-[#6b6a5c]">{t("billingSignature.status")}</dt>
          <dd className="text-right">{t(subscriptionStatusKey(subscription))}</dd>
        </div>
      </dl>
      {(kind === "expired" || (kind === "cancelled" && !subscription.hasAccess)) && (
        <p className="mt-4 text-[14px] leading-snug text-[#6b6a5c]">
          {t("billingSignature.renew")}
        </p>
      )}
    </div>
  ) : null;

  return (
    <div className="mx-auto w-full max-w-[1180px] font-sans text-[#26331a]">
      <div className="grid overflow-hidden rounded-[32px] bg-[#fbf9f4] ring-1 ring-[#e6e0d2] lg:min-h-[calc(100dvh-11rem)] lg:grid-cols-[minmax(0,400px)_1fr]">
        {/* Art column: the owner's scalloped-arch pattern behind the owner's original botanical
            artwork in an arch frame; both only cropped by CSS (never filtered or recoloured). */}
        <aside className="relative isolate flex h-44 items-end justify-center overflow-hidden sm:h-56 lg:h-auto lg:items-center">
          <img
            src={SIGNATURE_PATTERN}
            alt=""
            draggable={false}
            data-signature-pattern
            className="absolute inset-0 -z-10 block h-full w-full object-cover"
          />
          <div className="relative mb-[-1px] h-[136px] w-[104px] overflow-hidden rounded-t-full ring-[5px] ring-[#fbf9f4] sm:h-[176px] sm:w-[136px] lg:mb-0 lg:h-[400px] lg:w-[260px] lg:rounded-b-[28px] lg:shadow-[0_30px_60px_-30px_rgb(20_26_10/0.8)]">
            <img
              src={BLOOM_PRO_ART}
              alt=""
              draggable={false}
              data-bloom-pro-art
              className="block h-full w-full object-cover"
              style={{ objectPosition: "30% 50%" }}
            />
          </div>
        </aside>

        <section className="w-full px-5 py-8 sm:px-10 lg:flex lg:flex-col lg:justify-center lg:px-14 lg:py-14">
          {!isolatedShell && (
            <div
              data-testid="signature-brand"
              className="mb-8 flex items-center gap-2 font-display text-[15px] font-bold text-[#26331a]"
            >
              <BloomMark className="h-6 w-6 text-[#33421c]" />
              Bloom
            </div>
          )}
          <div className="flex items-end gap-1.5" aria-hidden="true">
            <ArchMark color={SIGNATURE_PALETTE.lime} className="h-4 w-4" />
            <ArchMark color={SIGNATURE_PALETTE.orange} className="h-4 w-4" />
            <ArchMark color={SIGNATURE_PALETTE.plum} className="h-4 w-4" />
            <ArchMark color={SIGNATURE_PALETTE.lilac} className="h-4 w-4" />
          </div>
          <h1 className="font-display text-[40px] font-bold leading-[1.02] tracking-[-0.03em] text-[#26331a] sm:text-[52px]">
            {t("billingCheckout.title")}
          </h1>
          <p className="mt-3 max-w-[520px] text-[16px] leading-snug text-[#6b6a5c]">
            {t("billingCheckout.subtitle")}
          </p>

          {blocked && (
            <p
              role="status"
              className="mt-6 max-w-[640px] rounded-2xl border-l-4 border-[#8466a8] bg-[#f1ebf5] px-4 py-3 text-[14.5px] leading-snug text-[#3b2752]"
            >
              {/* never had a subscription (new account) vs. trial ended / subscription inactive */}
              {t(subscription ? "billingCheckout.required" : "billingCheckout.requiredNew")}
            </p>
          )}
          {overview.data?.mode === "sandbox" && (
            <p className="mt-3 w-fit rounded-full bg-[#fde6d8] px-3 py-1 text-sm text-[#9a4115]">
              {t("billingCheckout.sandbox")}
            </p>
          )}

          {overview.isLoading && (
            <p className="mt-8 text-[#6b6a5c]">{t("billingCheckout.loading")}</p>
          )}
          {overview.isError && (
            <p className="mt-8 text-destructive">{t(checkoutErrorKey(overview.error))}</p>
          )}

          {left && (
            <div className="mt-8 grid gap-8 xl:grid-cols-[minmax(0,380px)_1fr] xl:gap-12">
              <div className="relative overflow-hidden rounded-[28px] bg-white p-6 shadow-[0_24px_50px_-34px_rgb(38_51_26/0.55)] ring-1 ring-[#e6e0d2] sm:p-8">
                <div
                  aria-hidden="true"
                  className="absolute inset-x-0 top-0 h-1.5 bg-[linear-gradient(90deg,#8eaa28_0_25%,#ec7134_25%_50%,#603b81_50%_75%,#c4abd3_75%)]"
                />
                {left}
              </div>
              <div>
                {right}
                <p className={cn("text-[12px] text-[#8f8b7b]", right ? "mt-8" : "xl:mt-2")}>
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
              {t("billingCheckout.errors.inProgressWaiting")}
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

const BULLETS = [
  SIGNATURE_PALETTE.lime,
  SIGNATURE_PALETTE.orange,
  SIGNATURE_PALETTE.plum,
  SIGNATURE_PALETTE.violet,
  SIGNATURE_PALETTE.moss,
];

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-[#603b81]">
      {children}
    </p>
  );
}

function TrialConditions({ title, lines }: { title: string; lines: string[] }) {
  return (
    <div>
      <SectionTitle>{title}</SectionTitle>
      <ul className="mt-5 space-y-4 text-[15px] leading-snug text-[#3a4430]">
        {lines.map((line, i) => (
          <li key={line} className="flex gap-3">
            <ArchMark color={BULLETS[i % BULLETS.length]} className="mt-0.5 h-4 w-4 shrink-0" />
            {line}
          </li>
        ))}
      </ul>
    </div>
  );
}
