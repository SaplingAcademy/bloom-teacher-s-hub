import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { BloomMark } from "@/components/bloom/Logo";
import { useLanguage } from "@/hooks/use-language";
import { languageToLocale } from "@/lib/i18n";
import { schoolsWhatsAppUrl } from "@/lib/landing-contact";
import { cn } from "@/lib/utils";
import {
  BLOOM_PRO_MONTHLY_PRICE_CENTS,
  BLOOM_PRO_TRIAL_DAYS,
  NEW_SUBSCRIPTION_METHOD,
} from "@/lib/billing/pro-plan";
import { planSignupSearch } from "@/lib/billing/plan-choice";

const PRO_ITEMS = [0, 1, 2, 3, 4, 5, 6];
const ctaBase =
  "mt-8 inline-flex h-12 items-center justify-center gap-2 rounded-full px-6 text-[0.9375rem] font-semibold transition-[transform,background-color] duration-200 hover:-translate-y-px focus-visible:outline-none focus-visible:ring-2";

function formatCents(cents: number, locale: string) {
  return new Intl.NumberFormat(locale, { style: "currency", currency: "BRL" }).format(cents / 100);
}

/**
 * Light card: card-only Bloom Pro with the 4-day free trial. Price and trial length come from the
 * shared Bloom Pro constants. The button opens sign-up with the plan remembered as the allowlisted
 * `next=/assinatura?metodo=cartao` (plan-choice.ts); it never creates a checkout or grants anything.
 */
export function ProPlanCard() {
  const { t, lang } = useLanguage();
  const locale = languageToLocale(lang);
  const days = String(BLOOM_PRO_TRIAL_DAYS);

  return (
    <div className="flex h-full flex-col rounded-[1.75rem] border border-border bg-card p-8 text-foreground sm:p-10">
      <h3 className="font-display text-2xl font-bold">{t("landing.pricing.pro.name")}</h3>
      <p className="mt-2 text-[0.9375rem] text-foreground/65">{t("landing.pricing.pro.tagline")}</p>
      <p className="mt-3 text-[0.9375rem] font-semibold text-foreground">
        {t("landing.pricing.pro.limit")}
      </p>

      <p className="mt-6 inline-flex self-start rounded-full bg-primary/10 px-3 py-1 text-sm font-semibold text-primary">
        {t("landing.pricing.pro.trialBadge").replace("{days}", days)}
      </p>
      <p className="mt-4 font-display text-4xl font-bold tracking-tight">
        {formatCents(BLOOM_PRO_MONTHLY_PRICE_CENTS[NEW_SUBSCRIPTION_METHOD], locale)}
        <span className="text-base font-normal text-foreground/60">
          {t("landing.pricing.pro.perMonth")}
        </span>
      </p>
      <p className="mt-1 text-[0.9375rem] text-foreground/70">{t("landing.pricing.pro.inCard")}</p>
      <p className="mt-1 text-sm text-foreground/55">
        {t("landing.pricing.pro.trialNote").replace("{days}", days)}
      </p>

      <ul className="mt-8 flex-1 space-y-3.5">
        {PRO_ITEMS.map((i) => (
          <li key={i} className="flex gap-3 text-[0.9375rem] leading-snug">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="text-foreground/80">{t(`landing.pricing.pro.items.${i}`)}</span>
          </li>
        ))}
      </ul>

      <Link
        to="/auth"
        search={planSignupSearch(NEW_SUBSCRIPTION_METHOD) ?? { mode: "signup" }}
        className={cn(
          ctaBase,
          "bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-ring",
        )}
      >
        {t("landing.pricing.pro.cta").replace("{days}", days)}
      </Link>
    </div>
  );
}

/** Dark-green card: price on request; the button opens a prefilled WhatsApp conversation. */
export function SchoolsPlanCard() {
  const { t } = useLanguage();
  return (
    <div className="flex h-full flex-col rounded-[1.75rem] bg-sidebar p-8 text-sidebar-foreground sm:p-10">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-display text-2xl font-bold">{t("landing.pricing.schools.name")}</h3>
        <BloomMark className="h-7 w-7 text-sidebar-primary" />
      </div>
      <p className="mt-2 text-[0.9375rem] text-sidebar-foreground/70">
        {t("landing.pricing.schools.tagline")}
      </p>
      <p className="mt-8 font-display text-4xl font-bold tracking-tight text-sidebar-foreground">
        {t("landing.pricing.schools.price")}
      </p>
      <div className="mt-6 flex-1 space-y-3 text-[0.9375rem] leading-relaxed">
        <p className="text-sidebar-foreground/85">{t("landing.pricing.schools.description")}</p>
        <p className="text-sidebar-foreground/65">{t("landing.pricing.schools.contact")}</p>
      </div>
      <a
        href={schoolsWhatsAppUrl(t("landing.pricing.schools.whatsappMessage"))}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(
          ctaBase,
          "bg-[#F4EBE1] text-sidebar hover:bg-white focus-visible:ring-sidebar-primary",
        )}
      >
        {t("landing.pricing.schools.cta")}
        <span className="sr-only"> {t("landing.pricing.schools.newTab")}</span>
      </a>
    </div>
  );
}
