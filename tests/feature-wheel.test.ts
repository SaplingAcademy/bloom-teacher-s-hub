import { describe, expect, it } from "vitest";
import {
  featureWheelActive,
  featureWheelGoal,
  featureWheelSnap,
  featureWheelItemPose,
  featureWheelLayout,
  featureWheelRestY,
  featureWheelSpring,
  featureWheelTarget,
} from "../src/lib/feature-wheel";

const N = 10;

describe("feature wheel scroll math (approved v2 behaviour)", () => {
  it("rests exactly on each feature at i/(N-1) and covers 0…N-1", () => {
    for (let i = 0; i < N; i++) expect(featureWheelTarget(i / (N - 1), N)).toBeCloseTo(i, 10);
    expect(featureWheelTarget(-1, N)).toBe(0);
    expect(featureWheelTarget(2, N)).toBe(N - 1);
  });

  it("holds still around each feature (dead zone) and turns only in the middle of a step", () => {
    const step = 1 / (N - 1);
    expect(featureWheelTarget(3 * step + 0.29 * step, N)).toBe(3);
    expect(featureWheelTarget(3 * step - 0.29 * step, N)).toBe(3);
    const mid = featureWheelTarget(3.5 * step, N);
    expect(mid).toBeGreaterThan(3.4);
    expect(mid).toBeLessThan(3.6);
    // monotonic: scrolling up runs the sequence backwards
    let prev = -1;
    for (let p = 0; p <= 1.0001; p += 0.01) {
      const v = featureWheelTarget(p, N);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });

  it("the spring settles on the goal and never leaves a valid highlight, even on a fast jump to the end", () => {
    let s = { pos: 0, vel: 0 };
    let maxActive = 0;
    for (let k = 0; k < 400; k++) {
      s = featureWheelSpring(s.pos, s.vel, N - 1, N);
      maxActive = Math.max(maxActive, featureWheelActive(s.pos, N));
      expect(featureWheelActive(s.pos, N)).toBeGreaterThanOrEqual(0);
      expect(featureWheelActive(s.pos, N)).toBeLessThanOrEqual(N - 1);
    }
    expect(s.pos).toBe(N - 1);
    expect(maxActive).toBe(N - 1);
  });

  it("keeps the highlighted illustration upright at the 3 o'clock slot (desktop) / 6 o'clock (mobile)", () => {
    const desk = featureWheelLayout(1440, 900);
    expect(desk.mobile).toBe(false);
    const p = featureWheelItemPose(4, 4, N, desk);
    expect(p.x).toBeCloseTo(desk.cx + desk.R);
    expect(p.y).toBeCloseTo(desk.cy);
    expect(p.scale).toBe(1);
    expect(p.opacity).toBe(1);
    const mob = featureWheelLayout(390, 664);
    expect(mob.mobile).toBe(true);
    const m = featureWheelItemPose(0, 0, N, mob);
    expect(m.x).toBeCloseTo(195);
    expect(m.y).toBeCloseTo(mob.cy + mob.R);
    // neighbours stay crisp, far items fade
    expect(featureWheelItemPose(5, 4, N, desk).opacity).toBe(1);
    expect(featureWheelItemPose(8, 4, N, desk).opacity).toBe(0);
  });

  it("indicator targets map each feature to its resting scroll position", () => {
    expect(featureWheelRestY(0, N, 1000, 900 + 9 * 360, 900)).toBe(1000);
    expect(featureWheelRestY(9, N, 1000, 900 + 9 * 360, 900)).toBe(1000 + 9 * 360);
    const span = 9 * 360;
    const y = featureWheelRestY(4, N, 1000, 900 + span, 900);
    expect(featureWheelTarget((y - 1000) / span, N)).toBeCloseTo(4, 10);
  });
  it("snaps to the nearest feature when scrolling stops, without ever turning backwards", () => {
    expect(featureWheelSnap(3.4)).toBe(3);
    expect(featureWheelSnap(3.6)).toBe(4);
    expect(featureWheelSnap(3)).toBeNull();
    // stopped at 3.6 while scrolling down → held at 4
    expect(featureWheelGoal(3.6, 4, 1)).toEqual({ goal: 4, snapped: 4 });
    // keep scrolling down: stays at 4 until the scroll reaches it, then follows again
    expect(featureWheelGoal(3.8, 4, 1)).toEqual({ goal: 4, snapped: 4 });
    expect(featureWheelGoal(4, 4, 1)).toEqual({ goal: 4, snapped: null });
    // reverse (scroll up) while held at 4: released at once, follows the scroll
    expect(featureWheelGoal(3.55, 4, -1)).toEqual({ goal: 3.55, snapped: null });
    // settled back to 3 from 3.4 (snap direction -1): held; scrolling up keeps it until the scroll reaches 3
    expect(featureWheelGoal(3.4, 3, -1)).toEqual({ goal: 3, snapped: 3 });
    // scrolling down from there resumes immediately (forwards)
    expect(featureWheelGoal(3.45, 3, 1)).toEqual({ goal: 3.45, snapped: null });
    // nothing held → plain scroll-driven goal
    expect(featureWheelGoal(5.2, null, 1)).toEqual({ goal: 5.2, snapped: null });
  });
});
