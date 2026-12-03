/*
 * Landing problem section: scroll-driven card stack (approved prototype).
 *
 * The section's track scrolls while its stage stays sticky with the title visible. One stack position,
 * derived from the scroll (problem-stack.ts), drives the cards (the front one lifts away while the next
 * rises from behind) and the corner illustrations of each problem (in from / out to the edges).
 * Positions are written to the DOM inside requestAnimationFrame; React state only changes when the
 * front card does. Reduced motion: the five cards as a static list (CSS), no listeners.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLanguage } from "@/hooks/use-language";
import { cn } from "@/lib/utils";
import {
  problemStackActive,
  problemStackCardPose,
  problemStackDecoBox,
  problemStackDecoEntering,
  problemStackDecoPose,
  problemStackGoal,
  problemStackSnap,
  PROBLEM_STACK_SNAP_DELAY,
  problemStackRestY,
  problemStackEase,
  problemStackTarget,
  PROBLEM_STACK_MOBILE_MAX,
} from "@/lib/problem-stack";
import { PROBLEM_ART } from "@/components/landing/ProblemArt";
import { PROBLEM_STACK_DECOS } from "@/components/landing/ProblemStackArt";

const N = PROBLEM_ART.length;
const pad = (n: number) => String(n).padStart(2, "0");
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function ProblemStack() {
  const { t } = useLanguage();
  const [active, setActive] = useState(0);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<(HTMLElement | null)[]>([]);
  const decoRefs = useRef<(HTMLDivElement | null)[][]>(PROBLEM_STACK_DECOS.map(() => []));
  const title = t("landing.problem.title");

  useIsoLayoutEffect(() => {
    const track = trackRef.current;
    const stage = stageRef.current;
    if (!track || !stage || typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    let W = 0;
    let H = 0;
    let mobile = false;
    let pos = 0;
    let raf = 0;
    let lastFrame = 0;
    let shown = -1;
    // visual snap: nearest problem held after scrolling stops (see problemStackGoal)
    let snapped: number | null = null;
    let direction = 0;
    let lastY = window.scrollY;
    let idle: ReturnType<typeof setTimeout> | undefined;
    // per problem: are its corner illustrations entering (slide + fade) or leaving (fade in place)?
    const entering = PROBLEM_STACK_DECOS.map(() => true);

    const layout = () => {
      W = stage.clientWidth;
      H = stage.clientHeight;
      mobile = W <= PROBLEM_STACK_MOBILE_MAX;
      PROBLEM_STACK_DECOS.forEach((scene, k) =>
        scene.forEach((deco, j) => {
          const el = decoRefs.current[k][j];
          if (!el) return;
          const box = problemStackDecoBox(deco, W, H);
          el.style.left = `${box.left}%`;
          el.style.top = `${box.top}%`;
          el.style.width = `${box.width}px`;
        }),
      );
    };
    const target = () => {
      const span = track.offsetHeight - stage.offsetHeight;
      return problemStackTarget(span > 0 ? -track.getBoundingClientRect().top / span : 0, N);
    };
    const goal = () => {
      const next = problemStackGoal(target(), snapped, direction);
      snapped = next.snapped;
      return next.goal;
    };
    const paint = () => {
      cardRefs.current.forEach((el, i) => {
        if (!el) return;
        const c = problemStackCardPose(i, pos, H, mobile);
        el.style.transform = `translate3d(0, ${c.y.toFixed(1)}px, 0) scale(${c.scale.toFixed(3)})`;
        el.style.opacity = c.opacity.toFixed(3);
        el.style.zIndex = String(c.z);
        el.style.visibility = c.opacity < 0.01 ? "hidden" : "visible";
      });
      PROBLEM_STACK_DECOS.forEach((scene, k) => {
        entering[k] = problemStackDecoEntering(k, pos, entering[k]);
        scene.forEach((deco, j) => {
          const el = decoRefs.current[k][j];
          if (!el) return;
          const d = problemStackDecoPose(k, pos, deco, W, H, entering[k]);
          el.style.transform = `translate3d(${d.x.toFixed(1)}px, ${d.y.toFixed(1)}px, 0)`;
          el.style.opacity = d.opacity.toFixed(3);
        });
      });
      const now = problemStackActive(pos, N);
      if (now !== shown) {
        shown = now;
        setActive(now);
      }
    };
    const frame = (now: number) => {
      raf = 0;
      const g = goal();
      // first frame after a pause counts as one 60 Hz frame
      const dt = lastFrame ? now - lastFrame : 1000 / 60;
      pos = problemStackEase(pos, g, N, dt);
      paint();
      if (pos !== g) {
        lastFrame = now;
        raf = requestAnimationFrame(frame);
      } else lastFrame = 0;
    };
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };
    const onScroll = () => {
      const y = window.scrollY;
      if (y !== lastY) direction = Math.sign(y - lastY);
      lastY = y;
      kick();
      clearTimeout(idle);
      idle = setTimeout(() => {
        // scrolling stopped mid-transition: settle on the nearest problem (the snap's own direction
        // counts until the next scroll, so a backwards settle is not released at once)
        if (snapped === null) {
          const t = target();
          snapped = problemStackSnap(t);
          if (snapped !== null) direction = Math.sign(snapped - t);
        }
        kick();
      }, PROBLEM_STACK_SNAP_DELAY);
    };

    layout();
    pos = target(); // arriving mid-section (reload, anchor) starts in place
    paint();
    stage.classList.add("is-ready");
    const ro =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            layout();
            paint();
          });
    ro?.observe(stage);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      clearTimeout(idle);
      ro?.disconnect();
      if (raf) cancelAnimationFrame(raf);
      stage.classList.remove("is-ready");
    };
  }, []);

  // Dots scroll the page to that problem's resting point (never hijack the scroll).
  const goTo = (i: number) => {
    const track = trackRef.current;
    const stage = stageRef.current;
    if (!track || !stage) return;
    const top = problemStackRestY(
      i,
      N,
      track.getBoundingClientRect().top + window.scrollY,
      track.offsetHeight,
      stage.offsetHeight,
    );
    window.scrollTo({
      top,
      behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  };

  const card = (i: number, live: boolean) => {
    const Art = PROBLEM_ART[i];
    return (
      <article
        key={i}
        ref={
          live
            ? (el) => {
                cardRefs.current[i] = el;
              }
            : undefined
        }
        className="ps-card"
        data-problem={live ? i : undefined}
        aria-hidden={live ? i !== active : undefined}
      >
        <div>
          <div className="ps-num">
            {pad(i + 1)}
            <i />
            <span>{pad(N)}</span>
          </div>
          <h3>{t(`landing.problem.items.${i}.title`)}</h3>
          <p>{t(`landing.problem.items.${i}.text`)}</p>
        </div>
        <div className="ps-art" aria-hidden="true">
          <Art />
        </div>
      </article>
    );
  };

  return (
    // id "desafios": stable anchor for the menu. The section top is where the stage sticks with the
    // first card, and the title sits below the header's height, so it lands clear of the smart header.
    <section id="desafios" aria-labelledby="problema-titulo" className="ps">
      <div ref={trackRef} className="ps-track" data-testid="problem-stack-track">
        <div ref={stageRef} className="ps-stage">
          <div aria-hidden="true">
            {PROBLEM_STACK_DECOS.map((scene, k) =>
              scene.map((deco, j) => (
                <div
                  key={`${k}-${j}`}
                  ref={(el) => {
                    decoRefs.current[k][j] = el;
                  }}
                  className={cn("ps-deco", !deco.mobile && "is-desktop-only")}
                  data-problem={k}
                >
                  {deco.art}
                </div>
              )),
            )}
          </div>
          <div className="ps-head">
            <h2 id="problema-titulo">{title}</h2>
          </div>
          <div className="ps-deck" aria-live="polite">
            {Array.from({ length: N }, (_, i) => card(i, true))}
          </div>
          <nav className="ps-dots" aria-label={t("landing.problem.navLabel")}>
            {Array.from({ length: N }, (_, i) => (
              <button
                key={i}
                type="button"
                className={cn("ps-dot", i === active && "is-active")}
                aria-current={i === active ? "step" : undefined}
                aria-label={t("landing.problem.stepLabel")
                  .replace("{n}", pad(i + 1))
                  .replace("{total}", pad(N))
                  .replace("{title}", t(`landing.problem.items.${i}.title`))}
                onClick={() => goTo(i)}
              />
            ))}
          </nav>
        </div>
      </div>
      {/* Reduced motion: shown instead of the stack (CSS) */}
      <div className="ps-static">
        <h2>{title}</h2>
        <ol>
          {Array.from({ length: N }, (_, i) => (
            <li key={i}>{card(i, false)}</li>
          ))}
        </ol>
      </div>
    </section>
  );
}
