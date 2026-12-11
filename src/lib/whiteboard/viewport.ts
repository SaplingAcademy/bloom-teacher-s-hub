import type { Box, Point } from "./types";

/** screen = world * scale + (x, y). */
export interface Viewport { x: number; y: number; scale: number }
export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4;
export const ZOOM_STEPS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5, 2, 3, 4];

export const clampZoom = (scale: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
export const toWorld = (view: Viewport, p: Point): Point => ({ x: (p.x - view.x) / view.scale, y: (p.y - view.y) / view.scale });
export const toScreen = (view: Viewport, p: Point): Point => ({ x: p.x * view.scale + view.x, y: p.y * view.scale + view.y });

/** Zoom keeping the world point under `anchor` (screen coordinates) fixed. */
export function zoomAt(view: Viewport, scale: number, anchor: Point): Viewport {
  const next = clampZoom(scale);
  const world = toWorld(view, anchor);
  return { scale: next, x: anchor.x - world.x * next, y: anchor.y - world.y * next };
}

/** Next/previous friendly zoom level (buttons and shortcuts). */
export function stepZoom(scale: number, direction: 1 | -1): number {
  if (direction > 0) return ZOOM_STEPS.find((step) => step > scale + 0.001) ?? MAX_ZOOM;
  return [...ZOOM_STEPS].reverse().find((step) => step < scale - 0.001) ?? MIN_ZOOM;
}

/** Shows `box` centred in a screen area of `size`, with a margin, never above 100%. */
export function fitBox(box: Box | null, size: { w: number; h: number }, margin = 80): Viewport {
  if (!box || box.w <= 0 || box.h <= 0 || size.w <= 0 || size.h <= 0) return { x: margin, y: margin, scale: 1 };
  const scale = clampZoom(Math.min(1, (size.w - margin * 2) / box.w, (size.h - margin * 2) / box.h));
  return { scale, x: (size.w - box.w * scale) / 2 - box.x * scale, y: (size.h - box.h * scale) / 2 - box.y * scale };
}

export const zoomLabel = (scale: number) => `${Math.round(scale * 100)}%`;
