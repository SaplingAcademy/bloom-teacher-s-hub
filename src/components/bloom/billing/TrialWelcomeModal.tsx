import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useLanguage } from "@/hooks/use-language";
import { usePlan } from "@/hooks/use-plan";
import { languageToLocale } from "@/lib/i18n";
import { getUserItem, setUserItem } from "@/lib/user-storage";
import { isSubscriptionRoute } from "@/lib/billing/access-gate";
import { formatPriceCents } from "@/lib/billing/checkout-return";
import {
  BLOOM_PRO_MONTHLY_PRICE_CENTS,
  BLOOM_PRO_TRIAL_DAYS,
  NEW_SUBSCRIPTION_METHOD,
} from "@/lib/billing/pro-plan";
import {
  TRIAL_WELCOME_QUERY_KEY,
  TRIAL_WELCOME_STORAGE_BASE,
  fetchConfirmedTrial,
  shouldShowTrialWelcome,
} from "@/lib/billing/trial-welcome";

/**
 * Welcome pop-up for a free trial confirmed by the AbacatePay webhook (status 'trialing').
 * Shown once per trial (marked per account in browser storage when it opens, so a refresh does
 * not repeat it). Presentation only: no billing, permission or database writes.
 */
export function TrialWelcomeModal({ teacherId }: { teacherId: string }) {
  const { t, lang } = useLanguage();
  const { plan, isSuperAdmin, isLoading: planLoading } = usePlan();
  const { pathname } = useLocation();
  const [openTrialId, setOpenTrialId] = useState<string | null>(null);

  const { data: trial } = useQuery({
    queryKey: TRIAL_WELCOME_QUERY_KEY(teacherId),
    queryFn: () => fetchConfirmedTrial(teacherId),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    refetchInterval: 5 * 60_000,
    retry: false,
  });

  useEffect(() => {
    // the checkout return page has its own confirmation; welcome once back in the app
    if (openTrialId || planLoading || !trial || isSubscriptionRoute(pathname)) return;
    const show = shouldShowTrialWelcome({
      trial,
      plan,
      isSuperAdmin,
      seenTrialId: getUserItem(TRIAL_WELCOME_STORAGE_BASE, teacherId),
      now: new Date(),
    });
    if (!show) return;
    setUserItem(TRIAL_WELCOME_STORAGE_BASE, trial.id, teacherId);
    setOpenTrialId(trial.id);
  }, [trial, plan, isSuperAdmin, planLoading, pathname, teacherId, openTrialId]);

  const days = String(BLOOM_PRO_TRIAL_DAYS);
  const price = formatPriceCents(
    BLOOM_PRO_MONTHLY_PRICE_CENTS[NEW_SUBSCRIPTION_METHOD],
    languageToLocale(lang),
  );
  const fill = (key: string) =>
    t(`trialWelcome.${key}`).replace("{days}", days).replace("{price}", price);

  return (
    <Dialog open={openTrialId !== null} onOpenChange={(open) => !open && setOpenTrialId(null)}>
      <DialogContent
        data-testid="trial-welcome"
        className="w-[calc(100%-2rem)] max-w-md gap-0 overflow-hidden rounded-[2rem] border-[#163020]/10 bg-[#FBF7F2] p-0 text-[#163020] shadow-2xl"
      >
        {/* Soft warm glow behind the lily, presentation only. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-48 bg-[radial-gradient(60%_100%_at_50%_0%,#FDE7CF_0%,rgba(251,247,242,0)_100%)]"
        />
        <div className="relative flex max-h-[85dvh] flex-col items-center overflow-y-auto px-6 pb-7 pt-10 text-center sm:px-10">
          <div className="mb-6 grid h-28 w-28 place-items-center rounded-full bg-white/80 shadow-[0_12px_32px_-14px_rgba(255,147,30,0.55)] ring-1 ring-[#FF931E]/15">
            <img
              src="/billing/trial-welcome-lily.webp"
              alt={t("trialWelcome.imageAlt")}
              width={80}
              height={80}
              className="h-20 w-20 select-none object-contain"
              draggable={false}
              data-testid="trial-welcome-image"
            />
          </div>
          <DialogTitle className="font-outfit text-[1.85rem] font-extrabold leading-[1.1] tracking-tight text-[#163020] sm:text-[2.15rem]">
            {fill("title")}
          </DialogTitle>
          <DialogDescription className="mt-4 max-w-[22rem] text-[0.95rem] leading-relaxed text-[#163020]/75">
            {fill("intro")}
          </DialogDescription>
          <button
            type="button"
            onClick={() => setOpenTrialId(null)}
            className="mt-8 inline-flex h-12 w-full cursor-pointer items-center justify-center rounded-full bg-[#163020] px-9 text-base font-bold text-[#FBF7F2] shadow-[0_14px_28px_-14px_rgba(22,48,32,0.75)] transition-[transform,background-color] hover:-translate-y-0.5 hover:bg-[#1E3F2A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2F6B3F] focus-visible:ring-offset-2 focus-visible:ring-offset-[#FBF7F2] motion-reduce:hover:translate-y-0 sm:w-auto sm:min-w-[15rem]"
          >
            {fill("cta")}
          </button>
          <p data-testid="trial-welcome-billing" className="mt-4 max-w-[20rem] text-xs leading-relaxed text-[#163020]/50">
            {fill("billing")}
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
