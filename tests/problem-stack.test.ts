import { describe, expect, it } from "vitest";
import { problemStackDecoEntering, problemStackDecoPose, problemStackActive, problemStackCardPose, problemStackRestY, problemStackSpring, problemStackTarget } from "../src/lib/problem-stack";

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
  it("illustrations slide in from the edges but leave by fading in place, without jumps, both ways", () => {
    const deco = { dx: -1, dy: -0.4, depth: 1 };
    // scrolling down from problem 1 to 2: problem 1 was fully shown → leaving, problem 2 hidden → entering
    let e1 = problemStackDecoEntering(1, 1, true);
    let e2 = problemStackDecoEntering(2, 1, true);
    expect([e1, e2]).toEqual([false, true]);
    const leaving = problemStackDecoPose(1, 1.2, deco, 1440, 900, e1);
    expect([leaving.x, leaving.y]).toEqual([0, 0]);
    expect(leaving.opacity).toBeGreaterThan(0);
    expect(leaving.opacity).toBeLessThan(1);
    expect(problemStackDecoPose(1, 1.4, deco, 1440, 900, e1).opacity).toBe(0); // gone before the incoming settle
    const incoming = problemStackDecoPose(2, 1.6, deco, 1440, 900, e2);
    expect(Math.abs(incoming.x)).toBeGreaterThan(0);
    // fade-out is continuous with the shown state (no jump when it starts)
    expect(problemStackDecoPose(1, 1.0001, deco, 1440, 900, false).opacity).toBeCloseTo(1, 3);
    // scrolling back up from 2 to 1: now problem 2 leaves in place and problem 1 slides back in
    e2 = problemStackDecoEntering(2, 2, e2);
    e1 = problemStackDecoEntering(1, 2, e1);
    expect([e1, e2]).toEqual([true, false]);
    expect(problemStackDecoPose(2, 1.8, deco, 1440, 900, e2).x).toBe(0);
    expect(Math.abs(problemStackDecoPose(1, 1.6, deco, 1440, 900, e1).x)).toBeGreaterThan(0);
    // reversing mid-way keeps the current mode (continuous)
    expect(problemStackDecoEntering(1, 1.5, false)).toBe(false);
    expect(problemStackDecoEntering(1, 1.5, true)).toBe(true);
  });
});
