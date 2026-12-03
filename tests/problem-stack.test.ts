import { describe, expect, it } from "vitest";
import { problemStackDecoEntering, problemStackDecoPose, problemStackActive, problemStackCardPose, problemStackRestY, problemStackEase, problemStackGoal, problemStackSnap, problemStackTarget } from "../src/lib/problem-stack";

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
  it("eases out to the goal without ever overshooting, and settles exactly on it", () => {
    let pos = 0;
    let prevStep = Infinity;
    for (let k = 0; k < 300; k++) {
      const next = problemStackEase(pos, 4, 5);
      expect(next).toBeGreaterThanOrEqual(pos); // monotonic: no bounce back
      expect(next).toBeLessThanOrEqual(4); // never past the goal
      // decelerating (ease-out); the final settle onto the goal is below 0.0005 of a card (< 0.2 px)
      if (next !== 4) expect(next - pos).toBeLessThanOrEqual(prevStep + 1e-12);
      else expect(next - pos).toBeLessThan(0.001);
      prevStep = next - pos;
      pos = next;
    }
    expect(pos).toBe(4);
    // same from above, and never outside the list
    let down = 4;
    for (let k = 0; k < 300; k++) {
      const next = problemStackEase(down, 1, 5);
      expect(next).toBeLessThanOrEqual(down);
      expect(next).toBeGreaterThanOrEqual(1);
      down = next;
    }
    expect(down).toBe(1);
    // frame-rate independent: two 60 Hz frames ≈ one 30 Hz frame
    expect(problemStackEase(problemStackEase(0, 1, 5), 1, 5)).toBeCloseTo(problemStackEase(0, 1, 5, 2000 / 60), 10);
    expect(problemStackRestY(4, 5, 100, 900 + 4 * 500, 900)).toBe(100 + 4 * 500);
  });

  it("snap and reversal: stopping mid-change settles smoothly on the nearest card; reversing follows at once", () => {
    // scrolling down stops at 1.6 → snaps forward to 2, approached monotonically from below
    let pos = 1.6;
    let goal = problemStackGoal(1.6, problemStackSnap(1.6), 1);
    expect(goal).toEqual({ goal: 2, snapped: 2 });
    for (let k = 0; k < 200; k++) {
      const next = problemStackEase(pos, goal.goal, 5);
      expect(next).toBeGreaterThanOrEqual(pos);
      expect(next).toBeLessThanOrEqual(2);
      pos = next;
    }
    expect(pos).toBe(2); // never left between two cards
    // the visitor reverses: the snap is released and the stack heads back without a jump
    goal = problemStackGoal(1.5, goal.snapped, -1);
    expect(goal).toEqual({ goal: 1.5, snapped: null });
    const back = problemStackEase(pos, goal.goal, 5);
    expect(back).toBeLessThan(2);
    expect(2 - back).toBeLessThan(0.1); // continuous: a small first step, not a jump
    // a card resting in front stays put (no lift) while the stack eases into it
    for (let p = 1.5; p < 2; p = problemStackEase(p, 2, 5)) expect(problemStackCardPose(2, p, 900, false).y).toBeGreaterThanOrEqual(0);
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
