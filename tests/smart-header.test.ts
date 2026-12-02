import { describe, expect, it } from "vitest";
import { HEADER_SCROLL_THRESHOLD, HEADER_TOP_ZONE, initialSmartHeader, stepSmartHeader, type SmartHeaderState } from "../src/lib/smart-header";

const run = (ys: number[], start = 0, locked = false) => ys.reduce<SmartHeaderState>((s, y) => stepSmartHeader(s, y, locked), initialSmartHeader(start));

describe("landing smart sticky header", () => {
  it("stays visible near the top and hides after an intentional scroll down", () => {
    expect(run([20, 40, 60, HEADER_TOP_ZONE]).hidden).toBe(false);
    expect(run([100, 200, 300]).hidden).toBe(true);
    expect(run([300, 600, 900, 1200], 200).hidden).toBe(true); // keeps scrolling down: stays hidden
  });

  it("ignores 1–2 px oscillations in either state", () => {
    const hidden = run([400, 800], 300);
    expect(hidden.hidden).toBe(true);
    const jitter = [799, 801, 798, 800, 799, 801].reduce((s: SmartHeaderState, y: number) => stepSmartHeader(s, y), hidden);
    expect(jitter.hidden).toBe(true);
    const shown = run([790, 780], 0);
    expect([781, 779, 782, 780].reduce((s: SmartHeaderState, y: number) => stepSmartHeader(s, y), { ...shown, hidden: false }).hidden).toBe(false);
  });

  it("shows again as soon as the visitor scrolls up on purpose, wherever they are", () => {
    const hidden = run([1000, 2000, 3000], 900);
    expect(stepSmartHeader(hidden, 3000 - (HEADER_SCROLL_THRESHOLD - 1)).hidden).toBe(true);
    expect(stepSmartHeader(hidden, 3000 - HEADER_SCROLL_THRESHOLD).hidden).toBe(false);
    // slow upward scroll in small steps accumulates
    expect([2997, 2994, 2991].reduce((s: SmartHeaderState, y: number) => stepSmartHeader(s, y), hidden).hidden).toBe(false);
    // back at the top: visible
    expect(stepSmartHeader(hidden, 0).hidden).toBe(false);
  });

  it("direction change resets the accumulated movement", () => {
    const down = run([500, 505], 495); // +10 → hidden
    expect(down.hidden).toBe(true);
    const flip = stepSmartHeader(down, 500); // -5: not enough yet
    expect(flip.hidden).toBe(true);
    expect(flip.travel).toBe(-5);
    expect(stepSmartHeader(flip, 503).travel).toBe(3); // down again restarts the count
  });

  it("never hides while locked (menu open or the header in use)", () => {
    expect(run([200, 600, 1000], 100, true).hidden).toBe(false);
  });
});
