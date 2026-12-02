import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Link } from "@tanstack/react-router";
import { useLanguage } from "@/hooks/use-language";
import { cn } from "@/lib/utils";
import {
  LANDING_DEFAULT_SELECTION,
  LANDING_TASKS,
  estimateWeeklyMinutes,
  splitDuration,
  type LandingTaskId,
} from "@/lib/landing-time-estimate";

/*
 * Approved landing hero ("Floresta com caixa"): full-bleed branch texture, headline + CTAs on the left,
 * a warm off-white box on the right where the teacher picks tasks and sees an illustrative weekly
 * estimate (10-student routine), closed by a band of the arch pattern.
 */

const BRANCH = "#2f4114";
const LIGHT = "#eef2e4";

/** Counter that eases to the new value; jumps straight there when the visitor prefers reduced motion. */
function useEasedNumber(target: number, duration = 450) {
  const [value, setValue] = useState(target);
  const fromRef = useRef(target);
  useEffect(() => {
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const from = fromRef.current;
    if (reduce || from === target) {
      fromRef.current = target;
      setValue(target);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - p) ** 3;
      const next = Math.round(from + (target - from) * eased);
      fromRef.current = next;
      setValue(next);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);
  return value;
}

function TimeEstimateBox() {
  const { t } = useLanguage();
  const [selected, setSelected] = useState<Set<LandingTaskId>>(() => new Set(LANDING_DEFAULT_SELECTION));
  const total = estimateWeeklyMinutes(selected);
  const shown = useEasedNumber(total);
  const { hours, minutes } = splitDuration(shown);
  const [bump, setBump] = useState(0);

  const toggle = (id: LandingTaskId) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setBump((n) => n + 1);
  };

  return (
    <div
      aria-labelledby="landing-time-title"
      data-testid="landing-time-box"
      className="flex flex-col rounded-[26px] border border-white/50 bg-[#f8f5ec] px-[14px] pb-[18px] pt-5 text-[#24311a] shadow-[0_40px_80px_-36px_rgb(0_0_0/0.65),inset_0_2px_0_rgb(255_255_255/0.6)] sm:px-[26px] sm:pb-6 sm:pt-7 lg:min-h-[440px]"
    >
      <h2 id="landing-time-title" className="m-0 font-display text-[21px] font-bold tracking-[-0.01em]">
        {t("landing.hero.boxTitle")}
      </h2>
      <p className="mt-1.5 text-sm text-[#6c7462]">{t("landing.hero.boxSubtitle")}</p>

      <div role="group" aria-label={t("landing.hero.tasksLabel")} className="mb-6 mt-5 flex flex-wrap gap-1.5 sm:gap-2">
        {LANDING_TASKS.map((task) => {
          const on = selected.has(task.id);
          return (
            <button
              key={task.id}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(task.id)}
              className={cn(
                "inline-flex h-9 cursor-pointer items-center gap-[5px] rounded-full border px-[11px] text-[12.5px] font-semibold transition-[background-color,color,border-color,box-shadow,transform] duration-200 ease-[cubic-bezier(.2,.8,.2,1)] hover:-translate-y-px active:scale-[.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[oklch(0.66_0.14_45)] focus-visible:ring-offset-2 focus-visible:ring-offset-[#f8f5ec] sm:h-[38px] sm:gap-[7px] sm:px-[15px] sm:text-[13.5px]",
                on
                  ? "border-[#2f4114] bg-[#2f4114] text-[#f4f7ea] shadow-[0_8px_18px_-10px_rgb(47_65_20/0.8)]"
                  : "border-[#e6e0d0] bg-[#fffdf7] text-[#24311a] shadow-[0_1px_2px_rgb(36_49_26/0.05)] hover:border-[#cfc7b2]",
              )}
            >
              {t(`landing.hero.tasks.${task.id}`)}
              {on && <span aria-hidden="true" className="font-extrabold text-[oklch(0.66_0.14_45)]">✓</span>}
            </button>
          );
        })}
      </div>

      <div className="mt-auto border-t border-[#e6e0d0] pt-[22px]" aria-live="polite" aria-atomic="true">
        <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#6c7462]">{t("landing.hero.estimateLabel")}</div>
        <div
          key={bump}
          data-testid="landing-time-total"
          className={cn(bump > 0 && "landing-bump", "mt-1.5 font-display text-[54px] font-extrabold leading-none tracking-[-0.04em] text-[#2f4114] [font-variant-numeric:tabular-nums] sm:text-[64px]")}
        >
          {hours !== null && (
            <>
              {hours}
              <small className="mx-[0.08em] text-[0.42em] font-semibold tracking-normal text-[#5d7a1e]">h</small>
            </>
          )}
          {minutes !== null && (
            <>
              {minutes}
              <small className="mx-[0.08em] text-[0.42em] font-semibold tracking-normal text-[#5d7a1e]">min</small>
            </>
          )}
        </div>
        <p className="mt-1.5 text-[13.5px] text-[#6c7462]">{total > 0 ? t("landing.hero.estimateTail") : t("landing.hero.estimateEmpty")}</p>
        <p className="mt-2 text-[11.5px] leading-snug text-[#8a8f80]">{t("landing.hero.estimateNote")}</p>
      </div>
    </div>
  );
}

export function LandingTimeHero() {
  const { t } = useLanguage();
  return (
    <section id="topo" aria-labelledby="landing-hero-title" className="relative isolate overflow-hidden" style={{ backgroundColor: BRANCH, color: LIGHT }}>
      {/* Branch texture over the whole section, darkened so the light text keeps its contrast */}
      <div aria-hidden="true" className="absolute inset-0 -z-10 bg-[url('/landing/hero-branches.webp')] bg-cover bg-center bg-no-repeat opacity-55" />
      <div aria-hidden="true" className="absolute inset-0 -z-10 bg-[radial-gradient(80%_90%_at_30%_45%,rgb(47_65_20/0.2),rgb(30_42_13/0.9))]" />

      <div className="mx-auto grid w-full max-w-[1200px] grid-cols-1 items-center gap-[30px] px-[14px] pt-24 sm:px-8 sm:pt-28 lg:min-h-[678px] lg:grid-cols-[1.1fr_0.9fr] lg:gap-12 lg:pt-[118px]">
        <div className="landing-rise">
          <h1 id="landing-hero-title" className="m-0 text-balance font-display text-[40px] font-bold leading-[1.02] tracking-[-0.03em] sm:text-[52px] lg:text-[62px]">
            {t("landing.hero.titleA")} <em className="not-italic text-[#c9dd6a]">{t("landing.hero.titleHighlight")}</em>
          </h1>
          <p className="mt-5 max-w-[480px] text-base leading-[1.5] text-[rgb(238_242_228/0.78)] sm:text-lg">{t("landing.hero.subtitle")}</p>
          <div className="mt-8 flex flex-wrap items-center gap-x-[18px] gap-y-3.5">
            <Link
              to="/auth"
              className="inline-flex h-[50px] items-center rounded-full bg-[#f4f7ea] px-6 text-[15.5px] font-semibold text-[#2f4114] shadow-[0_12px_26px_-14px_rgb(0_0_0/0.6)] transition-transform duration-200 hover:-translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c9dd6a] focus-visible:ring-offset-2 focus-visible:ring-offset-[#2f4114]"
            >
              {t("landing.hero.ctaPrimary")}
            </Link>
            <a
              href="#demonstracao"
              className="group inline-flex h-[50px] items-center gap-2 rounded-full px-1.5 text-[15.5px] font-semibold text-[#eef2e4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c9dd6a]"
            >
              {t("landing.hero.ctaSecondary")}
              <span aria-hidden="true" className="transition-transform duration-200 group-hover:translate-x-[3px]">→</span>
            </a>
          </div>
          <p className="mt-[18px] text-[13px] text-[rgb(238_242_228/0.6)]">{t("landing.hero.note")}</p>
        </div>

        <div className="landing-rise" style={{ "--rise-delay": "120ms" } as CSSProperties}>
          <TimeEstimateBox />
        </div>
      </div>

      {/* Arch pattern band closing the section */}
      <div
        aria-hidden="true"
        className="mt-9 h-20 bg-[url('/landing/hero-arcs.webp')] bg-[length:max(100%,1100px)_auto] bg-top bg-no-repeat [mask-image:linear-gradient(to_bottom,#000_40%,transparent)] sm:mt-12 sm:h-[110px]"
      />
    </section>
  );
}
