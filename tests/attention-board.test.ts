import { describe, expect, it } from "vitest";
import { applyAttentionStep, ATTENTION_MAX_ROWS, ATTENTION_SCRIPT, attentionBoardAfter, attentionSummary, emptyAttentionBoard } from "../src/lib/attention-board";

describe("landing attention board (illustrative loop)", () => {
  it("keeps tasks in priority order: attention, today, this week, done", () => {
    const rank = { attention: 0, today: 1, normal: 2, done: 3 } as const;
    let b = emptyAttentionBoard();
    for (const step of ATTENTION_SCRIPT.slice(0, -1)) {
      b = applyAttentionStep(b, step);
      const ranks = b.tasks.map((t) => rank[t.state]);
      expect(ranks).toEqual([...ranks].sort((x, y) => x - y));
      expect(b.tasks.length).toBeLessThanOrEqual(ATTENTION_MAX_ROWS);
    }
  });
  it("a new attention task jumps above calmer ones; a finished one settles at the end", () => {
    const b = attentionBoardAfter(7); // … contract (attention), lesson done, attendance (attention)
    expect(b.tasks[0].state).toBe("attention");
    expect(b.tasks.map((t) => t.id).slice(0, 3)).toEqual(["billing", "contract", "attendance"]);
    expect(b.tasks.at(-1)).toMatchObject({ id: "lesson", state: "done" });
  });
  it("makes room by dropping the oldest finished task, resets at the end of the loop", () => {
    const full = attentionBoardAfter(9);
    expect(full.tasks).toHaveLength(6);
    expect(full.tasks.some((t) => t.id === "lesson")).toBe(false);
    expect(attentionBoardAfter(ATTENTION_SCRIPT.length).tasks).toHaveLength(0);
  });
  it("summarises the side cards from the board", () => {
    expect(attentionSummary(attentionBoardAfter(7))).toEqual({ attention: 3, finance: 2, done: 1, total: 6 });
  });
});
