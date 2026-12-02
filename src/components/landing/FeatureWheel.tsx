/*
 * Landing "Recursos" section: scroll-driven feature wheel (approved v2 prototype).
 *
 * The section's track scrolls while its stage stays sticky. One wheel position, derived from the
 * scroll (feature-wheel.ts), drives everything: item positions along the circle (always upright),
 * their size and fade, the rings' rotation and which text panel is shown. Positions are written to
 * the DOM inside requestAnimationFrame; React state only changes when the highlighted feature does.
 * Reduced motion: the ten features as a static list (CSS), no listeners.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLanguage } from "@/hooks/use-language";
import { cn } from "@/lib/utils";
import {
  featureWheelActive,
  featureWheelGoal,
  featureWheelSnap,
  FEATURE_WHEEL_SNAP_DELAY,
  featureWheelItemPose,
  featureWheelLayout,
  featureWheelRestY,
  featureWheelSpring,
  featureWheelTarget,
  type FeatureWheelLayout,
} from "@/lib/feature-wheel";
import { FEATURE_WHEEL_ART } from "@/components/landing/FeatureWheelArt";

/** Features per group in `landing.features.groups`: day to day · to grow · community. */
const GROUP_SIZES = [5, 2, 3] as const;
const FEATURES = GROUP_SIZES.flatMap((size, g) =>
  Array.from({ length: size }, (_, i) => ({ g, i })),
);
const N = FEATURES.length;
const pad = (n: number) => String(n).padStart(2, "0");
const TERRA = "oklch(0.66 0.14 45)";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Decorative rings that turn with the wheel (radius ratio differs between desktop and mobile). */
function Rings({ mobile }: { mobile: boolean }) {
  const r = (mobile ? 0.8 : 0.78) * 100;
  return (
    <svg viewBox="-100 -100 200 200" aria-hidden="true" focusable="false">
      <circle
        r={r}
        fill="none"
        stroke={TERRA}
        strokeOpacity={0.75}
        strokeWidth={0.4}
        strokeDasharray="1 2.2"
      />
      <circle r={r + 13} fill="none" stroke={TERRA} strokeOpacity={0.5} strokeWidth={0.3} />
      <circle r={r - 15} fill="none" stroke={TERRA} strokeOpacity={0.9} strokeWidth={0.6} />
      {Array.from({ length: 40 }, (_, k) => {
        const a = (k * 9 * Math.PI) / 180;
        const r1 = r - 18;
        const r2 = r - (k % 4 === 0 ? 23 : 20.5);
        return (
          <line
            key={k}
            x1={Math.cos(a) * r1}
            y1={Math.sin(a) * r1}
            x2={Math.cos(a) * r2}
            y2={Math.sin(a) * r2}
            stroke={TERRA}
            strokeOpacity={0.7}
            strokeWidth={0.35}
          />
        );
      })}
      {FEATURES.map((_, i) => {
        const a = (i * (360 / N) * Math.PI) / 180;
        return (
          <circle
            key={i}
            cx={Math.cos(a) * (r + 13)}
            cy={Math.sin(a) * (r + 13)}
            r={1.1}
            fill={TERRA}
          />
        );
      })}
    </svg>
  );
}

export function FeatureWheel() {
  const { t } = useLanguage();
  const [active, setActive] = useState(0);
  const [mobile, setMobile] = useState(false);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const ringsRef = useRef<HTMLDivElement | null>(null);
  const markerRef = useRef<HTMLDivElement | null>(null);
  const hintRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<(HTMLDivElement | null)[]>([]);

  const features = useMemo(
    () =>
      FEATURES.map(({ g, i }) => {
        const base = `landing.features.groups.${g}.items.${i}`;
        const status = t(`${base}.status`);
        return {
          g,
          group: t(`landing.features.groups.${g}.title`),
          title: t(`${base}.title`),
          text: t(`${base}.text`),
          // t() returns the key itself when a feature has no status
          status: (status === "partial" || status === "soon" ? status : undefined) as
            | "partial"
            | "soon"
            | undefined,
        };
      }),
    [t],
  );
  const title = t("landing.features.title");
  const tagLabel = (status: "partial" | "soon") =>
    t(status === "soon" ? "landing.features.soon" : "landing.features.partial");

  useIsoLayoutEffect(() => {
    const track = trackRef.current;
    const stage = stageRef.current;
    if (!track || !stage || typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    let layout: FeatureWheelLayout = featureWheelLayout(stage.clientWidth, stage.clientHeight);
    let pos = 0;
    let vel = 0;
    let raf = 0;
    let shown = -1;
    // visual snap: nearest feature held after scrolling stops (see featureWheelGoal)
    let snapped: number | null = null;
    let direction = 0;
    let lastY = window.scrollY;
    let idle: ReturnType<typeof setTimeout> | undefined;

    const applyLayout = () => {
      layout = featureWheelLayout(stage.clientWidth, stage.clientHeight);
      stage.style.setProperty("--fw-cx", `${layout.cx}px`);
      stage.style.setProperty("--fw-cy", `${layout.cy}px`);
      stage.style.setProperty("--fw-disk", `${layout.disk}px`);
      stage.style.setProperty("--fw-size", `${layout.size}px`);
      stage.style.setProperty("--fw-copy-x", `${layout.copyX}px`);
      if (markerRef.current) {
        markerRef.current.style.left = `${layout.markerX}px`;
        markerRef.current.style.top = `${layout.markerY}px`;
      }
      setMobile(layout.mobile);
    };
    const target = () => {
      const span = track.offsetHeight - stage.offsetHeight;
      return featureWheelTarget(span > 0 ? -track.getBoundingClientRect().top / span : 0, N);
    };
    const goal = () => {
      const next = featureWheelGoal(target(), snapped, direction);
      snapped = next.snapped;
      return next.goal;
    };
    const paint = () => {
      ringsRef.current?.style.setProperty("--fw-rot", `${-pos * (360 / N)}deg`);
      itemRefs.current.forEach((el, i) => {
        if (!el) return;
        const pose = featureWheelItemPose(i, pos, N, layout);
        el.style.transform = `translate3d(${pose.x}px, ${pose.y}px, 0) scale(${pose.scale.toFixed(3)})`;
        el.style.opacity = pose.opacity.toFixed(3);
        el.style.zIndex = String(pose.z);
      });
      const now = featureWheelActive(pos, N);
      if (now !== shown) {
        shown = now;
        setActive(now);
      }
      if (hintRef.current) hintRef.current.style.opacity = pos > 0.2 ? "0" : "1";
    };
    const frame = () => {
      raf = 0;
      const g = goal();
      ({ pos, vel } = featureWheelSpring(pos, vel, g, N));
      paint();
      if (pos !== g) raf = requestAnimationFrame(frame);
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
        // scrolling stopped: settle on the nearest feature, unless one is already being held. Until the
        // next scroll, the snap's own direction counts, so a backwards settle is not released at once.
        if (snapped === null) {
          const t = target();
          snapped = featureWheelSnap(t);
          if (snapped !== null) direction = Math.sign(snapped - t);
        }
        kick();
      }, FEATURE_WHEEL_SNAP_DELAY);
    };

    applyLayout();
    pos = target(); // arriving mid-section (reload, anchor) starts in place instead of spinning from 0
    paint();
    stage.classList.add("is-ready");
    const ro =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            applyLayout();
            paint();
            kick();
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

  // Indicator buttons scroll the page to that feature's resting point (never hijack the scroll).
  const goTo = (i: number) => {
    const track = trackRef.current;
    const stage = stageRef.current;
    if (!track || !stage) return;
    const top = featureWheelRestY(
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

  return (
    <section
      id="recursos"
      aria-label={title}
      className="fw"
      style={{ ["--fw-steps" as string]: N - 1 }}
    >
      <div className="fw-mtitle">
        <h2>{title}</h2>
      </div>
      <div ref={trackRef} className="fw-track" data-testid="feature-wheel-track">
        <div ref={stageRef} className="fw-stage">
          <div className="fw-wheel" aria-hidden="true">
            <div className="fw-disk" />
            <div ref={ringsRef} className="fw-rings">
              <Rings mobile={mobile} />
            </div>
            <div className="fw-core" />
            <div ref={markerRef} className="fw-marker" />
            {FEATURE_WHEEL_ART.map((Art, i) => (
              <div
                key={i}
                ref={(el) => {
                  itemRefs.current[i] = el;
                }}
                data-feature={i}
                className={cn(
                  "fw-item",
                  i === active && "is-active",
                  features[i].status === "soon" && "is-soon",
                )}
              >
                <div className="fw-badge">
                  <Art />
                </div>
              </div>
            ))}
          </div>
          <div className="fw-copy">
            <h2 className="fw-title">{title}</h2>
            <div className="fw-panels" aria-live="polite">
              {features.map((f, i) => (
                <article
                  key={i}
                  className={cn("fw-panel", i === active && "is-active", i < active && "is-before")}
                  aria-hidden={i !== active}
                  data-feature={i}
                >
                  <div className="fw-meta">
                    <span className="fw-count">
                      <b>{pad(i + 1)}</b> / {pad(N)}
                    </span>
                    <span className="fw-sep" />
                    <span>{f.group}</span>
                  </div>
                  <h3>
                    {f.title}
                    {f.status && (
                      <span className={cn("fw-tag", `is-${f.status}`)}>{tagLabel(f.status)}</span>
                    )}
                  </h3>
                  <p>{f.text}</p>
                </article>
              ))}
            </div>
            <nav className="fw-steps" aria-label={t("landing.nav.features")}>
              {GROUP_SIZES.map((_, g) => (
                <div key={g} className={cn("fw-group", features[active].g === g && "is-current")}>
                  <span>{t(`landing.features.groups.${g}.title`)}</span>
                  <div className="fw-ticks">
                    {features.map((f, i) =>
                      f.g === g ? (
                        <button
                          key={i}
                          type="button"
                          className={cn(
                            "fw-tick",
                            i === active && "is-active",
                            i < active && "is-done",
                          )}
                          aria-current={i === active ? "step" : undefined}
                          aria-label={t("landing.features.stepLabel")
                            .replace("{n}", pad(i + 1))
                            .replace("{total}", pad(N))
                            .replace("{title}", f.title)}
                          onClick={() => goTo(i)}
                        />
                      ) : null,
                    )}
                  </div>
                </div>
              ))}
            </nav>
          </div>
          <div ref={hintRef} className="fw-hint" aria-hidden="true">
            <i />
            {t("landing.features.scrollHint")}
          </div>
        </div>
      </div>
      {/* Reduced motion: shown instead of the wheel (CSS) */}
      <div className="fw-static">
        <h2>{title}</h2>
        <ol>
          {features.map((f, i) => {
            const Art = FEATURE_WHEEL_ART[i];
            return (
              <li key={i}>
                <div className="fw-badge">
                  <Art />
                </div>
                <div>
                  <h3>{f.title}</h3>
                  <p>{f.text}</p>
                  {f.status && (
                    <span className={cn("fw-tag", `is-${f.status}`)}>{tagLabel(f.status)}</span>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
