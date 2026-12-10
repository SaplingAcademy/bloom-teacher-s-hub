import { ArrowRight } from "lucide-react";
import { useLanguage } from "@/hooks/use-language";

/**
 * Onboarding welcome screen — "Jardim imersivo": the botanical pattern fills the screen under a
 * dark-green veil, with a frosted cream card in the centre. Presentation only: same texts (title,
 * one subtitle, one button) and the route's `onStart`; questionnaire order, saving and navigation
 * stay in `routes/onboarding.tsx`.
 */
export const ONBOARDING_WELCOME_ART = "/billing/bloom-signature-pattern.webp";

export function OnboardingWelcome({ onStart }: { onStart: () => void }) {
  const { t } = useLanguage();
  return (
    <main
      data-testid="onboarding-welcome"
      className="relative min-h-[100dvh] w-full overflow-hidden bg-[#163020] font-figtree select-none animate-in fade-in duration-500"
    >
      <div
        aria-hidden="true"
        className="absolute inset-0 scale-105 bg-cover bg-center bg-no-repeat"
        style={{ backgroundImage: `url(${ONBOARDING_WELCOME_ART})` }}
      />
      <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-b from-[#163020]/70 via-[#163020]/50 to-[#163020]/85" />
      <div className="relative z-10 flex min-h-[100dvh] flex-col px-4 py-4 sm:px-8 sm:py-6">
        <header className="mx-auto flex w-full max-w-5xl items-center">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F4EBE1] font-outfit text-lg font-black text-[#163020] shadow-sm">
              B
            </div>
            <span className="rounded-full bg-white/15 px-2.5 py-0.5 font-outfit text-xs font-semibold text-[#F4EBE1] ring-1 ring-white/20 sm:text-sm">
              {t("onboardingUi.welcome")}
            </span>
          </div>
        </header>
        <div className="flex flex-1 items-center justify-center py-8">
          <div className="w-full max-w-md rounded-[28px] border border-white/40 bg-[#FAF7F2]/90 p-7 text-center shadow-[0_30px_80px_-20px_rgba(10,25,15,0.55)] backdrop-blur-xl sm:p-10">
            <h1 className="font-outfit text-3xl font-extrabold tracking-tight text-balance text-[#163020] sm:text-[2.1rem] sm:leading-tight">
              {t("onboardingUi.welcomeTitle")}
            </h1>
            <p className="mt-3 text-base font-medium leading-relaxed text-pretty text-stone-600">{t("onboardingUi.welcomeSubtitle")}</p>
            <button
              type="button"
              onClick={onStart}
              className="group mt-8 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#163020] text-base font-bold text-[#F4EBE1] shadow-md transition-all cursor-pointer hover:bg-[#1f4430] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#163020] focus-visible:ring-offset-2"
            >
              <span>{t("onboardingUi.customizeMyBloom")}</span>
              <ArrowRight className="h-5 w-5 transition-transform group-hover:translate-x-0.5" />
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
