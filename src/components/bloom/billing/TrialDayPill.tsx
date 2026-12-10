import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { cn } from "@/lib/utils";
import {
  fetchTrialIndicatorSource,
  TRIAL_INDICATOR_QUERY_KEY,
  trialDayIndicator,
} from "@/lib/billing/trial-indicator";

/**
 * Discreet "Teste grátis · N/4" pill in the app header (presentation only: no billing or
 * permission writes). Visible only while a webhook-confirmed production trial is running; it
 * refreshes on focus, every few minutes, on billing invalidations and exactly at each 24-hour
 * boundary, and disappears when the trial ends. Clicking opens the subscription page.
 */
export function TrialDayPill({ className }: { className?: string }) {
  const { user } = useAuth();
  const teacherId = user?.id;
  const { t } = useLanguage();
  const [now, setNow] = useState(() => new Date());

  const { data: source } = useQuery({
    queryKey: TRIAL_INDICATOR_QUERY_KEY(teacherId),
    queryFn: () => fetchTrialIndicatorSource(teacherId!),
    enabled: Boolean(teacherId),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    refetchInterval: 5 * 60_000,
    retry: false,
  });

  const trial = trialDayIndicator(source ?? null, now);

  // re-render exactly when the day changes (or the trial ends), without polling every second
  const nextChangeAt = trial?.nextChangeAt;
  useEffect(() => {
    if (!nextChangeAt) return;
    const delay = Math.max(0, Math.min(nextChangeAt - Date.now(), 2 ** 31 - 1)) + 500;
    const timer = setTimeout(() => setNow(new Date()), delay);
    return () => clearTimeout(timer);
  }, [nextChangeAt]);
  // keep "now" fresh when the data refreshes (focus, interval)
  useEffect(() => setNow(new Date()), [source]);

  if (!trial) return null;
  const count = `${trial.day}/${trial.total}`;
  const label = t("billingCheckout.trialPill.label")
    .replace("{day}", String(trial.day))
    .replace("{total}", String(trial.total));

  return (
    <Link
      to="/assinatura"
      aria-label={label}
      title={label}
      data-testid="trial-day-pill"
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-sidebar-border bg-sidebar-accent/40 px-2.5 text-xs font-semibold text-sidebar-foreground/90 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring sm:px-3",
        className,
      )}
    >
      <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-sidebar-primary" />
      <span aria-hidden="true" className="hidden sm:inline">
        {t("billingCheckout.trialPill.short")}
      </span>
      <span aria-hidden="true" className="hidden text-sidebar-foreground/45 sm:inline">
        ·
      </span>
      <span aria-hidden="true" className="sm:hidden">
        {t("billingCheckout.trialPill.mobile")}
      </span>
      <span aria-hidden="true" className="tabular-nums">
        {count}
      </span>
    </Link>
  );
}
