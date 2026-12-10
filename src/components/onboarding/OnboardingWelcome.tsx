import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { useLanguage } from "@/hooks/use-language";

/**
 * Onboarding welcome screen: five visual proposals over the botanical pattern. Presentation only:
 * same texts (title, one subtitle, one button), same `onStart`; the questionnaire logic, saving and
 * navigation stay in `routes/onboarding.tsx`. The chosen proposal is `ONBOARDING_WELCOME_VARIANT`;
 * `?visual=1..5` previews another one without changing anything else.
 */
export const ONBOARDING_WELCOME_ART = "/billing/bloom-signature-pattern.webp";

export const ONBOARDING_WELCOME_VARIANTS = {
  1: "Jardim imersivo",
  2: "Editorial dividido",
  3: "Janela em arco",
  4: "Passe-partout",
  5: "Noite no jardim",
} as const;
export type OnboardingWelcomeVariant = keyof typeof ONBOARDING_WELCOME_VARIANTS;
export const ONBOARDING_WELCOME_VARIANT: OnboardingWelcomeVariant = 2;

/** `?visual=N` (1–5) previews a proposal; anything else falls back to the chosen one. */
export function resolveWelcomeVariant(search: string | undefined): OnboardingWelcomeVariant {
  const raw = Number(new URLSearchParams(search ?? "").get("visual"));
  return raw in ONBOARDING_WELCOME_VARIANTS ? (raw as OnboardingWelcomeVariant) : ONBOARDING_WELCOME_VARIANT;
}

type Tone = "light" | "dark";

function Logo({ tone = "light" }: { tone?: Tone }) {
  return (
    <div
      className={`flex h-9 w-9 items-center justify-center rounded-xl font-outfit text-lg font-black shadow-sm ${
        tone === "dark" ? "bg-[#F4EBE1] text-[#163020]" : "bg-[#163020] text-[#F4EBE1]"
      }`}
    >
      B
    </div>
  );
}

function Pill({ tone = "light" }: { tone?: Tone }) {
  const { t } = useLanguage();
  return (
    <span
      className={`rounded-full px-2.5 py-0.5 font-outfit text-xs font-semibold sm:text-sm ${
        tone === "dark" ? "bg-white/15 text-[#F4EBE1] ring-1 ring-white/20" : "bg-emerald-100/80 text-emerald-800"
      }`}
    >
      {t("onboardingUi.welcome")}
    </span>
  );
}

function Brand({ tone }: { tone?: Tone }) {
  return (
    <div className="flex items-center gap-3">
      <Logo tone={tone} />
      <Pill tone={tone} />
    </div>
  );
}

function StartButton({ onStart, className }: { onStart: () => void; className: string }) {
  const { t } = useLanguage();
  return (
    <button
      type="button"
      onClick={onStart}
      className={`group flex h-12 items-center justify-center gap-2 rounded-2xl font-bold text-base transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${className}`}
    >
      <span>{t("onboardingUi.customizeMyBloom")}</span>
      <ArrowRight className="h-5 w-5 transition-transform group-hover:translate-x-0.5" />
    </button>
  );
}

/** Shared copy block: exactly one h1, one paragraph and one button (checked by the tests). */
function Copy({
  onStart,
  align = "center",
  titleClass,
  subtitleClass,
  buttonClass,
}: {
  onStart: () => void;
  align?: "center" | "left";
  titleClass: string;
  subtitleClass: string;
  buttonClass: string;
}) {
  const { t } = useLanguage();
  return (
    <div className={align === "center" ? "text-center" : "text-left"}>
      <h1 className={`font-outfit font-extrabold tracking-tight text-balance ${titleClass}`}>{t("onboardingUi.welcomeTitle")}</h1>
      <p className={`mt-3 font-medium leading-relaxed text-pretty ${subtitleClass}`}>{t("onboardingUi.welcomeSubtitle")}</p>
      <StartButton onStart={onStart} className={`mt-8 ${buttonClass}`} />
    </div>
  );
}

function Art({ className = "", position = "center" }: { className?: string; position?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`bg-cover bg-no-repeat ${className}`}
      style={{ backgroundImage: `url(${ONBOARDING_WELCOME_ART})`, backgroundPosition: position }}
    />
  );
}

function Scene({ variant, className, children }: { variant: OnboardingWelcomeVariant; className: string; children: ReactNode }) {
  return (
    <main
      data-testid="onboarding-welcome"
      data-variant={variant}
      className={`relative min-h-[100dvh] w-full overflow-hidden font-figtree select-none animate-in fade-in duration-500 ${className}`}
    >
      {children}
    </main>
  );
}

/* 1 — Jardim imersivo: the pattern fills the screen under a green veil; frosted cream card. */
function Immersive({ onStart }: { onStart: () => void }) {
  return (
    <Scene variant={1} className="bg-[#163020]">
      <Art className="absolute inset-0 scale-105" />
      <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-b from-[#163020]/70 via-[#163020]/50 to-[#163020]/85" />
      <div className="relative z-10 flex min-h-[100dvh] flex-col px-4 py-4 sm:px-8 sm:py-6">
        <header className="mx-auto flex w-full max-w-5xl items-center">
          <Brand tone="dark" />
        </header>
        <div className="flex flex-1 items-center justify-center py-8">
          <div className="w-full max-w-md rounded-[28px] border border-white/40 bg-[#FAF7F2]/90 p-7 shadow-[0_30px_80px_-20px_rgba(10,25,15,0.55)] backdrop-blur-xl sm:p-10">
            <Copy
              onStart={onStart}
              titleClass="text-3xl text-[#163020] sm:text-[2.1rem] sm:leading-tight"
              subtitleClass="text-base text-stone-600"
              buttonClass="w-full bg-[#163020] text-[#F4EBE1] shadow-md hover:bg-[#1f4430] focus-visible:ring-[#163020]"
            />
          </div>
        </div>
      </div>
    </Scene>
  );
}

/* 2 — Editorial dividido: cream column with a large left-aligned title; the art as a framed panel. */
function Split({ onStart }: { onStart: () => void }) {
  return (
    <Scene variant={2} className="bg-[#FAF7F2] text-stone-900">
      <div className="grid min-h-[100dvh] grid-rows-[auto_1fr] lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:grid-rows-1">
        <div className="relative order-2 flex flex-col px-6 pb-8 pt-6 sm:px-12 lg:order-1 lg:px-16 lg:py-10">
          <header className="hidden lg:block">
            <Brand />
          </header>
          <div className="flex flex-1 items-start pt-4 sm:pt-8 lg:items-center lg:pt-0">
            <div className="w-full max-w-[30rem]">
              <div aria-hidden="true" className="mb-6 hidden h-[3px] w-12 rounded-full bg-[#D9652F] lg:block" />
              <Copy
                onStart={onStart}
                align="left"
                titleClass="text-[2rem] leading-[1.08] text-[#163020] sm:text-5xl lg:text-[3.4rem]"
                subtitleClass="max-w-md text-base text-stone-600 sm:text-lg"
                buttonClass="w-full bg-[#163020] px-7 text-[#F4EBE1] shadow-md hover:bg-[#1f4430] focus-visible:ring-[#163020] sm:w-auto"
              />
            </div>
          </div>
        </div>
        <div className="relative order-1 p-3 sm:p-4 lg:order-2 lg:p-5 lg:pl-0">
          <div className="relative h-[38vh] min-h-[220px] overflow-hidden rounded-[24px] sm:h-[42vh] lg:h-full lg:rounded-[32px]">
            <Art className="absolute inset-0" position="60% center" />
            <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-[#163020]/35 to-transparent" />
            <div className="absolute left-3 top-3 rounded-full bg-[#163020]/80 p-1 pr-2 backdrop-blur-md lg:hidden">
              <Brand tone="dark" />
            </div>
          </div>
        </div>
      </div>
    </Scene>
  );
}

/* 3 — Janela em arco: cream page, the art seen through a greenhouse-like arch above the text. */
function Arch({ onStart }: { onStart: () => void }) {
  return (
    <Scene variant={3} className="bg-[#F6F1E9] text-stone-900">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-[radial-gradient(ellipse_at_bottom,rgba(224,112,58,0.10),transparent_70%)]"
      />
      <div className="relative flex min-h-[100dvh] flex-col px-4 py-4 sm:px-8 sm:py-6">
        <header className="mx-auto flex w-full max-w-5xl items-center">
          <Brand />
        </header>
        <div className="flex flex-1 flex-col items-center justify-center gap-8 py-6 sm:gap-10">
          <div className="relative">
            <div aria-hidden="true" className="absolute -inset-3 rounded-t-full border border-[#163020]/15 sm:-inset-4" />
            <Art
              className="h-[34vh] max-h-[340px] min-h-[200px] w-[min(72vw,280px)] rounded-t-full shadow-[0_24px_60px_-24px_rgba(22,48,32,0.45)] sm:w-[300px]"
              position="55% 40%"
            />
          </div>
          <div className="w-full max-w-md">
            <Copy
              onStart={onStart}
              titleClass="text-3xl text-[#163020] sm:text-4xl"
              subtitleClass="text-base text-stone-600"
              buttonClass="mx-auto w-full bg-[#163020] text-[#F4EBE1] shadow-md hover:bg-[#1f4430] focus-visible:ring-[#163020]"
            />
          </div>
        </div>
      </div>
    </Scene>
  );
}

/* 4 — Passe-partout: the pattern frames the screen like a mat around a printed sheet. */
function Frame({ onStart }: { onStart: () => void }) {
  return (
    <Scene variant={4} className="bg-[#163020]">
      <Art className="absolute inset-0" />
      <div className="relative flex min-h-[100dvh] p-3 sm:p-6 lg:p-10">
        <div className="flex flex-1 flex-col rounded-[22px] bg-[#FAF7F2] px-6 py-5 shadow-[0_20px_60px_-15px_rgba(10,25,15,0.6)] sm:rounded-[28px] sm:px-10 sm:py-8">
          <header className="flex items-center justify-between">
            <Brand />
            <div aria-hidden="true" className="hidden items-center gap-1.5 sm:flex">
              <span className="h-2 w-2 rounded-full bg-[#8FA834]" />
              <span className="h-2 w-2 rounded-full bg-[#E0703A]" />
              <span className="h-2 w-2 rounded-full bg-[#6B4C9A]" />
            </div>
          </header>
          <div className="flex flex-1 items-center justify-center py-10">
            <div className="w-full max-w-lg">
              <Copy
                onStart={onStart}
                titleClass="text-[2rem] leading-tight text-[#163020] sm:text-[2.6rem]"
                subtitleClass="mx-auto max-w-sm text-base text-stone-600"
                buttonClass="mx-auto w-full max-w-sm bg-[#C4561F] text-white shadow-md hover:bg-[#AD4917] focus-visible:ring-[#C4561F]"
              />
            </div>
          </div>
        </div>
      </div>
    </Scene>
  );
}

/* 5 — Noite no jardim: deep green page; the art rises from the bottom and fades into the night. */
function Night({ onStart }: { onStart: () => void }) {
  return (
    <Scene variant={5} className="bg-[#10261A] text-[#F4EBE1]">
      <Art
        className="absolute inset-x-0 bottom-0 h-[55%] opacity-90 [mask-image:linear-gradient(to_top,black_35%,transparent)]"
        position="center 70%"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-[-20%] h-[60vh] w-[90vw] -translate-x-1/2 rounded-full bg-[#2F5A3E]/40 blur-3xl"
      />
      <div className="relative z-10 flex min-h-[100dvh] flex-col px-4 py-4 sm:px-8 sm:py-6">
        <header className="mx-auto flex w-full max-w-5xl items-center">
          <Brand tone="dark" />
        </header>
        <div className="flex flex-1 items-start justify-center pt-[10vh] sm:pt-[14vh]">
          <div className="w-full max-w-xl">
            <Copy
              onStart={onStart}
              titleClass="text-[2.1rem] leading-tight text-[#FAF7F2] sm:text-5xl"
              subtitleClass="mx-auto max-w-md text-base text-[#F4EBE1]/75 sm:text-lg"
              buttonClass="mx-auto w-full max-w-xs bg-[#F4EBE1] text-[#163020] shadow-lg hover:bg-white focus-visible:ring-[#F4EBE1] focus-visible:ring-offset-[#10261A]"
            />
          </div>
        </div>
      </div>
    </Scene>
  );
}

export function OnboardingWelcome({ variant, onStart }: { variant: OnboardingWelcomeVariant; onStart: () => void }) {
  switch (variant) {
    case 1:
      return <Immersive onStart={onStart} />;
    case 3:
      return <Arch onStart={onStart} />;
    case 4:
      return <Frame onStart={onStart} />;
    case 5:
      return <Night onStart={onStart} />;
    default:
      return <Split onStart={onStart} />;
  }
}
