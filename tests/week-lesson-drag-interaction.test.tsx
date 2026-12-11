// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWeekLessonDrag, WEEK_DRAG_TOUCH_HOLD_MS, WEEK_DRAG_TRANSITION_MS, type WeekDropPosition } from "../src/hooks/use-week-lesson-drag";
import { WeekLessonDragPreview } from "../src/components/bloom/WeekLessonDragPreview";

let root: Root;
let container: HTMLDivElement;
let cell: HTMLDivElement;
let rafCallbacks: Map<number, FrameRequestCallback>;
let rafId: number;

function Harness({ onDrop }: { onDrop: (id: string, position: WeekDropPosition) => Promise<boolean> }) {
  const drag = useWeekLessonDrag(onDrop);
  return createElement(
    "div",
    { "data-calendar-scroll-area": "" },
    createElement("div", {
      id: "lesson",
      "data-calendar-event": "",
      "data-calendar-event-id": "lesson-1",
      className: "bg-primary-soft opacity-100",
      onPointerDown: (event: React.PointerEvent<HTMLElement>) => drag.start(event, "lesson-1"),
    },
    createElement("span", null, "Julia · English"),
    createElement("span", { "data-calendar-event-time": "" }, "10:00–11:00"),
  ),
    createElement("div", { id: "target", "data-calendar-drop-cell": "", "data-calendar-snap": "", "data-date": "2026-11-06", "data-hour": "16:00" }),
    createElement("output", { id: "phase" }, drag.preview?.phase || "idle"),
    createElement(WeekLessonDragPreview, {
      preview: drag.preview,
      target: drag.target,
      duration: 60,
      previewRef: drag.previewRef,
      destinationLabel: "New time",
      pendingLabel: "Saving new time...",
      savedLabel: "Time updated",
    }),
  );
}

function pointer(target: EventTarget, type: string, init: { pointerId?: number; pointerType?: string; clientX?: number; clientY?: number } = {}) {
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    isPrimary: true,
    pointerId: 1,
    pointerType: "mouse",
    clientX: 110,
    clientY: 120,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

function flushRaf() {
  const pending = Array.from(rafCallbacks.values());
  rafCallbacks.clear();
  pending.forEach((callback) => callback(0));
}

async function startMouseDrag() {
  const source = container.querySelector<HTMLElement>("#lesson")!;
  await act(async () => { pointer(source, "pointerdown"); });
  await act(async () => { pointer(window, "pointermove", { clientX: 310, clientY: 132 }); });
  await act(async () => { flushRaf(); });
}

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  rafCallbacks = new Map();
  rafId = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    rafCallbacks.set(++rafId, callback);
    return rafId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => rafCallbacks.delete(id));
  Object.assign(window, {
    matchMedia: vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  });
  Object.assign(HTMLElement.prototype, {
    setPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
    hasPointerCapture: vi.fn().mockReturnValue(false),
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.querySelectorAll("[data-calendar-drag-preview]").forEach((element) => element.remove());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("week drag presentation lifecycle", () => {
  it("scrolls at the calendar edge and resolves the newly revealed 23h cell before drop", async () => {
    const onDrop = vi.fn().mockResolvedValue(false);
    await act(async () => { root.render(createElement(Harness, { onDrop })); });
    const source = container.querySelector<HTMLElement>("#lesson");
    const lateCell = container.querySelector<HTMLDivElement>("#target");
    const area = container.querySelector<HTMLElement>("[data-calendar-scroll-area]");
    if (!source || !lateCell || !area) throw new Error("Missing drag harness");
    Object.defineProperties(area, { clientHeight: { value: 300 }, scrollHeight: { value: 1000 } });
    area.getBoundingClientRect = () => ({ left: 0, right: 500, top: 0, bottom: 300, height: 300 }) as DOMRect;
    source.getBoundingClientRect = () => ({ left: 100, top: 100, width: 160, height: 80 }) as DOMRect;
    lateCell.getBoundingClientRect = () => ({ left: 300, top: 260, width: 180, height: 64 }) as DOMRect;
    document.elementFromPoint = vi.fn(() => {
      lateCell.dataset.hour = area.scrollTop >= 20 ? "23:00" : "22:00";
      return lateCell;
    });
    await act(async () => { pointer(source, "pointerdown"); });
    await act(async () => { pointer(window, "pointermove", { clientX: 310, clientY: 290 }); });
    await act(async () => { flushRaf(); flushRaf(); });
    expect(area.scrollTop).toBe(20);
    await act(async () => { pointer(window, "pointerup", { clientX: 310, clientY: 290 }); });
    // Card top = 290 − 20 (grab offset) = 270 → 10px below the 23h line of the newly revealed cell
    // (no vertical padding) → nearest quarter :15, still inside the 23h cell.
    expect(onDrop).toHaveBeenCalledWith("lesson-1", expect.objectContaining({ startTime: "23:15" }));
    expect(rafCallbacks.size).toBe(0);
  });
  it("clones the original lesson, snaps magnetically to quarter hours and returns after a cancelled save", async () => {
    let rejectDrop!: (success: boolean) => void;
    const onDrop = vi.fn(() => new Promise<boolean>((resolve) => { rejectDrop = resolve; }));
    await act(async () => { root.render(createElement(Harness, { onDrop })); });
    const source = container.querySelector<HTMLElement>("#lesson")!;
    cell = container.querySelector<HTMLDivElement>("#target")!;
    source.getBoundingClientRect = () => ({ left: 100, top: 100, width: 160, height: 80, right: 260, bottom: 180, x: 100, y: 100, toJSON: () => ({}) }) as DOMRect;
    cell.getBoundingClientRect = () => ({ left: 300, top: 100, width: 180, height: 64, right: 480, bottom: 164, x: 300, y: 100, toJSON: () => ({}) }) as DOMRect;
    document.elementFromPoint = vi.fn(() => cell);

    await startMouseDrag();
    const preview = document.querySelector<HTMLElement>("[data-calendar-drag-preview]")!;
    expect(preview.textContent).toContain("Julia · English");
    // Grabbed 20px below its top; card top 112 → 12px below the hour line → snaps to :15 (13.5px per quarter).
    expect(preview.textContent).toContain("16:15–17:15");
    expect(preview.textContent).not.toContain("2026-11-06");
    expect(preview.textContent).not.toContain("60 min");
    expect(preview.style.transform).toBe("translate3d(304px, 113.5px, 0)"); // the card itself sits on :15 (25% of the row)

    await act(async () => { pointer(window, "pointermove", { clientX: 310, clientY: 148 }); });
    await act(async () => { flushRaf(); });
    expect(preview.textContent).toContain("16:30–17:30");
    expect(preview.style.transform).toBe("translate3d(304px, 127px, 0)"); // jumped to :30 (exactly halfway)

    await act(async () => { pointer(window, "pointerup", { clientX: 310, clientY: 148 }); });
    expect(onDrop).toHaveBeenCalledWith("lesson-1", expect.objectContaining({ date: "2026-11-06", startTime: "16:30" }));
    expect(preview.style.transform).toBe("translate3d(304px, 127px, 0)"); // stays where it was shown
    expect(preview.dataset.dragPhase).toBe("pending");
    expect(preview.textContent).toContain("Saving new time...");

    await act(async () => { rejectDrop(false); });
    expect(preview.dataset.dragPhase).toBe("returning");
    expect(preview.textContent).toContain("10:00–11:00");
    expect(preview.textContent).not.toContain("16:30–17:30");
    expect(preview.style.transform).toBe("translate3d(100px, 100px, 0)");
    expect(preview.style.transition).toContain(`${WEEK_DRAG_TRANSITION_MS}ms`);
    await act(async () => { vi.advanceTimersByTime(WEEK_DRAG_TRANSITION_MS); });
    expect(document.querySelector("[data-calendar-drag-preview]")).toBeNull();
  });

  it("settles into the destination after a successful save without issuing another drop", async () => {
    const onDrop = vi.fn().mockResolvedValue(true);
    await act(async () => { root.render(createElement(Harness, { onDrop })); });
    const source = container.querySelector<HTMLElement>("#lesson")!;
    cell = container.querySelector<HTMLDivElement>("#target")!;
    source.getBoundingClientRect = () => ({ left: 100, top: 100, width: 160, height: 80, right: 260, bottom: 180, x: 100, y: 100, toJSON: () => ({}) }) as DOMRect;
    cell.getBoundingClientRect = () => ({ left: 300, top: 100, width: 180, height: 64, right: 480, bottom: 164, x: 300, y: 100, toJSON: () => ({}) }) as DOMRect;
    document.elementFromPoint = vi.fn(() => cell);

    await startMouseDrag();
    await act(async () => { pointer(window, "pointerup", { clientX: 310, clientY: 132 }); });
    const preview = document.querySelector<HTMLElement>("[data-calendar-drag-preview]")!;
    expect(preview.dataset.dragPhase).toBe("settling");
    expect(preview.style.transform).toBe("translate3d(304px, 100px, 0)"); // cell top: no vertical padding
    expect(preview.textContent).toContain("Time updated");
    expect(onDrop).toHaveBeenCalledTimes(1);
  });

  it("cancels a short touch movement for scrolling and starts only after a long press", async () => {
    const onDrop = vi.fn().mockResolvedValue(false);
    await act(async () => { root.render(createElement(Harness, { onDrop })); });
    const source = container.querySelector<HTMLElement>("#lesson")!;
    cell = container.querySelector<HTMLDivElement>("#target")!;
    source.getBoundingClientRect = () => ({ left: 100, top: 100, width: 160, height: 80, right: 260, bottom: 180, x: 100, y: 100, toJSON: () => ({}) }) as DOMRect;
    cell.getBoundingClientRect = () => ({ left: 300, top: 100, width: 180, height: 64, right: 480, bottom: 164, x: 300, y: 100, toJSON: () => ({}) }) as DOMRect;
    document.elementFromPoint = vi.fn(() => cell);

    const touchMove = () => { const event = new Event("touchmove", { bubbles: true, cancelable: true }); window.dispatchEvent(event); return event; };
    await act(async () => { pointer(source, "pointerdown", { pointerType: "touch" }); });
    // Before the hold the finger still scrolls the page/grid.
    expect(touchMove().defaultPrevented).toBe(false);
    const scrollMove = await act(async () => pointer(window, "pointermove", { pointerType: "touch", clientX: 110, clientY: 145 }));
    expect(scrollMove.defaultPrevented).toBe(false);
    await act(async () => { vi.advanceTimersByTime(WEEK_DRAG_TOUCH_HOLD_MS); });
    expect(document.querySelector("[data-calendar-drag-preview]")).toBeNull();

    await act(async () => { pointer(source, "pointerdown", { pointerType: "touch" }); });
    await act(async () => { vi.advanceTimersByTime(WEEK_DRAG_TOUCH_HOLD_MS); });
    expect(document.querySelector("[data-calendar-drag-preview]")).not.toBeNull();
    // Armed: native panning is blocked so the browser does not cancel the pointer mid-drag.
    expect(touchMove().defaultPrevented).toBe(true);
    await act(async () => { pointer(window, "pointermove", { pointerType: "touch", clientX: 310, clientY: 132 }); });
    await act(async () => { pointer(window, "pointerup", { pointerType: "touch", clientX: 310, clientY: 132 }); });
    expect(onDrop).toHaveBeenCalledTimes(1);
  });

  it("uses no transition animation when reduced motion is requested", async () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() });
    const onDrop = vi.fn().mockResolvedValue(true);
    await act(async () => { root.render(createElement(Harness, { onDrop })); });
    const source = container.querySelector<HTMLElement>("#lesson")!;
    cell = container.querySelector<HTMLDivElement>("#target")!;
    source.getBoundingClientRect = () => ({ left: 100, top: 100, width: 160, height: 80, right: 260, bottom: 180, x: 100, y: 100, toJSON: () => ({}) }) as DOMRect;
    cell.getBoundingClientRect = () => ({ left: 300, top: 100, width: 180, height: 64, right: 480, bottom: 164, x: 300, y: 100, toJSON: () => ({}) }) as DOMRect;
    document.elementFromPoint = vi.fn(() => cell);

    await startMouseDrag();
    await act(async () => { pointer(window, "pointerup", { clientX: 310, clientY: 132 }); });
    const preview = document.querySelector<HTMLElement>("[data-calendar-drag-preview]")!;
    expect(preview.style.transition).toBe("none");
    await act(async () => { vi.advanceTimersByTime(0); });
    expect(document.querySelector("[data-calendar-drag-preview]")).toBeNull();
  });
});
