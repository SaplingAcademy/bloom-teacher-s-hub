import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import { Sprout } from "lucide-react";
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
  claimTrialWelcome,
  fetchConfirmedTrial,
  shouldShowTrialWelcome,
} from "@/lib/billing/trial-welcome";

/**
 * Welcome pop-up for a free trial confirmed by the AbacatePay webhook (status 'trialing'), only in
 * the first 24 hours of the trial and at most once per account: it opens only after
 * `claimTrialWelcome` marks settings.trial_welcome_seen_at (device storage is just a shortcut and
 * the fallback while that column is not installed). No billing or permission changes.
 */
export function TrialWelcomeModal({ teacherId }: { teacherId: string }) {
  const { t, lang } = useLanguage();
  const { plan, isSuperAdmin, isLoading: planLoading } = usePlan();
  const { pathname } = useLocation();
  const [openTrialId, setOpenTrialId] = useState<string | null>(null);
  const claiming = useRef<string | null>(null);
  // Unmount only (not every effect re-run): a claimed welcome must still open after a route change.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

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
    if (!show || claiming.current === trial.id) return;
    claiming.current = trial.id;
    void claimTrialWelcome(teacherId)
      .catch(() => "error" as const)
      .then((claim) => {
        if (claim !== "error") setUserItem(TRIAL_WELCOME_STORAGE_BASE, trial.id, teacherId);
        if (mounted.current && (claim === "claimed" || claim === "unavailable")) setOpenTrialId(trial.id);
      });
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
        className="w-[calc(100%-2rem)] max-w-md gap-0 overflow-hidden rounded-3xl border-[#163020]/10 bg-[#FBF7F2] p-0 text-[#163020] shadow-2xl"
      >
        <div className="flex max-h-[85dvh] flex-col items-center overflow-y-auto px-6 pb-6 pt-9 text-center sm:px-9">
          <div className="mb-5 grid h-14 w-14 place-items-center rounded-full bg-[#163020]/[0.06] ring-1 ring-[#163020]/10">
            <Sprout className="h-7 w-7 text-[#2F6B3F]" aria-hidden="true" />
          </div>
          <DialogTitle className="font-outfit text-2xl font-extrabold leading-tight tracking-tight text-[#163020] sm:text-[1.65rem]">
            {fill("title")}
          </DialogTitle>
          <DialogDescription asChild>
            <div className="mt-4 space-y-3 text-sm leading-relaxed text-[#163020]/75">
              <p>{fill("intro")}</p>
              <p>{fill("limits")}</p>
              <p className="rounded-2xl bg-[#F4EBE1] px-4 py-3 text-[#163020]/85">
                {fill("billing")}
              </p>
            </div>
          </DialogDescription>
          <button
            type="button"
            onClick={() => setOpenTrialId(null)}
            className="mt-7 inline-flex h-11 w-full cursor-pointer items-center justify-center rounded-full bg-[#163020] px-6 text-sm font-bold text-[#F4EBE1] transition-colors hover:bg-[#163020]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2F6B3F] focus-visible:ring-offset-2 focus-visible:ring-offset-[#FBF7F2] sm:w-auto"
          >
            {fill("cta")}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
