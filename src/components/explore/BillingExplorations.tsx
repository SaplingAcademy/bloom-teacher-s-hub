import type { CSSProperties, ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Check, CircleCheck, CreditCard, Lock } from "lucide-react";
import { useLanguage } from "@/hooks/use-language";
import { languageToLocale } from "@/lib/i18n";
import { formatPriceCents } from "@/lib/billing/checkout-return";
import { BLOOM_PRO_MONTHLY_PRICE_CENTS, BLOOM_PRO_TRIAL_DAYS } from "@/lib/billing/pro-plan";
import { BloomMark } from "@/components/bloom/Logo";
import { cn } from "@/lib/utils";

/**
 * VISUAL EXPLORATION ONLY (/explorar/assinatura). Five layout directions for the Bloom Pro
 * subscription page, informed by real SaaS checkouts (docs/explore/billing/REFERENCIAS.md).
 * Every variant shows the owner's botanical artwork exactly as delivered (one file, untouched):
 * only CSS crops it (object-fit / object-position). Static content: no Supabase, no checkout, no
 * billing state; the CTA buttons do nothing. The official page (/assinatura) is untouched.
 */

export const EXPLORE_ART = "/explore/billing/original.webp";

export const EXPLORE_VARIANTS = [
  { id: 1, key: "stripe" },
  { id: 2, key: "paddle" },
  { id: 3, key: "linear" },
  { id: 4, key: "editorial" },
  { id: 5, key: "signature" },
] as const;

export type ExploreVariantId = (typeof EXPLORE_VARIANTS)[number]["id"];

const CONDITION_KEYS = ["cardRequired", "noCharge", "thenPrice", "fullPro", "cancel"] as const;
type ConditionKey = (typeof CONDITION_KEYS)[number];

/** The real copy of the official page (same t() keys), with the real price and trial length. */
function useCheckoutCopy() {
  const { t, lang } = useLanguage();
  const locale = languageToLocale(lang);
  const days = String(BLOOM_PRO_TRIAL_DAYS);
  const price = formatPriceCents(BLOOM_PRO_MONTHLY_PRICE_CENTS.CARD, locale);
  const zero = formatPriceCents(0, locale);
  const fill = (s: string) => s.replace("{days}", days).replace("{price}", price);
  const cond = Object.fromEntries(
    CONDITION_KEYS.map((k) => [k, fill(t(`billingCheckout.trial.${k}`))]),
  ) as Record<ConditionKey, string>;
  return {
    x: (k: string) => fill(t(`billingExplore.${k}`)),
    title: t("billingCheckout.title"),
    subtitle: t("billingCheckout.subtitle"),
    badge: fill(t("billingCheckout.trial.badge")),
    price,
    zero,
    perMonth: t("billingCheckout.perMonth"),
    method: t("billingCheckout.card"),
    cond,
    conditions: CONDITION_KEYS.map((k) => cond[k]),
    cta: fill(t("billingCheckout.trial.start")),
    secure: t("billingCheckout.trial.secure"),
  };
}

type Copy = ReturnType<typeof useCheckoutCopy>;

/** Preview CTA: looks and focuses like a real button, does nothing. */
function PreviewCta({ className, style, children }: { className: string; style?: CSSProperties; children: ReactNode }) {
  return (
    <button type="button" data-preview-cta className={className} style={style} onClick={(e) => e.preventDefault()}>
      {children}
    </button>
  );
}

/** The original artwork, cropped by CSS only (no filter, overlay or derived file). */
function Art({ position = "50% 50%" }: { position?: string }) {
  return (
    <img
      src={EXPLORE_ART}
      alt=""
      draggable={false}
      data-explore-art
      className="block h-full w-full object-cover"
      style={{ objectPosition: position }}
    />
  );
}

function LegalLinks({ c, className }: { c: Copy; className?: string }) {
  return (
    <p className={className}>
      {c.x("poweredBy")}
      <span aria-hidden> · </span>
      <a href="/termos" target="_blank" rel="noreferrer" className="underline-offset-2 hover:underline">
        {c.x("terms")}
      </a>
      <span aria-hidden> · </span>
      <a href="/privacidade" target="_blank" rel="noreferrer" className="underline-offset-2 hover:underline">
        {c.x("privacy")}
      </a>
    </p>
  );
}

const SANS = { fontFamily: "Figtree, ui-sans-serif, system-ui, sans-serif" };
const DISPLAY = { fontFamily: "Outfit, ui-sans-serif, system-ui, sans-serif" };

/* ─────────── 01 STRIPE — two-column checkout: summary | decision ───────────
 * Stripe Checkout (stripe.com/payments/checkout hero): tinted summary column with the merchant
 * mark, a "subscribe to" line, big price + "per month", a line item with a thumbnail, subtotal
 * rows and "total due today"; white decision column with the payment step, one full-width CTA
 * and a small "powered by · terms · privacy" footer. */
function StripeVariant({ c }: { c: Copy }) {
  return (
    <div className="min-h-[100dvh] bg-white text-[#1a1f1c] lg:grid lg:grid-cols-2" style={SANS}>
      <section className="bg-[#f6f6f3] px-5 py-8 sm:px-10 lg:flex lg:justify-end lg:border-r lg:border-black/[0.06] lg:px-16 lg:py-20">
        <div className="mx-auto w-full max-w-[400px] lg:mx-0">
          <div className="flex items-center gap-2 text-[15px] font-semibold">
            <BloomMark className="h-6 w-6 text-[#3f6b52]" />
            Bloom
          </div>
          <p className="mt-8 text-[15px] text-[#5c635f] lg:mt-10">{c.x("subscribeTo")}</p>
          <p className="mt-1 flex items-baseline gap-2">
            <span className="text-[36px] font-semibold leading-none tracking-tight tabular-nums">{c.price}</span>
            <span className="text-[14px] leading-tight text-[#5c635f]">{c.x("perMonthLong")}</span>
          </p>

          <div className="mt-8 flex items-start gap-3.5 lg:mt-10">
            <div className="h-12 w-12 shrink-0 overflow-hidden rounded-md border border-black/[0.06]">
              <Art position="38% 42%" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-4 text-[14px] font-medium">
                <span>{c.title}</span>
                <span className="tabular-nums">{c.price}</span>
              </div>
              <p className="mt-0.5 text-[13px] text-[#5c635f]">{c.x("monthlyBilling")}</p>
              <p className="mt-2 inline-block rounded bg-[#e3ece5] px-1.5 py-0.5 text-[12px] font-medium text-[#2f5a43]">
                {c.x("trialLine")}
              </p>
            </div>
          </div>

          <dl className="mt-7 space-y-3 border-t border-black/[0.08] pt-5 text-[14px] sm:ml-[62px]">
            <div className="flex justify-between gap-4">
              <dt className="text-[#5c635f]">{c.x("afterTrial")}</dt>
              <dd className="tabular-nums">
                {c.price}
                {c.perMonth}
              </dd>
            </div>
            <div className="flex justify-between gap-4 border-t border-black/[0.08] pt-3 font-semibold">
              <dt>{c.x("dueToday")}</dt>
              <dd className="tabular-nums">{c.zero}</dd>
            </div>
          </dl>
        </div>
      </section>

      <section className="px-5 py-8 sm:px-10 lg:px-16 lg:py-20">
        <div className="mx-auto w-full max-w-[400px] lg:mx-0">
          <h1 className="text-[20px] font-semibold tracking-tight">{c.x("trialHow")}</h1>
          <ul className="mt-5 space-y-3 text-[14px] leading-snug text-[#3d4440]">
            {c.conditions.map((line) => (
              <li key={line} className="flex gap-2.5">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#3f6b52]" strokeWidth={2.25} />
                {line}
              </li>
            ))}
          </ul>

          <p className="mt-8 text-[13px] font-medium text-[#5c635f]">{c.x("payment")}</p>
          <div className="mt-2 flex items-center gap-3 rounded-md border border-[#3f6b52] px-3.5 py-3 text-[14px] font-medium shadow-[0_0_0_1px_#3f6b52]">
            <CreditCard className="h-4 w-4 text-[#3f6b52]" />
            {c.method}
          </div>

          <PreviewCta className="mt-6 flex h-11 w-full items-center justify-center rounded-md bg-[#2f5a43] text-[15px] font-semibold text-white transition-colors hover:bg-[#264b37] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2f5a43]">
            {c.cta}
          </PreviewCta>
          <p className="mt-3 flex gap-2 text-[13px] leading-snug text-[#5c635f]">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {c.secure}
          </p>
          <LegalLinks c={c} className="mt-10 text-[12px] text-[#8a908c]" />
        </div>
      </section>
    </div>
  );
}

/* ─────────── 02 PADDLE — corporate subscription panel ───────────
 * Paddle (paddle.com/billing/checkout, developer.paddle.com/concepts/subscriptions/trials):
 * warm off-white canvas, a sectioned panel with labelled rows, a numbered customer journey for
 * the trial lifecycle (start → trialing → active) and the conditions next to the billing terms. */
function PaddleVariant({ c }: { c: Copy }) {
  const steps = [
    { label: c.x("today"), value: c.zero, text: c.cond.cardRequired },
    { label: c.x("during"), value: c.badge, text: c.cond.fullPro },
    { label: c.x("after"), value: `${c.price}${c.perMonth}`, text: c.cond.thenPrice },
  ];
  const facts = [
    [c.x("plan"), c.title],
    [c.x("billing"), c.method],
    [c.x("amount"), `${c.price}${c.perMonth}`],
    [c.x("trialPeriod"), c.x("trialValue")],
  ];
  return (
    <div className="min-h-[100dvh] bg-[#f7f5f0] text-[#22211d]" style={SANS}>
      <header className="border-b border-[#e6e1d6]">
        <div className="mx-auto flex h-14 max-w-[1040px] items-center gap-3 px-5 text-[14px]">
          <BloomMark className="h-5 w-5 text-[#3f6b52]" />
          <span className="font-semibold">Bloom</span>
          <span className="text-[#b4ad9f]">/</span>
          <span className="text-[#6d685d]">{c.x("subscription")}</span>
        </div>
      </header>

      <main className="mx-auto max-w-[1040px] px-5 py-6 lg:py-8">
        <div className="overflow-hidden rounded-lg border border-[#e6e1d6] bg-white">
          <div className="grid lg:grid-cols-[1fr_300px]">
            <div className="p-5 sm:p-6 lg:p-8">
              <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                <h1 className="text-[22px] font-semibold tracking-tight" style={DISPLAY}>
                  {c.title}
                </h1>
                <p className="text-[15px] tabular-nums">
                  <span className="font-semibold">{c.price}</span>
                  <span className="text-[#6d685d]">{c.perMonth}</span>
                </p>
              </div>
              <dl className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-md border border-[#ece8df] bg-[#ece8df] text-[13px] sm:grid-cols-4">
                {facts.map(([k, v]) => (
                  <div key={k} className="bg-[#fbfaf7] px-3.5 py-3">
                    <dt className="text-[12px] text-[#7d7768]">{k}</dt>
                    <dd className="mt-1 font-medium tabular-nums">{v}</dd>
                  </div>
                ))}
              </dl>

              <h2 className="mt-7 text-[12px] font-semibold uppercase tracking-[0.08em] text-[#7d7768]">{c.x("schedule")}</h2>
              <ol className="mt-4 grid gap-5 sm:grid-cols-3 sm:gap-4">
                {steps.map((s, i) => (
                  <li key={s.label}>
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#d9d3c6] text-[12px] font-semibold tabular-nums">
                        {i + 1}
                      </span>
                      <span className="text-[13px] font-medium text-[#6d685d]">{s.label}</span>
                      {i < steps.length - 1 && <span aria-hidden className="hidden h-px flex-1 bg-[#e6e1d6] sm:block" />}
                    </div>
                    <p className="mt-2 pl-[34px] text-[15px] font-semibold tabular-nums">{s.value}</p>
                    <p className="mt-1 pl-[34px] text-[13px] leading-snug text-[#5d594f]">{s.text}</p>
                  </li>
                ))}
              </ol>

              <h2 className="mt-7 text-[12px] font-semibold uppercase tracking-[0.08em] text-[#7d7768]">{c.x("conditions")}</h2>
              <ul className="mt-2 divide-y divide-[#f0ece4] text-[14px]">
                {[c.cond.noCharge, c.cond.cancel].map((line) => (
                  <li key={line} className="flex gap-2.5 py-2.5">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#3f6b52]" strokeWidth={2.25} />
                    {line}
                  </li>
                ))}
              </ul>
            </div>

            <aside className="flex flex-col border-t border-[#ece8df] bg-[#fbfaf7] lg:border-l lg:border-t-0">
              <div className="h-24 overflow-hidden lg:h-36">
                <Art position="50% 30%" />
              </div>
              <div className="flex flex-1 flex-col p-5 sm:p-6">
                <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#7d7768]">{c.x("dueToday")}</p>
                <p className="mt-1 text-[28px] font-semibold tabular-nums tracking-tight">{c.zero}</p>
                <p className="mt-1 text-[13px] text-[#6d685d]">
                  {c.x("afterTrial")}: {c.price}
                  {c.perMonth}
                </p>
                <PreviewCta className="mt-6 flex h-11 w-full items-center justify-center gap-2 rounded-md bg-[#22211d] text-[14px] font-semibold text-white transition-colors hover:bg-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#22211d] lg:mt-auto">
                  {c.cta}
                  <ArrowRight className="h-4 w-4" />
                </PreviewCta>
                <p className="mt-3 flex gap-2 text-[12px] leading-snug text-[#6d685d]">
                  <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {c.secure}
                </p>
              </div>
            </aside>
          </div>
        </div>
        <LegalLinks c={c} className="mt-4 text-center text-[12px] text-[#9a9384] lg:text-right" />
      </main>
    </div>
  );
}

/* ─────────── 03 LINEAR — dark, single column, precise ───────────
 * Linear pricing (linear.app/pricing): near-black canvas, large plain title, name + price with
 * the unit in grey ("$10 per user/month"), hairline-separated rows, filled check icons and
 * rounded pill buttons. Few elements, one light accent. */
function LinearVariant({ c }: { c: Copy }) {
  return (
    <div className="flex min-h-[100dvh] items-start justify-center bg-[#0b0d0c] px-5 py-12 text-[#e9ece9] sm:py-16 lg:items-center lg:py-10" style={SANS}>
      <div className="w-full max-w-[520px]">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 overflow-hidden rounded-[9px] ring-1 ring-white/10">
            <Art position="40% 45%" />
          </div>
          <span className="text-[14px] text-[#8b918d]">Bloom</span>
        </div>
        <h1 className="mt-7 text-[44px] font-semibold leading-none tracking-[-0.03em] sm:text-[52px]" style={DISPLAY}>
          {c.title}
        </h1>
        <p className="mt-4 text-[17px] tabular-nums">
          <span className="font-medium text-white">{c.price}</span> <span className="text-[#8b918d]">{c.x("perMonthLong")}</span>
        </p>

        <div className="mt-7 flex items-center justify-between gap-4 border-y border-white/[0.08] py-4 text-[14px]">
          <span className="text-white">{c.badge}</span>
          <span className="text-right text-[#8b918d]">
            {c.x("dueToday")} <span className="tabular-nums text-white">{c.zero}</span>
          </span>
        </div>

        <ul className="mt-6 space-y-3.5 text-[14px] text-[#c4c9c5]">
          {c.conditions.map((line) => (
            <li key={line} className="flex gap-3">
              <CircleCheck className="mt-px h-[18px] w-[18px] shrink-0 fill-[#c4c9c5] text-[#0b0d0c]" strokeWidth={2} />
              {line}
            </li>
          ))}
        </ul>

        <PreviewCta className="mt-8 flex h-11 w-full items-center justify-center rounded-full bg-[#eef0ee] text-[14px] font-medium text-[#0b0d0c] transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:w-auto sm:px-7">
          {c.cta}
        </PreviewCta>
        <p className="mt-4 text-[13px] leading-snug text-[#7b817d]">{c.secure}</p>
        <LegalLinks c={c} className="mt-8 border-t border-white/[0.06] pt-5 text-[12px] text-[#5f6561]" />
      </div>
    </div>
  );
}

/* ─────────── 04 EDITORIAL — asymmetric, artwork featured ───────────
 * Lemon Squeezy hosted checkout (docs.lemonsqueezy.com/help/checkout/hosted-checkout) gives the
 * product its own media column; here that column becomes a full-height plate of the artwork,
 * with an editorial type scale (display title, tabular price, labelled facts) beside it. Type
 * is Bloom's own landing pair (Bricolage Grotesque / Schibsted Grotesk). */
function EditorialVariant({ c }: { c: Copy }) {
  const display = { fontFamily: '"Bricolage Grotesque", Outfit, ui-sans-serif, sans-serif' };
  const facts = [
    [c.x("today"), c.cond.cardRequired],
    [c.x("during"), c.cond.noCharge],
    [c.x("after"), c.cond.thenPrice],
    [c.x("conditions"), c.cond.cancel],
  ];
  return (
    <div
      className="min-h-[100dvh] bg-[#f4efe8] text-[#2a1d14] lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,44%)]"
      style={{ fontFamily: '"Schibsted Grotesk", Figtree, ui-sans-serif, sans-serif' }}
    >
      <div className="h-[34vh] min-h-[200px] overflow-hidden lg:order-2 lg:h-auto lg:min-h-[100dvh]">
        <Art position="52% 40%" />
      </div>

      <section className="px-5 py-9 sm:px-10 lg:order-1 lg:flex lg:flex-col lg:justify-center lg:px-[clamp(40px,6vw,96px)] lg:py-8">
        <p className="text-[13px] font-medium text-[#8a5a48]">{c.badge}</p>
        <h1 className="mt-2 text-[56px] font-bold leading-[0.95] tracking-[-0.035em] sm:text-[72px] lg:text-[76px]" style={display}>
          {c.title}
        </h1>
        <p className="mt-4 max-w-[36ch] text-[17px] leading-snug text-[#5a4a3f] lg:mt-3">{c.cond.fullPro}</p>

        <div className="mt-7 flex items-end gap-3 border-t border-[#2a1d14] pt-4 lg:mt-6">
          <span className="text-[40px] font-semibold leading-none tracking-tight tabular-nums" style={display}>
            {c.price}
          </span>
          <span className="pb-1 text-[15px] text-[#5a4a3f]">{c.x("perMonthLong")}</span>
        </div>

        <dl className="mt-6 grid max-w-[560px] gap-x-8 gap-y-4 sm:grid-cols-2">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt className="text-[12px] font-semibold uppercase tracking-[0.1em] text-[#8a5a48]">{k}</dt>
              <dd className="mt-1 text-[14px] leading-snug">{v}</dd>
            </div>
          ))}
        </dl>

        <div className="mt-8 flex flex-col gap-4 sm:flex-row sm:items-center lg:mt-7">
          <PreviewCta className="flex h-12 shrink-0 items-center justify-center gap-2 rounded-[4px] bg-[#2a1d14] px-6 text-[15px] font-semibold text-[#f4efe8] transition-colors hover:bg-[#3d2a1d] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2a1d14]">
            {c.cta}
            <ArrowRight className="h-4 w-4" />
          </PreviewCta>
          <p className="max-w-[34ch] text-[13px] leading-snug text-[#6b5a4e]">{c.secure}</p>
        </div>
        <LegalLinks c={c} className="mt-8 text-[12px] text-[#9a8677] lg:mt-6" />
      </section>
    </div>
  );
}

/* ─────────── 05 BLOOM SIGNATURE — Bloom identity, artwork as a quiet strip ───────────
 * Notion pricing (notion.com/pricing): confident heading, a tinted plan panel holding the price
 * and a solid pill CTA, an "includes" list beside it. Combined with Stripe's "total due today"
 * and Paddle's after-trial line, in Bloom's palette, fonts and mark. */
function SignatureVariant({ c }: { c: Copy }) {
  return (
    <div className="min-h-[100dvh] bg-[#fafbf8] text-[#233229]" style={SANS}>
      <div className="grid min-h-[100dvh] lg:grid-cols-[140px_1fr]">
        <div className="h-16 overflow-hidden sm:h-20 lg:h-auto lg:min-h-[100dvh]">
          <Art position="30% 50%" />
        </div>

        <main className="w-full max-w-[1040px] px-5 py-8 sm:px-10 lg:flex lg:flex-col lg:justify-center lg:px-20 lg:py-10">
          <div className="flex items-center gap-2 text-[15px] font-bold" style={DISPLAY}>
            <BloomMark className="h-6 w-6 text-[#3f6b52]" />
            Bloom
          </div>
          <h1 className="mt-7 text-[36px] font-bold leading-[1.05] tracking-[-0.025em] sm:text-[44px]" style={DISPLAY}>
            {c.title}
          </h1>
          <p className="mt-2 text-[16px] text-[#5b6a60]">{c.subtitle}</p>

          <div className="mt-7 grid gap-8 lg:grid-cols-[minmax(0,400px)_1fr] lg:gap-14">
            <div className="rounded-2xl bg-[#eef2ec] p-6 sm:p-7">
              <p className="text-[13px] font-semibold text-[#3f6b52]">{c.badge}</p>
              <p className="mt-3 flex items-baseline gap-1.5">
                <span className="text-[34px] font-bold leading-none tracking-tight tabular-nums" style={DISPLAY}>
                  {c.price}
                </span>
                <span className="text-[14px] text-[#5b6a60]">{c.x("perMonthLong")}</span>
              </p>
              <dl className="mt-5 space-y-2 text-[14px]">
                <div className="flex justify-between gap-4">
                  <dt className="text-[#5b6a60]">{c.x("dueToday")}</dt>
                  <dd className="font-semibold tabular-nums">{c.zero}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-[#5b6a60]">{c.x("afterTrial")}</dt>
                  <dd className="tabular-nums">
                    {c.price}
                    {c.perMonth}
                  </dd>
                </div>
              </dl>
              <PreviewCta className="mt-6 flex h-11 w-full items-center justify-center rounded-full bg-[#2f5a43] text-[15px] font-semibold text-white transition-colors hover:bg-[#264b37] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2f5a43]">
                {c.cta}
              </PreviewCta>
              <p className="mt-3 text-center text-[12.5px] leading-snug text-[#5b6a60]">{c.secure}</p>
            </div>

            <div>
              <p className="text-[14px] font-semibold">{c.x("trialHow")}</p>
              <ul className="mt-4 space-y-3.5 text-[15px] leading-snug text-[#3b4a40]">
                {c.conditions.map((line) => (
                  <li key={line} className="flex gap-3">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#c4683f]" strokeWidth={2.5} />
                    {line}
                  </li>
                ))}
              </ul>
              <LegalLinks c={c} className="mt-8 text-[12px] text-[#8c9890]" />
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

const RENDERERS: Record<ExploreVariantId, (props: { c: Copy }) => ReactNode> = {
  1: StripeVariant,
  2: PaddleVariant,
  3: LinearVariant,
  4: EditorialVariant,
  5: SignatureVariant,
};

/** One proposal, full page, with the fixed switcher (hidden when embedded in the gallery). */
export function BillingExplorations({ variant, embed = false }: { variant: ExploreVariantId; embed?: boolean }) {
  const c = useCheckoutCopy();
  const Variant = RENDERERS[variant];
  return (
    <div data-explore-variant={variant} className={embed ? undefined : "max-lg:[&>div:first-child]:pb-20"}>
      <Variant c={c} />
      {!embed && (
        <nav
          aria-label={c.x("switcher")}
          className="fixed inset-x-0 bottom-3 z-50 mx-auto flex w-max max-w-[calc(100vw-24px)] items-center gap-1 rounded-full border border-black/10 bg-white/95 p-1 text-[12px] text-[#333] shadow-sm"
          style={SANS}
        >
          <Link to="/explorar/assinatura" className="rounded-full px-3 py-1.5 font-medium hover:bg-black/5">
            {c.x("gallery")}
          </Link>
          {EXPLORE_VARIANTS.map((v) => (
            <Link
              key={v.id}
              to="/explorar/assinatura"
              search={{ v: v.id }}
              aria-current={v.id === variant ? "page" : undefined}
              className={cn("rounded-full px-3 py-1.5 font-medium tabular-nums", v.id === variant ? "bg-[#1f2a23] text-white" : "hover:bg-black/5")}
            >
              <span aria-hidden className="sm:hidden">
                0{v.id}
              </span>
              <span className="sr-only sm:not-sr-only">
                <span className="hidden sm:inline">0{v.id} </span>
                {c.x(`names.${v.key}`)}
              </span>
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}

/** Scales a fixed 1366×768 iframe to the width of its box. */
function fitPreview(el: HTMLIFrameElement | null) {
  const box = el?.parentElement;
  if (!el || !box) return;
  const fit = () => el.style.setProperty("transform", `scale(${box.clientWidth / 1366})`);
  fit();
  const ro = new ResizeObserver(fit);
  ro.observe(box);
  return () => ro.disconnect();
}

/** Comparison page: the five proposals side by side as live, scaled previews. */
export function BillingExplorationsGallery() {
  const c = useCheckoutCopy();
  return (
    <div className="min-h-[100dvh] bg-[#f3f4f1] px-5 py-10 text-[#1f2a23] sm:px-8" style={SANS}>
      <div className="mx-auto max-w-[1280px]">
        <h1 className="text-[28px] font-bold tracking-tight" style={DISPLAY}>
          {c.x("galleryTitle")}
        </h1>
        <p className="mt-2 max-w-[60ch] text-[15px] text-[#56625a]">{c.x("galleryIntro")}</p>
        <ul className="mt-8 grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
          {EXPLORE_VARIANTS.map((v) => (
            <li key={v.id} className="overflow-hidden rounded-xl border border-black/10 bg-white">
              <Link to="/explorar/assinatura" search={{ v: v.id }} className="group block focus-visible:outline-2 focus-visible:outline-[#2f5a43]">
                <div className="relative aspect-[1366/768] overflow-hidden border-b border-black/10 bg-white">
                  <iframe
                    title={c.x(`names.${v.key}`)}
                    src={`/explorar/assinatura?v=${v.id}&embed=1`}
                    loading="lazy"
                    tabIndex={-1}
                    aria-hidden
                    className="pointer-events-none absolute left-0 top-0 h-[768px] w-[1366px] origin-top-left border-0"
                    ref={fitPreview}
                  />
                </div>
                <div className="p-4">
                  <p className="text-[15px] font-semibold">
                    <span className="tabular-nums text-[#8a948d]">0{v.id}</span> {c.x(`names.${v.key}`)}
                  </p>
                  <p className="mt-1 text-[13px] leading-snug text-[#56625a]">{c.x(`about.${v.key}`)}</p>
                  <p className="mt-3 text-[13px] font-semibold text-[#2f5a43] group-hover:underline">{c.x("open")} →</p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
