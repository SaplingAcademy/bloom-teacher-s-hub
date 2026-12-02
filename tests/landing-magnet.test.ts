import { describe, expect, it } from "vitest";
import { MAGNET_MAX, MAGNET_RADIUS, magnetOffset, springStep } from "../src/lib/landing-magnet";

const len = (o: { x: number; y: number }) => Math.hypot(o.x, o.y);

describe("landing leaf magnet", () => {
  it("only pulls inside the radius (70–100px) and starts from zero, so entering never jumps", () => {
    expect(MAGNET_RADIUS).toBeGreaterThanOrEqual(70);
    expect(MAGNET_RADIUS).toBeLessThanOrEqual(100);
    expect(magnetOffset(MAGNET_RADIUS, 0)).toEqual({ x: 0, y: 0 });
    expect(magnetOffset(200, 50)).toEqual({ x: 0, y: 0 });
    expect(len(magnetOffset(MAGNET_RADIUS - 1, 0))).toBeLessThan(0.01);
  });

  it("grows as the cursor approaches, points at it and stays within 8–12px", () => {
    const far = len(magnetOffset(70, 0));
    const mid = len(magnetOffset(40, 0));
    const near = len(magnetOffset(16, 0));
    expect(far).toBeLessThan(mid);
    expect(mid).toBeLessThan(near);
    expect(MAGNET_MAX).toBeGreaterThanOrEqual(8);
    expect(MAGNET_MAX).toBeLessThanOrEqual(12);
    let peak = 0;
    for (let d = 0; d <= MAGNET_RADIUS; d += 0.5) peak = Math.max(peak, len(magnetOffset(d * 0.6, d * 0.8)));
    expect(peak).toBeLessThanOrEqual(MAGNET_MAX);
    expect(peak).toBeGreaterThan(8);
    const o = magnetOffset(-30, 40); // up-left of the cursor → moves towards it
    expect(o.x).toBeLessThan(0);
    expect(o.y).toBeGreaterThan(0);
    expect(magnetOffset(0, 0)).toEqual({ x: 0, y: 0 });
  });

  it("springs back to the resting position with only a discreet elastic overshoot", () => {
    let pos = MAGNET_MAX;
    let vel = 0;
    let undershoot = 0;
    for (let i = 0; i < 120; i++) {
      [pos, vel] = springStep(pos, vel, 0);
      undershoot = Math.min(undershoot, pos);
    }
    expect(Math.abs(pos)).toBeLessThan(0.05);
    expect(undershoot).toBeLessThan(0); // a hint of elasticity…
    expect(undershoot).toBeGreaterThan(-1); // …without exaggeration
  });
});
