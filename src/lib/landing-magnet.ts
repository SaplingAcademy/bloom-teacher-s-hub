/**
 * Landing hero (/conheca) — "magnetic" pull of the decorative leaf icons towards the cursor.
 * Pure math only (no DOM), so the radius, the cap and the falloff are testable.
 */

/** Distance (px) from the icon's resting centre at which the pull begins. */
export const MAGNET_RADIUS = 90;
/** Largest displacement (px): the icon stays anchored, it never follows the cursor. */
export const MAGNET_MAX = 11;
/** Inside this distance the pull fades out, so an icon right under the cursor does not jitter. */
const CORE = 12;

/**
 * Offset towards the cursor for a cursor at (dx, dy) from the icon's resting centre.
 * Zero at and beyond the radius (no jump when entering or leaving), growing smoothly as the
 * cursor approaches, never longer than MAGNET_MAX.
 */
export function magnetOffset(dx: number, dy: number): { x: number; y: number } {
  const d = Math.hypot(dx, dy);
  if (d >= MAGNET_RADIUS || d === 0) return { x: 0, y: 0 };
  const p = 1 - d / MAGNET_RADIUS;
  const strength = p * p * (3 - 2 * p) * Math.min(1, d / CORE); // smoothstep, softened at the core
  const length = MAGNET_MAX * strength;
  return { x: (dx / d) * length, y: (dy / d) * length };
}

/** One step of the spring that eases the icon to its target, with a very discreet elastic settle. */
export function springStep(pos: number, vel: number, target: number): [number, number] {
  const v = (vel + (target - pos) * 0.08) * 0.7;
  return [pos + v, v];
}
