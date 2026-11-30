import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const update = vi.fn();
const eqTeacher = vi.fn();
const eqId = vi.fn();
const single = vi.fn();
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (table: string) => ({
      update: (payload: unknown) => {
        update(table, payload);
        return { eq: (col: string, val: string) => { eqId(col, val); return { eq: (c2: string, v2: string) => { eqTeacher(c2, v2); return { select: () => ({ single }) }; } }; } };
      },
    }),
  },
}));

import { createLatestWinsSaver, hasPendingStudentColorSaves, isStudentColorKey, latestStudentColor, setStudentColorHandlers, studentColorSaver, updateStudentColor } from "../src/lib/student-color";

describe("updateStudentColor", () => {
  beforeEach(() => { update.mockReset(); eqTeacher.mockReset(); eqId.mockReset(); single.mockReset(); });
  it("writes ONLY students.color_key, scoped to the student and the teacher", async () => {
    single.mockResolvedValue({ data: { id: "S1", color_key: "sage" }, error: null });
    await expect(updateStudentColor({ teacherId: "T1", studentId: "S1", colorKey: "sage" })).resolves.toBe("sage");
    expect(update).toHaveBeenCalledWith("students", { color_key: "sage" });
    expect(eqId).toHaveBeenCalledWith("id", "S1");
    expect(eqTeacher).toHaveBeenCalledWith("teacher_id", "T1");
  });
  it("fails on database errors and on an unexpected read-back; rejects unknown colors before any request", async () => {
    single.mockResolvedValue({ data: null, error: { message: "network", code: "08006" } });
    await expect(updateStudentColor({ teacherId: "T1", studentId: "S1", colorKey: "sage" })).rejects.toThrow("network");
    single.mockResolvedValue({ data: { id: "S1", color_key: "moss" }, error: null });
    await expect(updateStudentColor({ teacherId: "T1", studentId: "S1", colorKey: "sage" })).rejects.toThrow("STUDENT_COLOR_READBACK_FAILED");
    update.mockReset();
    await expect(updateStudentColor({ teacherId: "T1", studentId: "S1", colorKey: "pink" as never })).rejects.toThrow("INVALID_STUDENT_COLOR");
    expect(update).not.toHaveBeenCalled();
    expect(isStudentColorKey("terracotta")).toBe(true);
    expect(isStudentColorKey("pink")).toBe(false);
  });
});

describe("createLatestWinsSaver", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const deferred = () => { let resolve!: () => void; let reject!: (e: unknown) => void; const p = new Promise<void>((r, j) => { resolve = r; reject = j; }); return { p, resolve, reject }; };

  it("coalesces rapid choices into one request with the last value", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const onConfirmed = vi.fn();
    const s = createLatestWinsSaver({ initial: "default", save, delayMs: 200, onConfirmed });
    s.request("moss"); s.request("sage"); s.request("terracotta");
    await vi.advanceTimersByTimeAsync(200);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith("terracotta");
    expect(onConfirmed).toHaveBeenCalledWith("terracotta");
  });

  it("never runs two saves at once; a choice made during a save is saved right after it (last wins)", async () => {
    const first = deferred();
    const save = vi.fn().mockReturnValueOnce(first.p).mockResolvedValue(undefined);
    const s = createLatestWinsSaver({ initial: "default", save, delayMs: 100 });
    s.request("moss"); await vi.advanceTimersByTimeAsync(100);
    s.request("olive"); await vi.advanceTimersByTimeAsync(100);
    expect(save).toHaveBeenCalledTimes(1);
    first.resolve(); await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith("olive");
    expect(s.confirmed).toBe("olive");
  });

  it("skips the request when the choice returns to the saved value", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const s = createLatestWinsSaver({ initial: "sage", save, delayMs: 100 });
    s.request("moss"); s.request("sage");
    await vi.advanceTimersByTimeAsync(100);
    expect(save).not.toHaveBeenCalled();
  });

  it("on failure of the last choice, reports the last value confirmed by the server (rollback) and allows retrying", async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    const onFailed = vi.fn(); const statuses: string[] = [];
    const s = createLatestWinsSaver({ initial: "sage", save, delayMs: 100, onFailed, onStatus: (x) => statuses.push(x) });
    s.request("terracotta"); await vi.advanceTimersByTimeAsync(100);
    expect(onFailed).toHaveBeenCalledWith("sage", "terracotta", expect.any(Error));
    expect(statuses).toEqual(["saving", "error"]);
    s.request("terracotta"); await vi.advanceTimersByTimeAsync(100);
    expect(s.confirmed).toBe("terracotta");
  });

  it("a failed intermediate save does not revert a newer choice", async () => {
    const first = deferred();
    const save = vi.fn().mockReturnValueOnce(first.p).mockResolvedValue(undefined);
    const onFailed = vi.fn();
    const s = createLatestWinsSaver({ initial: "default", save, delayMs: 100, onFailed });
    s.request("moss"); await vi.advanceTimersByTimeAsync(100);
    s.request("sand"); await vi.advanceTimersByTimeAsync(100);
    first.reject(new Error("timeout")); await vi.advanceTimersByTimeAsync(0);
    expect(onFailed).not.toHaveBeenCalled();
    expect(save).toHaveBeenLastCalledWith("sand");
    expect(s.confirmed).toBe("sand");
  });
});

describe("studentColorSaver (one saver per student for the session)", () => {
  beforeEach(() => { vi.useFakeTimers(); single.mockReset(); update.mockReset(); });
  afterEach(() => vi.useRealTimers());

  it("reopening the same student reuses its saver (order kept); the latest choice is exposed; pending is tracked", async () => {
    single.mockImplementation(async () => ({ data: { id: "R1", color_key: (update.mock.calls.at(-1)?.[1] as { color_key: string }).color_key }, error: null }));
    const a = studentColorSaver("T1", "R1", "default");
    expect(studentColorSaver("T1", "R1", "moss")).toBe(a);
    expect(studentColorSaver("T2", "R1", "default")).not.toBe(a);
    a.saver.request("sage");
    expect(latestStudentColor("T1", "R1")).toBe("sage");
    expect(hasPendingStudentColorSaves()).toBe(true);
    await vi.advanceTimersByTimeAsync(300);
    expect(update).toHaveBeenLastCalledWith("students", { color_key: "sage" });
    expect(a.saver.confirmed).toBe("sage");
    expect(latestStudentColor(undefined, "R1")).toBeUndefined();
  });

  it("reports results to the page handlers; `shown` tells whether an open field already displays the error", async () => {
    const confirmed = vi.fn(); const failed = vi.fn();
    setStudentColorHandlers({ confirmed, failed });
    const e = studentColorSaver("T1", "R2", "default");
    single.mockResolvedValueOnce({ data: { id: "R2", color_key: "olive" }, error: null });
    e.saver.request("olive"); await vi.advanceTimersByTimeAsync(300);
    expect(confirmed).toHaveBeenCalledWith("T1", "R2", "olive");
    single.mockResolvedValueOnce({ data: null, error: { message: "offline" } });
    e.saver.request("sand"); await vi.advanceTimersByTimeAsync(300);
    expect(failed).toHaveBeenLastCalledWith("T1", "R2", "olive", "sand", false);
    const unsubscribe = e.subscribe({});
    single.mockResolvedValueOnce({ data: null, error: { message: "offline" } });
    e.saver.request("moss"); await vi.advanceTimersByTimeAsync(300);
    expect(failed).toHaveBeenLastCalledWith("T1", "R2", "olive", "moss", true);
    unsubscribe();
    expect(latestStudentColor("T1", "R2")).toBe("olive");
  });
});
