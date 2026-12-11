import type { BoardElement, Box, ElementChange, LineData, Point } from "./types";

export function strokeBox(points: readonly number[]): Box {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i + 1 < points.length; i += 2) {
    minX = Math.min(minX, points[i]); maxX = Math.max(maxX, points[i]);
    minY = Math.min(minY, points[i + 1]); maxY = Math.max(maxY, points[i + 1]);
  }
  return Number.isFinite(minX) ? { x: minX, y: minY, w: maxX - minX, h: maxY - minY } : { x: 0, y: 0, w: 0, h: 0 };
}

/** Axis-aligned bounds of an element (lines: their segment). */
export function elementBox(el: BoardElement): Box {
  switch (el.kind) {
    case "stroke": return strokeBox(el.data.points);
    case "line": {
      const d = el.data;
      return { x: Math.min(d.x1, d.x2), y: Math.min(d.y1, d.y2), w: Math.abs(d.x2 - d.x1), h: Math.abs(d.y2 - d.y1) };
    }
    case "text": return { x: el.data.x, y: el.data.y, w: el.data.w, h: Math.max(el.data.fontSize * 1.4, el.data.fontSize * 1.35 * (el.data.text.split("\n").length)) };
    default: return { x: el.data.x, y: el.data.y, w: el.data.w, h: el.data.h };
  }
}

export function unionBox(boxes: readonly Box[]): Box | null {
  if (boxes.length === 0) return null;
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
  const r = Math.max(...boxes.map((b) => b.x + b.w)), btm = Math.max(...boxes.map((b) => b.y + b.h));
  return { x, y, w: r - x, h: btm - y };
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

const inBox = (p: Point, b: Box, pad = 0) => p.x >= b.x - pad && p.x <= b.x + b.w + pad && p.y >= b.y - pad && p.y <= b.y + b.h + pad;

/** Whether a world point hits the element (tolerance in world units, for thin ink). */
export function hitTest(el: BoardElement, p: Point, tolerance = 6): boolean {
  if (el.kind === "stroke") {
    const pts = el.data.points;
    const reach = tolerance + el.data.width / 2;
    if (pts.length === 2) return Math.hypot(p.x - pts[0], p.y - pts[1]) <= reach;
    for (let i = 0; i + 3 < pts.length; i += 2) {
      if (distanceToSegment(p, { x: pts[i], y: pts[i + 1] }, { x: pts[i + 2], y: pts[i + 3] }) <= reach) return true;
    }
    return false;
  }
  if (el.kind === "line") {
    const d = el.data;
    return distanceToSegment(p, { x: d.x1, y: d.y1 }, { x: d.x2, y: d.y2 }) <= tolerance + d.width / 2;
  }
  if (el.kind === "shape" && el.data.shape === "ellipse") {
    const { x, y, w, h } = el.data;
    const rx = w / 2 + tolerance, ry = h / 2 + tolerance;
    const nx = (p.x - (x + w / 2)) / rx, ny = (p.y - (y + h / 2)) / ry;
    return nx * nx + ny * ny <= 1;
  }
  return inBox(p, elementBox(el), tolerance);
}

/** Topmost element under the point (highest z first). */
export function topHit(elements: readonly BoardElement[], p: Point, tolerance = 6): BoardElement | null {
  const sorted = [...elements].sort((a, b) => b.z - a.z);
  return sorted.find((el) => hitTest(el, p, tolerance)) ?? null;
}

export function translate(el: BoardElement, dx: number, dy: number): BoardElement {
  switch (el.kind) {
    case "stroke": return { ...el, data: { ...el.data, points: el.data.points.map((v, i) => v + (i % 2 === 0 ? dx : dy)) } };
    case "line": return { ...el, data: { ...el.data, x1: el.data.x1 + dx, y1: el.data.y1 + dy, x2: el.data.x2 + dx, y2: el.data.y2 + dy } };
    default: return { ...el, data: { ...el.data, x: el.data.x + dx, y: el.data.y + dy } } as BoardElement;
  }
}

export const MIN_SIZE = 24;
/** Resizes boxed elements (shape, text width, image, widget) from the bottom-right corner. */
export function resizeTo(el: BoardElement, w: number, h: number, keepRatio = false): BoardElement {
  if (el.kind === "stroke" || el.kind === "line") return el;
  if (el.kind === "text") return { ...el, data: { ...el.data, w: Math.max(MIN_SIZE * 2, w) } };
  let nw = Math.max(MIN_SIZE, w), nh = Math.max(MIN_SIZE, h);
  if (keepRatio && el.data.w > 0 && el.data.h > 0) nh = Math.max(MIN_SIZE, nw * (el.data.h / el.data.w));
  return { ...el, data: { ...el.data, w: nw, h: nh } } as BoardElement;
}

/** Where the segment from the box centre towards `toward` leaves the box (plus a small gap). */
export function edgeOf(box: Box, toward: Point, gap = 6): Point {
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  const dx = toward.x - cx, dy = toward.y - cy;
  const sx = dx === 0 ? Infinity : (box.w / 2) / Math.abs(dx);
  const sy = dy === 0 ? Infinity : (box.h / 2) / Math.abs(dy);
  const s = Math.min(sx, sy);
  const len = Math.hypot(dx, dy) || 1;
  if (!Number.isFinite(s)) return { x: cx, y: cy };
  return { x: cx + dx * s + (dx / len) * gap, y: cy + dy * s + (dy / len) * gap };
}

/** Connector geometry from the live boxes of its bound elements (unbound ends keep their point). */
export function resolveLine(data: LineData, boxOf: (id: string) => Box | null): LineData {
  const a = data.from ? boxOf(data.from) : null;
  const b = data.to ? boxOf(data.to) : null;
  if (!a && !b) return data;
  const ca = a ? { x: a.x + a.w / 2, y: a.y + a.h / 2 } : { x: data.x1, y: data.y1 };
  const cb = b ? { x: b.x + b.w / 2, y: b.y + b.h / 2 } : { x: data.x2, y: data.y2 };
  const start = a ? edgeOf(a, cb) : ca;
  const end = b ? edgeOf(b, ca) : cb;
  return { ...data, x1: start.x, y1: start.y, x2: end.x, y2: end.y };
}

/** Ink the eraser touched along its path (strokes, lines and arrows). */
export function erasedBy(elements: readonly BoardElement[], path: readonly Point[], radius: number): string[] {
  return elements.filter((el) => (el.kind === "stroke" || el.kind === "line") && path.some((p) => hitTest(el, p, radius))).map((el) => el.id);
}

/** Drops near-duplicate points of a freehand stroke (keeps the shape, smaller rows). */
export function simplifyPoints(points: readonly number[], minDistance = 1.5): number[] {
  if (points.length <= 4) return points.map((v) => Math.round(v * 10) / 10);
  const out = [points[0], points[1]];
  for (let i = 2; i + 1 < points.length; i += 2) {
    const lx = out[out.length - 2], ly = out[out.length - 1];
    if (Math.hypot(points[i] - lx, points[i + 1] - ly) >= minDistance || i + 2 >= points.length) out.push(points[i], points[i + 1]);
  }
  return out.map((v) => Math.round(v * 10) / 10);
}

/** Smooth SVG path through the stroke points (quadratic midpoints). */
export function strokePath(points: readonly number[]): string {
  if (points.length < 2) return "";
  if (points.length <= 4) return `M ${points[0]} ${points[1]} L ${points[points.length - 2]} ${points[points.length - 1]}`;
  let d = `M ${points[0]} ${points[1]}`;
  for (let i = 2; i + 3 < points.length; i += 2) {
    const mx = (points[i] + points[i + 2]) / 2, my = (points[i + 1] + points[i + 3]) / 2;
    d += ` Q ${points[i]} ${points[i + 1]} ${mx} ${my}`;
  }
  return d + ` L ${points[points.length - 2]} ${points[points.length - 1]}`;
}

/** Applies changes to a list (create/update/delete by id). */
export function applyChanges(elements: readonly BoardElement[], changes: readonly ElementChange[], side: "after" | "before" = "after"): BoardElement[] {
  const map = new Map(elements.map((el) => [el.id, el]));
  for (const change of changes) {
    const next = change[side];
    if (next) map.set(change.id, next); else map.delete(change.id);
  }
  return [...map.values()].sort((a, b) => a.z - b.z || a.id.localeCompare(b.id));
}

export const nextZ = (elements: readonly BoardElement[]) => Math.max(0, ...elements.map((el) => el.z)) + 1;

/** Deleting an element also removes connectors bound to it. */
export function deletionChanges(elements: readonly BoardElement[], ids: readonly string[]): ElementChange[] {
  const set = new Set(ids);
  for (const el of elements) if (el.kind === "line" && ((el.data.from && set.has(el.data.from)) || (el.data.to && set.has(el.data.to)))) set.add(el.id);
  return elements.filter((el) => set.has(el.id)).map((el) => ({ id: el.id, before: el, after: null }));
}
