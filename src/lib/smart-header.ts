/**
 * Landing (/conheca) smart sticky header: hide while the visitor scrolls down, show again as soon as
 * they scroll up on purpose. Pure step function (no DOM) so the thresholds are testable.
 */

/** Near the top the header is always shown (it sits over the hero). */
export const HEADER_TOP_ZONE = 80;
/** Movement (px) in one direction needed to count as intentional; absorbs 1–2 px jitter. */
export const HEADER_SCROLL_THRESHOLD = 8;

export type SmartHeaderState = { hidden: boolean; lastY: number; travel: number };

export const initialSmartHeader = (y: number): SmartHeaderState => ({ hidden: false, lastY: y, travel: 0 });

/**
 * Next state for a new scroll position. `travel` accumulates movement in the current direction and
 * resets when the direction flips, so small back-and-forth oscillations never toggle the header.
 * `locked` (menu open, keyboard focus or pointer inside the header) keeps it visible.
 */
export function stepSmartHeader(state: SmartHeaderState, y: number, locked = false): SmartHeaderState {
  const delta = y - state.lastY;
  const travel = delta === 0 ? state.travel : Math.sign(delta) === Math.sign(state.travel) ? state.travel + delta : delta;
  let hidden = state.hidden;
  if (locked || y <= HEADER_TOP_ZONE) hidden = false;
  else if (travel >= HEADER_SCROLL_THRESHOLD) hidden = true;
  else if (travel <= -HEADER_SCROLL_THRESHOLD) hidden = false;
  return { hidden, lastY: y, travel };
}
