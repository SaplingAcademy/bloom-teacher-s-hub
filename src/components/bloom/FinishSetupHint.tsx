import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ArrowRight, Settings, X } from "lucide-react";
import { useLanguage } from "@/hooks/use-language";
import { cn } from "@/lib/utils";
import { getUserItem, setUserItem } from "@/lib/user-storage";
import {
  SETUP_HINT_QUERY_KEY,
  SETUP_HINT_STORAGE_BASE,
  dismissSetupHint,
  fetchSetupHintDismissed,
  shouldShowSetupHint,
} from "@/lib/setup-hint";

/**
 * Compact "Termine de personalizar sua Bloom" reminder next to the values (eye) toggle on Today.
 * The CTA opens the existing onboarding; the X only hides this reminder (see setup-hint.ts).
 */
export function FinishSetupHint({
  teacherId,
  onboardingCompleted,
  onboardingStatus,
  className,
}: {
  teacherId: string;
  onboardingCompleted: boolean | null | undefined;
  onboardingStatus: string | null | undefined;
  className?: string;
}) {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [dismissedOnDevice, setDismissedOnDevice] = useState(
    () => getUserItem(SETUP_HINT_STORAGE_BASE, teacherId) === "1",
  );
  const pending = !onboardingCompleted || onboardingStatus === "skipped";
  const { data: dismissedInAccount } = useQuery({
    queryKey: SETUP_HINT_QUERY_KEY(teacherId),
    queryFn: () => fetchSetupHintDismissed(teacherId),
    enabled: pending && !dismissedOnDevice,
    staleTime: 5 * 60_000,
    retry: false,
  });

  if (!shouldShowSetupHint({ onboardingCompleted, onboardingStatus, dismissedInAccount, dismissedOnDevice })) {
    return null;
  }

  const dismiss = () => {
    setUserItem(SETUP_HINT_STORAGE_BASE, "1", teacherId);
    setDismissedOnDevice(true);
    queryClient.setQueryData(SETUP_HINT_QUERY_KEY(teacherId), true);
    // best effort: the device marker already hides it; a later failure just leaves it local
    void dismissSetupHint(teacherId).catch(() => undefined);
  };

  return (
    <div
      data-testid="finish-setup-hint"
      role="note"
      className={cn(
        "flex h-9 min-w-0 items-center gap-1 rounded-lg border border-amber-200/80 bg-amber-50/80 pl-2.5 pr-1 text-xs shadow-[var(--shadow-sm)]",
        className,
      )}
    >
      <Settings className="h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
      <button
        type="button"
        onClick={() => navigate({ to: "/onboarding" })}
        className="group flex min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-1 py-1 text-left font-semibold text-stone-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="min-w-0 truncate">{t("today.setupHintTitle")}</span>
        <span className="inline-flex shrink-0 items-center gap-0.5 font-bold text-[#163020] group-hover:underline">
          {t("today.setupHintCta")}
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
      </button>
      <button
        type="button"
        onClick={dismiss}
        aria-label={t("today.setupHintDismiss")}
        title={t("today.setupHintDismiss")}
        className="grid h-7 w-7 shrink-0 cursor-pointer place-items-center rounded-md text-stone-500 transition-colors hover:bg-amber-100 hover:text-stone-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
