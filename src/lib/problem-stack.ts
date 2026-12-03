/**
 * Landing (/conheca) problem section — scroll-driven card stack (approved prototype). Pure math, no DOM.
 *
 * Each problem owns one equal step of the section's scroll. The stack holds still for the first and
 * last 28% of a step (time to read; small movements never switch cards) and moves in the middle with
 * an ease-in-out. A light ease-out (never past the goal) smooths the motion between frames.
 */

/**
 * Visual snap shared with the feature wheel: when scrolling stops mid-transition the stack settles on
 * the nearest problem (the page is never scrolled); scrolling on in the snap's direction holds it until
 * the scroll catches up, scrolling the other way releases it at once. See feature-wheel.ts.
 */
export {
  featureWheelGoal as problemStackGoal,
  featureWheelSnap as problemStackSnap,
  FEATURE_WHEEL_SNAP_DELAY as PROBLEM_STACK_SNAP_DELAY,
} from "@/lib/feature-wheel";

/** Mobile layout below this width, as in the prototype. */
export const PROBLEM_STACK_MOBILE_MAX = 899;
const HOLD = 0.28;
const smooth = (x: number) => x * x * (3 - 2 * x);

/** Stack position (0 … count-1, fractional while moving) for a section progress p in [0, 1]. */
export function problemStackTarget(progress: number, count: number): number {
  if (count <= 1) return 0;
  const f = Math.min(1, Math.max(0, progress)) * (count - 1);
  const i = Math.min(count - 2, Math.floor(f));
  const frac = f - i;
  const t = frac <= HOLD ? 0 : frac >= 1 - HOLD ? 1 : smooth((frac - HOLD) / (1 - 2 * HOLD));
  return Math.min(count - 1, i + t);
}

/** Time constant (ms) of the easing: about 95% of the way to the goal after 3× this. */
export const PROBLEM_STACK_EASE_MS = 120;

/**
 * One frame of the smoothing: an exponential ease-out towards the goal (frame-rate independent).
 * Each frame covers the same fraction of the remaining distance, so the stack decelerates smoothly
 * and can never overshoot or oscillate — the previous spring was underdamped and bounced past each
 * resting card. Following the scroll, the snap and a reversal all use this one motion.
 */
export function problemStackEase(pos: number, goal: number, count: number, dt = 1000 / 60) {
  const k = 1 - Math.exp(-Math.min(Math.max(dt, 0), 64) / PROBLEM_STACK_EASE_MS);
  let next = pos + (goal - pos) * k;
  if (Math.abs(goal - next) < 0.0005) next = goal;
  return Math.min(count - 1, Math.max(0, next));
}

/** Index of the front card (never outside the list). */
export const problemStackActive = (pos: number, count: number) =>
  Math.min(count - 1, Math.max(0, Math.round(pos)));

/**
 * Card i for stack position pos: in place at d = 0, waiting in the stack behind (slightly lower and
 * smaller) for d > 0, lifting away and fading for d < 0, gone before it reaches the title.
 */
export function problemStackCardPose(i: number, pos: number, stageHeight: number, mobile: boolean) {
  const d = i - pos;
  if (d >= 0) {
    return {
      y: d * (mobile ? 12 : 16),
      scale: 1 - d * 0.045,
      opacity: d <= 1 ? 1 : Math.max(0, 1 - (d - 1) * 0.55),
      z: 10 - Math.round(d * 2),
    };
  }
  return {
    y: d * stageHeight * (mobile ? 0.3 : 0.36),
    scale: 1 + d * 0.03,
    opacity: Math.max(0, 1 + d * 2.2),
    z: 20,
  };
}

/** Presence (0…1) of problem k's corner illustrations: 1 while its problem is shown. */
export const problemStackDecoPresence = (k: number, pos: number) =>
  Math.max(0, 1 - Math.abs(k - pos) * 1.7);

/**
 * Whether problem k's illustrations are entering (slide in from the edges + fade) or leaving (fade in
 * place). It only changes where both look the same: once fully shown they leave by fading, once fully
 * hidden the next appearance slides in again. So scrolling down or up, or reversing mid-way, never
 * makes an illustration jump.
 */
export function problemStackDecoEntering(k: number, pos: number, entering: boolean): boolean {
  const presence = problemStackDecoPresence(k, pos);
  if (presence >= 0.999) return false;
  if (presence <= 0.001) return true;
  return entering;
}

/**
 * Corner illustration of problem k. Entering: pushed back towards its edge (dx, dy) and fading in —
 * farther (deeper) pieces travel more. Leaving: stays in place and only fades out, a little faster so
 * it does not pile up on the incoming illustrations.
 */
export function problemStackDecoPose(
  k: number,
  pos: number,
  deco: { dx: number; dy: number; depth: number },
  width: number,
  height: number,
  entering = true,
) {
  const presence = problemStackDecoPresence(k, pos);
  if (!entering) return { x: 0, y: 0, opacity: Math.max(0, 1 - Math.abs(k - pos) * 2.6) };
  const out = (1 - smooth(presence)) * deco.depth;
  const dir = k - pos > 0 ? 1 : -1;
  return {
    x: deco.dx * out * width * 0.32,
    y: (deco.dy * width * 0.12 + dir * height * 0.08) * out,
    opacity: presence,
  };
}

/** Where a corner illustration sits: its desktop placement, or the bottom corners on mobile. */
export function problemStackDecoBox(
  deco: { x: number; y: number; w: number; dx: number; dy: number },
  width: number,
  height: number,
) {
  if (width > PROBLEM_STACK_MOBILE_MAX) return { left: deco.x, top: deco.y, width: deco.w };
  const w = Math.round(deco.w * 0.46);
  return {
    left: deco.dx < 0 ? -4 : 100 - (w / width) * 100 + 4,
    top: 100 - ((112 + (deco.dy < 0 ? 4 : 0)) / height) * 100,
    width: w,
  };
}

/** Scroll position (page Y) where problem i rests, for the dot buttons. */
export function problemStackRestY(
  i: number,
  count: number,
  trackTop: number,
  trackHeight: number,
  viewport: number,
) {
  const span = Math.max(0, trackHeight - viewport);
  return trackTop + (count <= 1 ? 0 : (i / (count - 1)) * span);
}
