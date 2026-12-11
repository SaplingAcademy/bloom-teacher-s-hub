import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  Menu,
  Plus,
} from "lucide-react";
import { BloomMark } from "@/components/bloom/Logo";
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useLanguage } from "@/hooks/use-language";
import { cn } from "@/lib/utils";
import { ProblemStack } from "@/components/landing/ProblemStack";
import { initialSmartHeader, stepSmartHeader } from "@/lib/smart-header";
import { AttentionBoard } from "@/components/landing/AttentionBoard";
import { AudienceMosaic } from "@/components/landing/AudienceMosaic";
import { FeatureWheel } from "@/components/landing/FeatureWheel";
import { LandingTimeHero } from "@/components/landing/LandingTimeHero";
import { ProPlanCard, SchoolsPlanCard } from "@/components/landing/PricingPlans";

/* ────────────────────────────────────────────────────────────────────────────
 * Public landing page. Every string comes from the landing dictionary through t();
 * every product image is a real Bloom screen rendered with demo data (no real people).
 * ──────────────────────────────────────────────────────────────────────────── */

const SECTIONS = [
  { id: "recursos", key: "features" },
  { id: "para-quem", key: "audience" },
  { id: "planos", key: "pricing" },
  { id: "duvidas", key: "faq" },
] as const;
/** Main menu (desktop and mobile): the problem section first, then the sections above (the footer keeps SECTIONS). */
const MENU = [{ id: "desafios", key: "problem" }, ...SECTIONS] as const;


const container = "mx-auto w-full max-w-[75rem] px-5 sm:px-8 min-[2400px]:max-w-[82rem]";
const btnPrimary =
  "inline-flex h-12 items-center justify-center gap-2 rounded-full bg-primary px-6 text-[0.9375rem] font-semibold text-primary-foreground shadow-[0_8px_20px_-10px_oklch(0.5_0.09_150/0.7)] transition-[transform,background-color] duration-200 hover:-translate-y-px hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
const eyebrowCls = "text-[0.8125rem] font-semibold uppercase tracking-[0.16em] text-accent";
const h2Cls = "font-display text-[2.15rem] font-bold leading-[1.06] tracking-[-0.025em] text-foreground sm:text-5xl";

function Reveal({ children, className, delay = 0, as: Tag = "div" }: { children: ReactNode; className?: string; delay?: number; as?: "div" | "li" | "section" }) {
  const ref = useRef<HTMLElement | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <Tag
      ref={ref as never}
      className={cn("landing-reveal", visible && "is-visible", className)}
      style={{ "--reveal-delay": `${delay}ms` } as CSSProperties}
    >
      {children}
    </Tag>
  );
}

function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <p className={cn(eyebrowCls, "flex items-center gap-3")}>
      <span aria-hidden="true" className="h-px w-8 bg-accent/70" />
      {children}
    </p>
  );
}

function Wordmark({ light = false }: { light?: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <BloomMark className={cn("h-8 w-8", light ? "text-sidebar-foreground" : "text-primary")} />
      <span className={cn("font-display text-xl font-bold tracking-tight", light ? "text-sidebar-foreground" : "text-foreground")}>Bloom</span>
    </span>
  );
}

/* ── Header ─────────────────────────────────────────────────────────────── */
function Header() {
  const { t } = useLanguage();
  const [scrolled, setScrolled] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const headerRef = useRef<HTMLElement | null>(null);
  const menuOpenRef = useRef(false);
  menuOpenRef.current = menuOpen;
  useEffect(() => {
    // Smart sticky header: scroll position is read in a passive listener and coalesced per animation
    // frame; React state only changes when "scrolled" or "hidden" actually flips.
    const header = headerRef.current;
    let state = initialSmartHeader(window.scrollY);
    let raf = 0;
    let pointerInside = false;
    let keyboardFocusInside = false;
    const locked = () => menuOpenRef.current || pointerInside || keyboardFocusInside;
    const update = () => {
      raf = 0;
      const y = Math.max(0, window.scrollY);
      state = stepSmartHeader(state, y, locked());
      setScrolled(y > 8);
      setHidden(state.hidden);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    // Only real mouse movement over the header counts as using it. pointerenter alone also fires when
    // the header slides back under a resting cursor (or a phone's last tap point), which would lock it.
    const onPointerMove = (e: PointerEvent) => {
      pointerInside = e.pointerType === "mouse";
    };
    const onPointerLeave = () => {
      pointerInside = false;
    };
    // Keyboard focus (not a mouse click on a link) keeps the header open while it is being used.
    const onFocusIn = (e: FocusEvent) => {
      keyboardFocusInside = (e.target as Element | null)?.matches?.(":focus-visible") ?? false;
    };
    const onFocusOut = (e: FocusEvent) => {
      if (!header?.contains(e.relatedTarget as Node | null)) keyboardFocusInside = false;
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    header?.addEventListener("pointermove", onPointerMove, { passive: true });
    header?.addEventListener("pointerleave", onPointerLeave);
    header?.addEventListener("focusin", onFocusIn);
    header?.addEventListener("focusout", onFocusOut);
    return () => {
      window.removeEventListener("scroll", onScroll);
      header?.removeEventListener("pointermove", onPointerMove);
      header?.removeEventListener("pointerleave", onPointerLeave);
      header?.removeEventListener("focusin", onFocusIn);
      header?.removeEventListener("focusout", onFocusOut);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);
  // The mobile menu is open: never hide the header behind it.
  const isHidden = hidden && !menuOpen;
  // At the top the header floats over the dark branch hero: light logo, links and buttons.
  const onDark = !scrolled;
  return (
    <header
      ref={headerRef}
      // Hidden: slides up out of view (translate only, the page never moves) and becomes inert, so its
      // links leave the tab order. Reduced motion: same behavior, no slide.
      inert={isHidden || undefined}
      data-hidden={isHidden || undefined}
      className={cn(
        // Tailwind v4 translate-* utilities set the CSS `translate` property (not `transform`), so that is
        // the property that must transition for the slide to animate.
        "fixed inset-x-0 top-0 z-40 transition-[translate,background-color,border-color,backdrop-filter] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-[translate] motion-reduce:transition-none",
        scrolled ? "border-b border-border/70 bg-background/85 backdrop-blur-md" : "border-b border-transparent bg-transparent",
        isHidden ? "-translate-y-full" : "translate-y-0",
      )}
      data-on-dark={onDark || undefined}
    >
      <div className={cn(container, "flex h-16 items-center justify-between gap-6 lg:h-[4.5rem]")}>
        <a href="#topo" aria-label={t("landing.nav.home")} className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <Wordmark light={onDark} />
        </a>
        <nav aria-label={t("landing.nav.label")} className="hidden lg:block">
          <ul className="flex items-center gap-8">
            {MENU.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`} className={cn("text-[0.9375rem] font-medium transition-colors focus-visible:outline-none", onDark ? "text-[rgb(238_242_228/0.72)] hover:text-[#eef2e4] focus-visible:text-[#eef2e4]" : "text-foreground/70 hover:text-foreground focus-visible:text-foreground")}>
                  {t(`landing.nav.${s.key}`)}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="hidden items-center gap-2 lg:flex">
          <Link to="/auth" search={{ mode: "login" }} className={cn("inline-flex h-10 items-center rounded-full px-4 text-[0.9375rem] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", onDark ? "text-[#eef2e4] hover:bg-white/10" : "text-foreground hover:bg-secondary")}>
            {t("landing.nav.signIn")}
          </Link>
          <a href="#planos" className={onDark ? "inline-flex h-10 items-center justify-center rounded-full bg-[#f4f7ea] px-5 text-sm font-semibold text-[#2f4114] shadow-[0_12px_26px_-14px_rgb(0_0_0/0.6)] transition-transform duration-200 hover:-translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c9dd6a]" : cn(btnPrimary, "h-10 px-5 text-sm")}>
            {t("landing.nav.start")}
          </a>
        </div>
        <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
          <SheetTrigger asChild>
            <button
              type="button"
              aria-label={t("landing.nav.openMenu")}
              className={cn("grid h-11 w-11 place-items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden", onDark ? "text-[#eef2e4] hover:bg-white/10" : "text-foreground hover:bg-secondary")}
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
          </SheetTrigger>
          <SheetContent side="right" className="landing-type flex w-[86vw] max-w-sm flex-col bg-background p-6">
            <SheetHeader className="text-left">
              <SheetTitle className="sr-only">{t("landing.nav.menuTitle")}</SheetTitle>
              <Wordmark />
            </SheetHeader>
            <nav aria-label={t("landing.nav.label")} className="mt-8 flex-1">
              <ul className="space-y-1">
                {MENU.map((s) => (
                  <li key={s.id}>
                    <SheetClose asChild>
                      <a href={`#${s.id}`} className="block rounded-xl px-3 py-3 font-display text-2xl font-semibold text-foreground transition-colors hover:bg-secondary">
                        {t(`landing.nav.${s.key}`)}
                      </a>
                    </SheetClose>
                  </li>
                ))}
              </ul>
            </nav>
            <div className="grid gap-3">
              <SheetClose asChild>
                <a href="#planos" className={cn(btnPrimary, "w-full")}>{t("landing.nav.start")}</a>
              </SheetClose>
              <Link to="/auth" search={{ mode: "login" }} className="inline-flex h-12 items-center justify-center rounded-full border border-border text-[0.9375rem] font-semibold text-foreground hover:bg-secondary">
                {t("landing.nav.signIn")}
              </Link>
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </header>
  );
}

/* ── Problem ──────────────────────────────────────────────────────────────
   Scroll-driven card stack (approved prototype): see ProblemStack.tsx. */
function Problem() {
  return <ProblemStack />;
}

/* ── Features ─────────────────────────────────────────────────────────────
   Scroll-driven feature wheel (approved v2): see FeatureWheel.tsx. */
function Features() {
  return <FeatureWheel />;
}

/* ── Benefits ───────────────────────────────────────────────────────────── */
function Benefits() {
  const { t } = useLanguage();
  return (
    <section aria-labelledby="beneficios-titulo" className="py-24 sm:py-32">
      <div className={container}>
        <Reveal className="max-w-2xl">
          <Eyebrow>{t("landing.benefits.eyebrow")}</Eyebrow>
          <h2 id="beneficios-titulo" className={cn(h2Cls, "mt-6")}>
            <span className="block">{t("landing.benefits.titleA")}</span>
            <span className="block text-foreground/45">{t("landing.benefits.titleB")}</span>
          </h2>
        </Reveal>
        <div className="mt-16 grid gap-x-16 gap-y-14 sm:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <Reveal key={i} delay={(i % 2) * 100} className={cn(i % 2 === 1 && "sm:translate-y-16")}>
              <div className="border-t-2 border-primary pt-7">
                <p className="font-display text-[1.7rem] font-semibold leading-tight tracking-[-0.02em] text-foreground sm:text-[2rem]">{t(`landing.benefits.items.${i}.title`)}</p>
                <p className="mt-4 max-w-md text-[1.0625rem] leading-relaxed text-foreground/65">{t(`landing.benefits.items.${i}.text`)}</p>
              </div>
            </Reveal>
          ))}
        </div>
        <div className="hidden h-16 sm:block" />
      </div>
    </section>
  );
}

/* ── Pricing: Bloom Pro (prices from src/lib/billing/pro-plan.ts) and Bloom Escolas (on request) ── */
function Pricing() {
  const { t } = useLanguage();
  return (
    <section id="planos" aria-labelledby="planos-titulo" className="landing-anchor py-24 [--anchor-pad:6rem] sm:py-32 sm:[--anchor-pad:8rem]">
      <div className={container}>
        <Reveal className="mx-auto max-w-2xl text-center">
          <p className={cn(eyebrowCls)}>{t("landing.pricing.eyebrow")}</p>
          <h2 id="planos-titulo" className={cn(h2Cls, "mt-6")}>
            <span className="block">{t("landing.pricing.titleA")}</span>
            <span className="block text-primary">{t("landing.pricing.titleB")}</span>
          </h2>
          <p className="mx-auto mt-6 max-w-xl text-lg leading-relaxed text-foreground/70">{t("landing.pricing.lead")}</p>
        </Reveal>
        <div className="mx-auto mt-14 grid max-w-4xl gap-6 md:grid-cols-2">
          <Reveal className="h-full"><ProPlanCard /></Reveal>
          <Reveal className="h-full" delay={100}><SchoolsPlanCard /></Reveal>
        </div>
      </div>
    </section>
  );
}

/* ── FAQ (native disclosure: keyboard and screen-reader friendly, no dependency) ── */
function Faq() {
  const { t } = useLanguage();
  return (
    <section id="duvidas" aria-labelledby="duvidas-titulo" className="landing-anchor border-t border-border py-24 [--anchor-pad:6rem] sm:py-32 sm:[--anchor-pad:8rem]">
      <div className={cn(container, "grid gap-12 lg:grid-cols-12")}>
        <Reveal className="lg:col-span-4">
          <Eyebrow>{t("landing.faq.eyebrow")}</Eyebrow>
          <h2 id="duvidas-titulo" className={cn(h2Cls, "mt-6")}>{t("landing.faq.title")}</h2>
        </Reveal>
        <Reveal delay={80} className="lg:col-span-7 lg:col-start-6">
          <div className="border-t border-border">
            {[0, 1, 2, 3, 4, 5, 6].map((i) => (
              <details key={i} className="group border-b border-border">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-6 font-display text-lg font-semibold text-foreground marker:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-xl [&::-webkit-details-marker]:hidden">
                  {t(`landing.faq.items.${i}.q`)}
                  <Plus className="h-5 w-5 shrink-0 text-primary transition-transform duration-300 group-open:rotate-45" aria-hidden="true" />
                </summary>
                <p className="-mt-1 pb-6 pr-10 text-[1.0625rem] leading-relaxed text-foreground/70">{t(`landing.faq.items.${i}.a`)}</p>
              </details>
            ))}
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* ── Footer ─────────────────────────────────────────────────────────────── */
/** Bloom's company registration number (CNPJ), shown discreetly at the bottom of the footer. */
export const BLOOM_CNPJ = "58.651.939/0001-04";

export function Footer() {
  const { t } = useLanguage();
  return (
    <footer className="border-t border-border py-16">
      <div className={cn(container, "grid gap-12 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]")}>
        <div className="max-w-sm">
          <Wordmark />
          <p className="mt-4 text-[0.9375rem] leading-relaxed text-foreground/65">{t("landing.footer.description")}</p>
          <p className="mt-4 text-[0.9375rem] leading-relaxed text-foreground/65">
            {t("landing.footer.contact")}:{" "}
            <a
              href="https://wa.me/5543984161384"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-foreground/80 underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
            >
              WhatsApp (43) 98416-1384
            </a>
          </p>
        </div>
        <div>
          <p className="text-sm font-semibold text-foreground">{t("landing.footer.product")}</p>
          <ul className="mt-4 space-y-3">
            {SECTIONS.map((s) => (
              <li key={s.id}><a href={`#${s.id}`} className="text-[0.9375rem] text-foreground/65 transition-colors hover:text-foreground">{t(`landing.nav.${s.key}`)}</a></li>
            ))}
          </ul>
        </div>
        <div>
          <p className="text-sm font-semibold text-foreground">{t("landing.footer.account")}</p>
          <ul className="mt-4 space-y-3">
            <li><Link to="/auth" search={{ mode: "login" }} className="text-[0.9375rem] text-foreground/65 transition-colors hover:text-foreground">{t("landing.footer.signIn")}</Link></li>
            <li><Link to="/auth" search={{ mode: "signup" }} className="text-[0.9375rem] text-foreground/65 transition-colors hover:text-foreground">{t("landing.footer.createAccount")}</Link></li>
          </ul>
        </div>
      </div>
      <div className={cn(container, "mt-14 flex flex-col gap-2 border-t border-border pt-6 sm:flex-row sm:items-center sm:justify-between sm:gap-6")}>
        <p className="text-sm text-foreground/55">© {new Date().getFullYear()} Bloom. {t("landing.footer.rights")}</p>
        <p data-testid="footer-cnpj" className="text-xs text-foreground/45">
          {t("landing.footer.taxId")} {BLOOM_CNPJ}
        </p>
      </div>
    </footer>
  );
}

export function LandingPage() {
  // Reveal animations hide content only after mount (SSR HTML stays fully visible); smooth anchor
  // scrolling only while this page is mounted and when the visitor allows motion.
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("landing-motion");
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const previous = root.style.scrollBehavior;
    if (!reduce) root.style.scrollBehavior = "smooth";
    return () => {
      root.classList.remove("landing-motion");
      root.style.scrollBehavior = previous;
    };
  }, []);

  return (
    <div className="landing-type min-h-screen bg-background font-sans text-foreground antialiased">
      <Header />
      <main>
        <LandingTimeHero />
        {/* Narrative: the teacher's pain, then Bloom's answer (the feature wheel), then the rest. */}
        <Problem />
        <Features />
        <AttentionBoard />
        <Benefits />
        <AudienceMosaic />
        <Pricing />
        <Faq />
      </main>
      <Footer />
    </div>
  );
}
