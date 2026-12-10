import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Check, Leaf, Lock, ShieldCheck, Sparkles } from "lucide-react";
import { useLanguage } from "@/hooks/use-language";
import { languageToLocale } from "@/lib/i18n";
import { formatPriceCents } from "@/lib/billing/checkout-return";
import { BLOOM_PRO_MONTHLY_PRICE_CENTS, BLOOM_PRO_TRIAL_DAYS } from "@/lib/billing/pro-plan";
import { cn } from "@/lib/utils";

/**
 * VISUAL EXPLORATION ONLY (/explorar/assinatura). Five art directions for the Bloom Pro
 * subscription page, built on the owner's botanical artwork and five derived artworks in
 * public/explore/billing/. Static content: no Supabase, no checkout, no billing state. The CTA
 * buttons do nothing. The official page (/assinatura, ProCheckoutPage) is untouched.
 */

export const EXPLORE_VARIANTS = [
  { id: 1, key: "editorial", art: "/explore/billing/1-editorial-duotone.webp" },
  { id: 2, key: "minimal", art: "/explore/billing/2-minimal-mist.webp" },
  { id: 3, key: "bold", art: "/explore/billing/3-bold-kaleido.webp" },
  { id: 4, key: "organic", art: "/explore/billing/4-organic-arch.webp" },
  { id: 5, key: "luxe", art: "/explore/billing/5-luxe-linework.webp" },
] as const;

export type ExploreVariantId = (typeof EXPLORE_VARIANTS)[number]["id"];

const BENEFIT_KEYS = ["cardRequired", "noCharge", "thenPrice", "fullPro", "cancel"] as const;

/** The real copy of the official page (same t() keys), with real price and trial length. */
function useCheckoutCopy() {
  const { t, lang } = useLanguage();
  const locale = languageToLocale(lang);
  const days = String(BLOOM_PRO_TRIAL_DAYS);
  const price = formatPriceCents(BLOOM_PRO_MONTHLY_PRICE_CENTS.CARD, locale);
  const fill = (s: string) => s.replace("{days}", days).replace("{price}", price);
  const [whole, cents] = price.split(",");
  return {
    t,
    title: t("billingCheckout.title"),
    subtitle: t("billingCheckout.subtitle"),
    badge: fill(t("billingCheckout.trial.badge")),
    price,
    priceWhole: whole,
    priceCents: cents ? `,${cents}` : "",
    perMonth: t("billingCheckout.perMonth"),
    method: t("billingCheckout.card"),
    benefits: BENEFIT_KEYS.map((k) => fill(t(`billingCheckout.trial.${k}`))),
    cta: fill(t("billingCheckout.trial.start")),
    secure: t("billingCheckout.trial.secure"),
    days,
  };
}

type Copy = ReturnType<typeof useCheckoutCopy>;

/** Preview CTA: looks and focuses like the real one, does nothing. */
function PreviewCta({ className, children }: { className: string; children: ReactNode }) {
  return (
    <button type="button" data-preview-cta className={className} onClick={(e) => e.preventDefault()}>
      {children}
    </button>
  );
}

/* ────────────────────────── 1. EDITORIAL — "A revista" ────────────────────────── */
function Editorial({ c, art }: { c: Copy; art: string }) {
  return (
    <div className="min-h-[100dvh] bg-[#f3ede1] text-[#1d2a22] lg:grid lg:grid-cols-[minmax(0,44%)_1fr]">
      <figure className="relative h-60 overflow-hidden sm:h-80 lg:h-auto lg:min-h-[100dvh]">
        <img src={art} alt="" className="absolute inset-0 h-full w-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#16261c]/80 via-transparent to-transparent" />
        <figcaption className="absolute bottom-5 left-5 right-5 text-[#f3ede1] lg:bottom-24 lg:left-10">
          <p className="text-[11px] font-semibold uppercase tracking-[0.32em] opacity-80">
            {c.t("billingExplore.editorial.kicker")}
          </p>
          <p className="mt-2 max-w-sm font-[Fraunces] text-2xl italic leading-snug lg:text-3xl">
            {c.t("billingExplore.editorial.caption")}
          </p>
        </figcaption>
      </figure>

      <main className="mx-auto flex max-w-xl flex-col justify-center px-6 py-12 sm:px-10 lg:py-20">
        <p className="text-[11px] font-semibold uppercase tracking-[0.32em] text-[#7a5a3a]">
          {c.badge} · {c.method}
        </p>
        <h1 className="mt-4 font-[Fraunces] text-6xl font-semibold leading-[0.95] tracking-tight sm:text-7xl">
          {c.title}
        </h1>
        <p className="mt-4 max-w-sm text-lg leading-relaxed text-[#1d2a22]/70">{c.subtitle}</p>

        <div className="mt-10 flex items-end gap-3 border-y border-[#1d2a22]/15 py-6">
          <span className="font-[Fraunces] text-7xl font-light leading-none tracking-tight">
            {c.priceWhole}
          </span>
          <span className="pb-2 text-lg text-[#1d2a22]/60">
            {c.priceCents}
            {c.perMonth}
          </span>
          <span className="ml-auto self-center rotate-[-4deg] border border-[#7a5a3a] px-3 py-1 text-xs font-bold uppercase tracking-[0.2em] text-[#7a5a3a]">
            {c.badge}
          </span>
        </div>

        <ol className="mt-8 divide-y divide-[#1d2a22]/10">
          {c.benefits.map((b, i) => (
            <li key={b} className="flex gap-5 py-3.5">
              <span className="font-[Fraunces] text-sm italic text-[#7a5a3a]">
                {String(i + 1).padStart(2, "0")}
              </span>
              <span className="text-[15px] leading-relaxed">{b}</span>
            </li>
          ))}
        </ol>

        <PreviewCta className="mt-10 flex h-14 w-full items-center justify-between bg-[#16261c] px-6 text-sm font-semibold uppercase tracking-[0.18em] text-[#f3ede1] transition-colors hover:bg-[#0e1a13] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7a5a3a] focus-visible:ring-offset-2 focus-visible:ring-offset-[#f3ede1]">
          {c.cta}
          <ArrowRight className="h-4 w-4" aria-hidden />
        </PreviewCta>
        <p className="mt-4 font-[Fraunces] text-sm italic leading-relaxed text-[#1d2a22]/60">
          {c.secure}
        </p>
      </main>
    </div>
  );
}

/* ────────────────────────── 2. MINIMAL — "Respiro" ────────────────────────── */
function Minimal({ c, art }: { c: Copy; art: string }) {
  return (
    <div className="min-h-[100dvh] bg-white text-neutral-900">
      <div className="relative h-44 overflow-hidden sm:h-56">
        <img src={art} alt="" className="h-full w-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-b from-transparent via-white/40 to-white" />
      </div>
      <main className="mx-auto -mt-16 max-w-[440px] px-5 pb-20 sm:-mt-20">
        <div className="relative text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-white px-3 py-1 text-xs font-medium text-neutral-600">
            <span className="h-1.5 w-1.5 rounded-full bg-[#5f8a6a]" aria-hidden />
            {c.badge}
          </span>
          <h1 className="mt-5 font-display text-4xl font-medium tracking-tight">{c.title}</h1>
          <p className="mt-2 text-sm text-neutral-500">{c.subtitle}</p>
        </div>

        <section className="mt-10 rounded-[20px] border border-neutral-200/80 bg-white p-7 shadow-[0_1px_2px_rgb(0_0_0/0.04)]">
          <p className="text-center">
            <span className="font-display text-5xl font-light tracking-tight">{c.price}</span>
            <span className="ml-1 text-sm text-neutral-400">{c.perMonth}</span>
          </p>
          <p className="mt-1 text-center text-xs text-neutral-400">{c.method}</p>
          <hr className="my-7 border-neutral-100" />
          <ul className="space-y-3">
            {c.benefits.map((b) => (
              <li key={b} className="flex gap-3 text-sm leading-relaxed text-neutral-600">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#5f8a6a]" strokeWidth={2.5} aria-hidden />
                {b}
              </li>
            ))}
          </ul>
          <PreviewCta className="mt-8 h-12 w-full rounded-full bg-[#2f5a3f] text-sm font-semibold text-white transition-colors hover:bg-[#244a33] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2f5a3f] focus-visible:ring-offset-2">
            {c.cta}
          </PreviewCta>
        </section>
        <p className="mx-auto mt-5 flex max-w-sm items-start justify-center gap-1.5 text-center text-xs leading-relaxed text-neutral-400">
          <Lock className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
          {c.secure}
        </p>
      </main>
    </div>
  );
}

/* ────────────────────────── 3. BOLD — "Pôster" ────────────────────────── */
function Bold({ c, art }: { c: Copy; art: string }) {
  return (
    <div
      className="relative min-h-[100dvh] overflow-hidden bg-[#1a0d12] bg-cover bg-center text-white"
      style={{ backgroundImage: `url(${art})` }}
    >
      <div className="absolute inset-0 bg-[#1a0d12]/35" aria-hidden />
      <main className="relative mx-auto grid max-w-6xl gap-10 px-5 py-12 sm:px-8 lg:grid-cols-[1.1fr_1fr] lg:items-center lg:py-20">
        <div>
          <p className="inline-block -rotate-2 bg-[#ffe14d] px-3 py-1 text-xs font-black uppercase tracking-widest text-[#1a0d12]">
            {c.title}
          </p>
          <h1 className="mt-5 font-display text-[clamp(56px,11vw,128px)] font-black uppercase leading-[0.85] tracking-[-0.04em] [text-shadow:0_4px_0_#1a0d12]">
            {c.days}
            <br />
            <span className="text-[#ffb3c1]">{c.t("billingExplore.bold.daysWord")}</span>
            <br />
            {c.t("billingExplore.bold.freeWord")}
          </h1>
        </div>

        <section className="border-[3px] border-[#1a0d12] bg-[#fff6ef] p-6 text-[#1a0d12] shadow-[10px_10px_0_#1a0d12] sm:p-8">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="font-display text-sm font-black uppercase tracking-widest">{c.method}</p>
            <p className="rounded-full border-2 border-[#1a0d12] px-3 py-0.5 text-xs font-black uppercase">
              {c.badge}
            </p>
          </div>
          <p className="mt-4 font-display text-6xl font-black tracking-tight">
            {c.priceWhole}
            <span className="text-2xl">{c.priceCents}</span>
            <span className="text-xl font-bold text-[#1a0d12]/60">{c.perMonth}</span>
          </p>
          <p className="mt-1 text-sm font-medium text-[#1a0d12]/70">{c.subtitle}</p>
          <ul className="mt-6 space-y-2.5">
            {c.benefits.map((b) => (
              <li key={b} className="flex gap-3 text-[15px] font-medium leading-snug">
                <span aria-hidden className="font-black text-[#d6336c]">✱</span>
                {b}
              </li>
            ))}
          </ul>
          <PreviewCta className="mt-7 flex h-14 w-full items-center justify-center gap-2 border-[3px] border-[#1a0d12] bg-[#ff4f7b] font-display text-base font-black uppercase tracking-wide text-[#1a0d12] shadow-[5px_5px_0_#1a0d12] transition-transform hover:-translate-y-0.5 hover:shadow-[7px_7px_0_#1a0d12] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#ffe14d]">
            {c.cta}
            <ArrowRight className="h-5 w-5" strokeWidth={3} aria-hidden />
          </PreviewCta>
          <p className="mt-4 text-xs font-medium leading-relaxed text-[#1a0d12]/70">{c.secure}</p>
        </section>
      </main>
    </div>
  );
}

/* ────────────────────────── 4. ORGANIC — "Jardim" ────────────────────────── */
function Organic({ c, art }: { c: Copy; art: string }) {
  return (
    <div className="relative min-h-[100dvh] overflow-hidden bg-[#f8ebe4] text-[#4a2f2b]">
      <div aria-hidden className="pointer-events-none absolute -left-24 top-10 h-80 w-80 rounded-full bg-[#e9c3b8]/60 blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -right-20 bottom-0 h-96 w-96 rounded-full bg-[#cfdccb]/70 blur-3xl" />
      <main className="relative mx-auto grid max-w-5xl gap-10 px-5 py-12 sm:px-8 md:grid-cols-[0.85fr_1fr] md:items-center lg:py-20">
        <div className="relative mx-auto w-full max-w-[300px] md:max-w-none">
          <img src={art} alt="" className="w-full drop-shadow-[0_30px_40px_rgb(120_70_62/0.25)]" />
          <div className="absolute -bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-white px-4 py-2 text-sm font-semibold text-[#6f8a5c] shadow-lg">
            <Leaf className="h-4 w-4" aria-hidden />
            {c.badge}
          </div>
        </div>

        <section className="rounded-[36px] bg-white/80 p-7 shadow-[0_20px_60px_-20px_rgb(120_70_62/0.35)] backdrop-blur sm:p-10">
          <p className="font-display text-sm font-semibold text-[#b25b5b]">
            {c.t("billingExplore.organic.hello")}
          </p>
          <h1 className="mt-1 font-display text-4xl font-bold tracking-tight">{c.title}</h1>
          <p className="mt-2 text-[15px] text-[#4a2f2b]/70">{c.subtitle}</p>
          <div className="mt-6 inline-flex items-baseline gap-1 rounded-2xl bg-[#f8ebe4] px-5 py-3">
            <span className="font-display text-4xl font-bold">{c.price}</span>
            <span className="text-sm text-[#4a2f2b]/60">{c.perMonth}</span>
          </div>
          <ul className="mt-6 space-y-3">
            {c.benefits.map((b) => (
              <li key={b} className="flex gap-3 text-[15px] leading-relaxed">
                <span className="mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#e3ecdc] text-[#6f8a5c]">
                  <Check className="h-3 w-3" strokeWidth={3} aria-hidden />
                </span>
                {b}
              </li>
            ))}
          </ul>
          <PreviewCta className="mt-8 flex h-14 w-full items-center justify-center gap-2 rounded-full bg-[#a24b4f] text-base font-semibold text-white shadow-[0_12px_24px_-10px_rgb(162_75_79/0.7)] transition-colors hover:bg-[#8f3f43] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#a24b4f] focus-visible:ring-offset-2">
            <Sparkles className="h-4 w-4" aria-hidden />
            {c.cta}
          </PreviewCta>
          <p className="mt-4 flex gap-2 text-sm leading-relaxed text-[#4a2f2b]/60">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#6f8a5c]" aria-hidden />
            {c.secure}
          </p>
        </section>
      </main>
    </div>
  );
}

/* ────────────────────────── 5. LUXE — "Noir" ────────────────────────── */
function Luxe({ c, art }: { c: Copy; art: string }) {
  const gold = "bg-gradient-to-r from-[#e9d5a8] via-[#c9ac78] to-[#e9d5a8]";
  return (
    <div className="relative min-h-[100dvh] overflow-hidden bg-[#0d110f] text-[#ece6d8]">
      <img src={art} alt="" aria-hidden className="absolute inset-0 h-full w-full object-cover" />
      <div aria-hidden className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgb(13_17_15/0.7)_0%,rgb(13_17_15/0.25)_75%)]" />
      <main className="relative mx-auto flex min-h-[100dvh] max-w-[520px] flex-col justify-center px-5 py-16">
        <section className="rounded-[28px] border border-[#c9ac78]/25 bg-[#0d110f]/70 p-8 shadow-[0_40px_120px_-30px_rgb(0_0_0/0.9)] backdrop-blur-xl sm:p-11">
          <p className="flex items-center justify-center gap-3 text-[10px] font-semibold uppercase tracking-[0.42em] text-[#c9ac78]">
            <span className="h-px w-8 bg-[#c9ac78]/60" aria-hidden />
            {c.badge}
            <span className="h-px w-8 bg-[#c9ac78]/60" aria-hidden />
          </p>
          <h1
            className={cn("mt-6 bg-clip-text text-center text-6xl font-medium italic text-transparent sm:text-7xl", gold)}
            style={{ fontFamily: '"Cormorant Garamond", serif' }}
          >
            {c.title}
          </h1>
          <p className="mt-3 text-center text-sm tracking-wide text-[#ece6d8]/60">{c.subtitle}</p>

          <p className="mt-9 text-center text-5xl font-light tracking-wide" style={{ fontFamily: '"Cormorant Garamond", serif' }}>
            {c.price}
            <span className="ml-1 font-sans text-xs uppercase tracking-[0.3em] text-[#ece6d8]/50">
              {c.perMonth}
            </span>
          </p>

          <ul className="mt-9 space-y-3.5 border-t border-[#c9ac78]/15 pt-8">
            {c.benefits.map((b) => (
              <li key={b} className="flex gap-3 text-[13.5px] leading-relaxed text-[#ece6d8]/80">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#c9ac78]" strokeWidth={1.5} aria-hidden />
                {b}
              </li>
            ))}
          </ul>

          <PreviewCta className={cn("mt-10 h-13 w-full rounded-full py-4 text-xs font-bold uppercase tracking-[0.28em] text-[#1a1610] shadow-[0_10px_30px_-10px_rgb(201_172_120/0.6)] transition-[filter] hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e9d5a8] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0d110f]", gold)}>
            {c.cta}
          </PreviewCta>
          <p className="mt-5 flex items-start justify-center gap-2 text-center text-[11px] leading-relaxed tracking-wide text-[#ece6d8]/45">
            <Lock className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
            {c.secure}
          </p>
        </section>
      </main>
    </div>
  );
}

const RENDERERS = { 1: Editorial, 2: Minimal, 3: Bold, 4: Organic, 5: Luxe } as const;

export function BillingExplorations({ variant }: { variant: ExploreVariantId }) {
  const c = useCheckoutCopy();
  const current = EXPLORE_VARIANTS.find((v) => v.id === variant) ?? EXPLORE_VARIANTS[0];
  const Variant = RENDERERS[current.id];
  return (
    // bottom room so the preview switcher never covers the end of a proposal
    <div data-explore-variant={current.key} className="[&>div:first-child]:pb-20">
      <Variant c={c} art={current.art} />

      {/* Preview switcher (exploration chrome, not part of any proposal) */}
      <nav
        aria-label={c.t("billingExplore.switcher")}
        className="fixed inset-x-0 bottom-3 z-50 mx-auto flex w-fit max-w-[calc(100vw-24px)] items-center gap-1 overflow-x-auto rounded-full border border-black/10 bg-white/90 p-1 text-xs font-semibold text-neutral-700 shadow-xl backdrop-blur"
      >
        {EXPLORE_VARIANTS.map((v) => (
          <Link
            key={v.id}
            to="/explorar/assinatura"
            search={{ v: v.id }}
            aria-current={v.id === current.id ? "page" : undefined}
            className={cn(
              "whitespace-nowrap rounded-full px-3 py-1.5 transition-colors",
              v.id === current.id ? "bg-neutral-900 text-white" : "hover:bg-neutral-100",
            )}
          >
            {v.id}
            <span className="hidden sm:inline">. {c.t(`billingExplore.${v.key}.name`)}</span>
            <span className="sr-only sm:hidden">{c.t(`billingExplore.${v.key}.name`)}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
