import { describe, expect, it } from "vitest";
import { problemStackActive, problemStackCardPose, problemStackRestY, problemStackSpring, problemStackTarget } from "../src/lib/problem-stack";

describe("problem stack scroll math", () => {
  it("rests on each problem, holds around it and moves only mid-step; monotonic both ways", () => {
    for (let i = 0; i < 5; i++) expect(problemStackTarget(i / 4, 5)).toBeCloseTo(i, 10);
    expect(problemStackTarget(1 / 4 + 0.27 / 4, 5)).toBe(1);
    expect(problemStackTarget(1 / 4 - 0.27 / 4, 5)).toBe(1);
    let prev = -1;
    for (let p = 0; p <= 1.0001; p += 0.01) {
      const v = problemStackTarget(p, 5);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });
  it("front card in place, next waits behind, previous lifts away and is gone by mid-transition", () => {
    expect(problemStackCardPose(2, 2, 900, false)).toMatchObject({ y: 0, scale: 1, opacity: 1 });
    const next = problemStackCardPose(3, 2, 900, false);
    expect(next.y).toBe(16);
    expect(next.opacity).toBe(1);
    expect(next.z).toBeLessThan(problemStackCardPose(2, 2, 900, false).z);
    expect(problemStackCardPose(1, 1.5, 900, false).opacity).toBe(0);
    expect(problemStackCardPose(1, 1.5, 900, false).y).toBeLessThan(0);
  });
  it("spring settles and never leaves a valid front card on a fast jump", () => {
    let s = { pos: 0, vel: 0 };
    for (let k = 0; k < 300; k++) {
      s = problemStackSpring(s.pos, s.vel, 4, 5);
      expect(problemStackActive(s.pos, 5)).toBeLessThanOrEqual(4);
    }
    expect(s.pos).toBe(4);
    expect(problemStackRestY(4, 5, 100, 900 + 4 * 500, 900)).toBe(100 + 4 * 500);
  });
});
