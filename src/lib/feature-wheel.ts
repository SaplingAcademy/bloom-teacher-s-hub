/**
 * Landing (/conheca) "Recursos" wheel (approved v2 prototype): pure scroll → wheel math, no DOM.
 *
 * Each feature owns one equal step of the section's scroll. Inside a step the wheel holds still for
 * the first and last 30% (dead zones, so small movements never switch features) and turns during the
 * middle 40% with an ease-in-out. A light spring then smooths the motion between frames.
 */

/** Mobile layout (arc on top, text below) below this width, as in the prototype. */
export const FEATURE_WHEEL_MOBILE_MAX = 899;
/** Scroll per feature, as a fraction of the viewport height (desktop / mobile). */
export const FEATURE_WHEEL_STEP = { desktop: 0.4, mobile: 0.34 } as const;
const HOLD = 0.3;

const smooth = (x: number) => x * x * (3 - 2 * x);

/**
 * Wheel position (0 … count-1, fractional while turning) for a section progress p in [0, 1].
 * Resting points sit exactly at p = i / (count - 1).
 */
export function featureWheelTarget(progress: number, count: number): number {
  if (count <= 1) return 0;
  const p = Math.min(1, Math.max(0, progress));
  const f = p * (count - 1);
  const i = Math.min(count - 2, Math.floor(f));
  const frac = f - i;
  const t = frac <= HOLD ? 0 : frac >= 1 - HOLD ? 1 : smooth((frac - HOLD) / (1 - 2 * HOLD));
  return Math.min(count - 1, i + t);
}

/** Idle time (ms) after the last scroll event before the wheel settles on the nearest feature. */
export const FEATURE_WHEEL_SNAP_DELAY = 150;

/**
 * Visual snap. When scrolling stops mid-turn, the wheel's goal becomes the nearest feature (the page is
 * never scrolled). While that snapped value is held, scrolling on in the snap's direction keeps the
 * wheel in place until the scroll position catches up (it never turns backwards), and scrolling the
 * other way releases it at once to follow the scroll again. The same spring animates every case, so
 * there is a single motion source and no jump.
 */
export function featureWheelGoal(
  target: number,
  snapped: number | null,
  direction: number,
): { goal: number; snapped: number | null } {
  if (snapped === null) return { goal: target, snapped: null };
  const ahead = (snapped - target) * direction; // > 0: the held feature lies ahead in the scroll direction
  return ahead > 0 ? { goal: snapped, snapped } : { goal: target, snapped: null };
}

/** Nearest feature to settle on once scrolling stops (null when already resting on one). */
export const featureWheelSnap = (target: number): number | null => {
  const nearest = Math.round(target);
  return Math.abs(nearest - target) < 0.0005 ? null : nearest;
};

/** One frame of the smoothing spring; the position is clamped just past both ends. */
export function featureWheelSpring(
  pos: number,
  vel: number,
  goal: number,
  count: number,
): { pos: number; vel: number } {
  let v = (vel + (goal - pos) * 0.16) * 0.72;
  let next = Math.min(count - 1 + 0.15, Math.max(-0.15, pos + v));
  if (Math.abs(goal - next) < 0.0005 && Math.abs(v) < 0.0005) {
    next = goal;
    v = 0;
  }
  return { pos: next, vel: v };
}

/** Index of the highlighted feature for a wheel position (never outside the list). */
export const featureWheelActive = (pos: number, count: number) =>
  Math.min(count - 1, Math.max(0, Math.round(pos)));

export type FeatureWheelLayout = {
  mobile: boolean;
  /** Wheel centre, relative to the sticky stage. */
  cx: number;
  cy: number;
  /** Disk radius, item ring radius and item (badge) size. */
  disk: number;
  R: number;
  size: number;
  /** Angle of the highlight slot: 0° = 3 o'clock (desktop), 90° = 6 o'clock (mobile). */
  activeDeg: number;
  /** Left edge of the text column (desktop). */
  copyX: number;
  /** Highlight marker position. */
  markerX: number;
  markerY: number;
};

/** Geometry for a stage of w × h px (same formulas as the approved prototype). */
export function featureWheelLayout(w: number, h: number): FeatureWheelLayout {
  if (w <= FEATURE_WHEEL_MOBILE_MAX) {
    // big circle above the text: only its lower arc shows; the highlight sits at 6 o'clock
    const disk = Math.max(w * 1.05, 360);
    const R = disk * 0.8;
    const size = Math.min(150, w * 0.38);
    const cx = w / 2;
    const cy = h * 0.5 - R - size * 0.55;
    return {
      mobile: true,
      cx,
      cy,
      disk,
      R,
      size,
      activeDeg: 90,
      copyX: 20,
      markerX: cx,
      markerY: cy + R + size * 0.5 + 14,
    };
  }
  const disk = Math.min(h * 0.8, 660);
  const R = disk * 0.78;
  const size = Math.min(196, h * 0.22);
  const cx = Math.min(w * 0.06, 90) - disk * 0.36;
  const cy = h / 2;
  return {
    mobile: false,
    cx,
    cy,
    disk,
    R,
    size,
    activeDeg: 0,
    copyX: cx + R + size * 0.75 + 70,
    markerX: cx + R + size * 0.5 + 22,
    markerY: cy,
  };
}

/** Where item i sits for wheel position pos: along the circle, upright, scaled and faded by distance. */
export function featureWheelItemPose(
  i: number,
  pos: number,
  count: number,
  layout: FeatureWheelLayout,
) {
  const d = i - pos;
  const deg = layout.activeDeg + d * (360 / count);
  const a = (deg * Math.PI) / 180;
  const near = Math.max(0, 1 - Math.abs(d));
  return {
    x: layout.cx + Math.cos(a) * layout.R,
    y: layout.cy + Math.sin(a) * layout.R,
    scale: 0.64 + 0.36 * near,
    // neighbours stay crisp on the dark disk; only items far from the highlight fade out
    opacity: Math.max(0, Math.min(1, 1 - (Math.abs(d) - 1.2) * 0.6)),
    z: 100 - Math.round(Math.abs(d) * 10),
  };
}

/** Scroll position (page Y) where feature i rests, for the indicator buttons. */
export function featureWheelRestY(
  i: number,
  count: number,
  trackTop: number,
  trackHeight: number,
  viewport: number,
): number {
  const span = Math.max(0, trackHeight - viewport);
  return trackTop + (count <= 1 ? 0 : (i / (count - 1)) * span);
}
