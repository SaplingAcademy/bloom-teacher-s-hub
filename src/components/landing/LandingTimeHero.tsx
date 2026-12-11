import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { useLanguage } from "@/hooks/use-language";
import { cn } from "@/lib/utils";
import {
  LANDING_DEFAULT_SELECTION,
  LANDING_TASKS,
  estimateWeeklyMinutes,
  splitDuration,
  type LandingTaskId,
} from "@/lib/landing-time-estimate";
import { magnetOffset, springStep } from "@/lib/landing-magnet";

/*
 * Approved landing hero ("Floresta com caixa"): full-bleed branch texture, headline + CTAs on the left,
 * a warm off-white box on the right where the teacher picks tasks and sees an illustrative weekly
 * estimate (10-student routine). The arch-pattern band is kept as HeroArcsBand for reuse elsewhere.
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

/* Task rows of the approved box (desktop): agenda & lessons · communication & money · students. */
const TASK_ROWS: readonly (readonly LandingTaskId[])[] = [
  ["schedule", "planning", "materials"],
  ["messages", "finance", "billing"],
  ["students", "progress"],
];

/* Decorative routine icons (same strokes as the approved preview). */
const ICON_PATHS = {
  calendar: <><path d="M8 2v4M16 2v4" /><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M3 10h18" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  money: <><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /><path d="M6 12h.01M18 12h.01" /></>,
  chart: <><path d="M3 3v18h18" /><path d="m7 15 4-4 3 3 5-6" /></>,
  message: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />,
} as const;

/*
 * Five leaf-shaped badges above and below the options, slightly tilted. `place` positions the anchor,
 * `tilt` is the approved static rotation; float clocks/phases differ per leaf so they never move in sync.
 */
const LEAVES: ReadonlyArray<{ icon: keyof typeof ICON_PATHS; place: string; tilt: string; float: [y: string, r: string, delay: string] }> = [
  { icon: "calendar", place: "left-[14%] top-[2px] h-[2.125rem] w-[2.125rem]", tilt: "-rotate-12", float: ["6.2s", "8.4s", "-1.3s"] },
  { icon: "clock", place: "left-[47%] -top-1 h-[1.875rem] w-[1.875rem]", tilt: "rotate-[8deg]", float: ["5.4s", "7.1s", "-3.8s"] },
  { icon: "money", place: "right-[13%] top-1 h-[2.125rem] w-[2.125rem]", tilt: "rotate-[14deg]", float: ["6.9s", "9.2s", "-2.4s"] },
  { icon: "chart", place: "bottom-0 left-[24%] h-[1.875rem] w-[1.875rem]", tilt: "rotate-[10deg]", float: ["5.8s", "7.8s", "-4.6s"] },
  { icon: "message", place: "bottom-[2px] right-[22%] h-[2.125rem] w-[2.125rem]", tilt: "-rotate-[10deg]", float: ["7.4s", "8.9s", "-0.7s"] },
];

/*
 * Magnetic hover for the decorative leaves. The proximity is read on the box (the leaves keep
 * pointer-events: none), positions are written straight to the anchor layer's transform inside
 * requestAnimationFrame (no React state per pointer move), and the float runs on an inner layer,
 * so the two effects never compete for the same transform. Off for touch and reduced motion.
 */
function useMagneticLeaves(boxRef: RefObject<HTMLDivElement | null>, leafRefs: RefObject<(HTMLSpanElement | null)[]>) {
  useEffect(() => {
    const box = boxRef.current;
    if (!box || typeof window === "undefined" || !window.matchMedia) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;

    const state = LEAVES.map(() => ({ x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0 }));
    let pointer: { x: number; y: number } | null = null;
    let raf = 0;

    const frame = () => {
      raf = 0;
      let moving = false;
      leafRefs.current.forEach((el, i) => {
        if (!el) return;
        const s = state[i];
        if (pointer) {
          // Resting centre = current box minus the offset we applied: the pull never accumulates.
          const r = el.getBoundingClientRect();
          const target = magnetOffset(pointer.x - (r.left + r.width / 2 - s.x), pointer.y - (r.top + r.height / 2 - s.y));
          s.tx = target.x;
          s.ty = target.y;
        } else {
          s.tx = 0;
          s.ty = 0;
        }
        [s.x, s.vx] = springStep(s.x, s.vx, s.tx);
        [s.y, s.vy] = springStep(s.y, s.vy, s.ty);
        const settled = Math.abs(s.x - s.tx) < 0.05 && Math.abs(s.y - s.ty) < 0.05 && Math.abs(s.vx) < 0.05 && Math.abs(s.vy) < 0.05;
        if (settled) {
          s.x = s.tx;
          s.y = s.ty;
          s.vx = s.vy = 0;
        } else moving = true;
        el.style.transform = s.x || s.y ? `translate3d(${s.x.toFixed(2)}px, ${s.y.toFixed(2)}px, 0)` : "";
      });
      if (moving) raf = requestAnimationFrame(frame);
    };
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      pointer = { x: e.clientX, y: e.clientY };
      kick();
    };
    const onLeave = () => {
      pointer = null;
      kick();
    };
    box.addEventListener("pointermove", onMove, { passive: true });
    box.addEventListener("pointerleave", onLeave);
    return () => {
      box.removeEventListener("pointermove", onMove);
      box.removeEventListener("pointerleave", onLeave);
      if (raf) cancelAnimationFrame(raf);
      leafRefs.current.forEach((el) => el && (el.style.transform = ""));
    };
  }, [boxRef, leafRefs]);
}
const TOTAL_CLASS = "whitespace-nowrap font-display text-[3.25rem] font-extrabold leading-none tracking-[-0.04em] text-[#2f4114] [font-variant-numeric:tabular-nums] lg:text-[3.75rem]";
const UNIT_CLASS = "mx-[0.08em] text-[0.42em] font-semibold tracking-normal text-[#5d7a1e]";

function TimeEstimateBox() {
  const { t } = useLanguage();
  const [selected, setSelected] = useState<Set<LandingTaskId>>(() => new Set(LANDING_DEFAULT_SELECTION));
  const total = estimateWeeklyMinutes(selected);
  const shown = useEasedNumber(total);
  const { hours, minutes } = splitDuration(shown);
  const [bump, setBump] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const leafRefs = useRef<(HTMLSpanElement | null)[]>([]);
  useMagneticLeaves(boxRef, leafRefs);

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
      ref={boxRef}
      aria-labelledby="landing-time-title"
      data-testid="landing-time-box"
      // overflow: clip (not hidden): the blobs extend past the edges, and a hidden-but-scrollable box would
      // be scrolled sideways by the browser when a tag takes focus. clip leaves no scroll area to move.
      className="relative flex flex-col overflow-hidden supports-[overflow:clip]:overflow-clip rounded-[26px] border border-white/50 px-3 pb-[1.125rem] pt-[1.375rem] text-[#24311a] shadow-[0_40px_80px_-36px_rgb(0_0_0/0.65),inset_0_2px_0_rgb(255_255_255/0.6)] [background:radial-gradient(120%_80%_at_100%_0%,#f1f0dc_0%,transparent_55%),radial-gradient(90%_70%_at_0%_100%,#eef0dc_0%,transparent_60%),#f8f5ec] lg:px-6 lg:pb-6 lg:pt-7"
    >
      <h2 id="landing-time-title" className="relative z-[1] m-0 text-center font-display text-[1.3125rem] font-bold tracking-[-0.01em]">
        {t("landing.hero.boxTitle")}
      </h2>

      <div className="relative mt-5 px-0 pb-[2.375rem] pt-10 lg:px-2.5 lg:pb-10 lg:pt-[2.625rem]">
        {/* Soft organic blobs */}
        <span aria-hidden="true" className="absolute -left-[38px] -top-2.5 z-0 h-[7.5rem] w-[9.375rem] rounded-[48%_52%_60%_40%/55%_45%_55%_45%] bg-[#e9edd3] opacity-80" />
        <span aria-hidden="true" className="absolute -bottom-3.5 -right-[46px] z-0 h-[8.125rem] w-[10.625rem] rounded-[60%_40%_45%_55%/50%_60%_40%_50%] bg-[#e9edd3] opacity-70" />
        {LEAVES.map((leaf, i) => (
          // Three layers: anchor (position + magnetic offset) › float › badge (approved tilt and look).
          <span
            key={leaf.icon}
            ref={(el) => {
              leafRefs.current[i] = el;
            }}
            aria-hidden="true"
            data-landing-leaf={leaf.icon}
            className={cn("pointer-events-none absolute z-0 block select-none will-change-transform", leaf.place)}
          >
            <span
              className="landing-float block h-full w-full"
              style={{ "--float-y": leaf.float[0], "--float-r": leaf.float[1], "--float-delay": leaf.float[2] } as CSSProperties}
            >
              <span className={cn("grid h-full w-full place-items-center rounded-[60%_40%_60%_40%/60%_40%_60%_40%] bg-[#dfe7c3] shadow-[0_6px_14px_-10px_rgb(47_65_20/0.6)]", leaf.tilt)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" className="h-[1.0625rem] w-[1.0625rem] text-[#2f4114]">
                  {ICON_PATHS[leaf.icon]}
                </svg>
              </span>
            </span>
          </span>
        ))}

        <div
          role="group"
          aria-label={t("landing.hero.tasksLabel")}
          className="relative z-[1] flex flex-row flex-wrap justify-center gap-x-1.5 gap-y-[7px] lg:flex-col lg:flex-nowrap lg:items-center lg:gap-2"
        >
          {TASK_ROWS.map((row, i) => (
            // Desktop: one fixed row per group (3 rows). Smaller screens: the tags flow together.
            <div key={i} className="contents lg:flex lg:flex-nowrap lg:justify-center lg:gap-1.5">
              {row.map((id) => {
                const on = selected.has(id);
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggle(id)}
                    className={cn(
                      "inline-flex h-[2.125rem] cursor-pointer items-center gap-[0.3125rem] whitespace-nowrap rounded-full border pl-2 pr-2.5 text-xs font-semibold transition-[background-color,color,border-color,box-shadow,transform] duration-200 ease-[cubic-bezier(.2,.8,.2,1)] hover:-translate-y-px active:scale-[.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[oklch(0.66_0.14_45)] focus-visible:ring-offset-2 focus-visible:ring-offset-[#f8f5ec] lg:h-9 lg:gap-1.5 lg:pl-[0.5625rem] lg:pr-[0.6875rem] lg:text-[0.7812rem]",
                      on
                        ? "border-[#2f4114] bg-[#2f4114] text-[#f4f7ea] shadow-[0_8px_18px_-10px_rgb(47_65_20/0.8)]"
                        : "border-[#e6e0d0] bg-[#fffdf7] text-[#24311a] shadow-[0_1px_2px_rgb(36_49_26/0.05)] hover:border-[#cfc7b2]",
                    )}
                  >
                    {/* Fixed marker on the left: selecting never changes the tag width */}
                    <span
                      aria-hidden="true"
                      className={cn(
                        "grid h-[0.8125rem] w-[0.8125rem] flex-none place-items-center rounded-full border-[1.5px] transition-colors duration-200 lg:h-[0.875rem] lg:w-[0.875rem]",
                        on ? "border-[oklch(0.66_0.14_45)] bg-[oklch(0.66_0.14_45)]" : "border-[#cfc7b2]",
                      )}
                    >
                      {on && (
                        <svg viewBox="0 0 12 12" fill="none" stroke="#fff" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-2 w-2">
                          <path d="M2.5 6.2 5 8.5l4.5-5" />
                        </svg>
                      )}
                    </span>
                    {t(`landing.hero.tasks.${id}`)}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <p className="relative z-[1] mt-[1.125rem] text-center text-[0.8125rem] text-[#6c7462]">{t("landing.hero.boxSubtitle")}</p>

      {/* Weekly estimate (editorial layout): short rule, centered label, big total | vertical rule | caption */}
      <div
        className="relative z-[1] mt-[1.125rem] grid grid-cols-1 items-end justify-items-center gap-x-4 gap-y-1.5 pt-[1.125rem] text-center before:absolute before:left-[30%] before:right-[30%] before:top-0 before:h-px before:bg-[#d6cdb8] before:content-[''] min-[361px]:grid-cols-[auto_1fr] min-[361px]:justify-items-stretch min-[361px]:text-left lg:gap-x-[22px]"
        aria-live="polite"
        aria-atomic="true"
      >
        <div className="text-[0.6875rem] font-bold uppercase tracking-[0.16em] text-[#6c7462] min-[361px]:col-span-2 min-[361px]:text-center">{t("landing.hero.estimateLabel")}</div>
        {/*
          The counter column reserves the width of its widest form ("0h00min", tabular digits) with an
          invisible sizer in the same grid cell, so the divider and caption never move as the value
          changes or animates (the bump is a transform and does not affect layout either).
        */}
        <div data-testid="landing-time-counter" className="grid">
          <div aria-hidden="true" className={cn(TOTAL_CLASS, "invisible col-start-1 row-start-1")}>
            0<small className={UNIT_CLASS}>h</small>00<small className={UNIT_CLASS}>min</small>
          </div>
          <div
            key={bump}
            data-testid="landing-time-total"
            className={cn(bump > 0 && "landing-bump", TOTAL_CLASS, "col-start-1 row-start-1")}
          >
            {hours !== null && (
              <>
                {hours}
                <small className={UNIT_CLASS}>h</small>
              </>
            )}
            {minutes}
            <small className={UNIT_CLASS}>min</small>
          </div>
        </div>
        <p
          data-testid="landing-time-tail"
          className="m-0 text-[0.8438rem] leading-[1.4] text-[#6c7462] min-[361px]:mb-[0.5625rem] min-[361px]:border-l min-[361px]:border-[#ddd5c2] min-[361px]:pl-3.5 lg:max-w-[10.625rem] lg:pl-[1.125rem]"
        >
          {total > 0 ? t("landing.hero.estimateTail") : t("landing.hero.estimateEmpty")}
        </p>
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

      <div className="mx-auto grid w-full max-w-[75rem] min-[2400px]:max-w-[82rem] grid-cols-1 items-center gap-[1.875rem] px-[0.875rem] pb-14 pt-24 sm:px-8 sm:pb-20 sm:pt-28 lg:grid-cols-2 lg:gap-10 lg:pb-[5.75rem] lg:pt-[5.75rem]">
        <div className="landing-rise">
          <h1 id="landing-hero-title" className="m-0 max-w-[35rem] text-balance font-display text-[2.75rem] font-bold leading-[0.98] tracking-[-0.035em] sm:text-[3.5rem] lg:text-[4.5rem]">
            {t("landing.hero.titleA")} <em className="not-italic text-[#c9dd6a]">{t("landing.hero.titleHighlight")}</em> {t("landing.hero.titleB")}
          </h1>
          <p className="mt-5 max-w-[30rem] text-base leading-[1.5] text-[rgb(238_242_228/0.78)] sm:text-lg">{t("landing.hero.subtitle")}</p>
          <div className="mt-10 flex flex-wrap items-center gap-x-5 gap-y-3.5">
            <a
              href="#planos"
              className="inline-flex h-[3.125rem] items-center rounded-full bg-[#f4f7ea] px-6 text-[0.9688rem] font-semibold text-[#2f4114] shadow-[0_12px_26px_-14px_rgb(0_0_0/0.6)] transition-transform duration-200 hover:-translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c9dd6a] focus-visible:ring-offset-2 focus-visible:ring-offset-[#2f4114]"
            >
              {t("landing.hero.ctaPrimary")}
            </a>
            <a
              href="#recursos"
              className="group inline-flex h-[3.125rem] items-center gap-2 rounded-full px-1.5 text-[0.9688rem] font-semibold text-[#eef2e4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c9dd6a]"
            >
              {t("landing.hero.ctaSecondary")}
              <span aria-hidden="true" className="transition-transform duration-200 group-hover:translate-x-[3px]">→</span>
            </a>
          </div>
        </div>

        <div className="landing-rise" style={{ "--rise-delay": "120ms" } as CSSProperties}>
          <TimeEstimateBox />
        </div>
      </div>
    </section>
  );
}

/**
 * Decorative band of the arch pattern (formerly closing the hero). Not rendered in the hero any more;
 * kept for reuse in another section.
 */
export function HeroArcsBand({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "h-20 bg-[url('/landing/hero-arcs.webp')] bg-[length:max(100%,1100px)_auto] bg-top bg-no-repeat [mask-image:linear-gradient(to_bottom,#000_40%,transparent)] sm:h-[6.875rem]",
        className,
      )}
    />
  );
}
