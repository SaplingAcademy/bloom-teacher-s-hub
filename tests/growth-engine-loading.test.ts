import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, any>;
let tables: Record<string, Row[]>;
let calls: Array<{ table: string; select: string }>;
let inFlight = 0;
let maxInFlight = 0;
let failTable: string | null = null;

// Minimal PostgREST-like builder: every awaited query takes a tick, so parallel reads overlap.
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from(table: string) {
      const filters: Array<(r: Row) => boolean> = [];
      let select = "";
      const run = async (single: boolean) => {
        calls.push({ table, select });
        inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight--;
        if (failTable === table) return { data: null, error: { message: "boom", code: "500" } };
        const rows = (tables[table] || []).filter((r) => filters.every((f) => f(r)));
        return { data: single ? rows[0] ?? null : rows, error: null };
      };
      const b: any = {
        select(v: string) { select = v; return b; },
        eq(k: string, v: unknown) { filters.push((r) => r[k] === v); return b; },
        in(k: string, v: unknown[]) { filters.push((r) => v.includes(r[k])); return b; },
        order() { return b; },
        limit() { return b; },
        maybeSingle: () => run(true),
        then: (res: any, rej: any) => run(false).then(res, rej),
      };
      return b;
    },
  },
}));

import { fetchCurrentMRR, fetchEffectiveHourlyRate, fetchMonthlyGoal } from "../src/lib/growth-engine";

const T = "teacher-1";
beforeEach(() => {
  calls = []; inFlight = 0; maxInFlight = 0; failTable = null;
  tables = {
    packages: [{ id: "P1", teacher_id: T, name: "Mensal", price: 600, frequency: "monthly", lesson_duration_minutes: 60 }],
    students: [
      { id: "S1", teacher_id: T, full_name: "A", status: "Active", type: "Private", package_id: "P1" },
      { id: "S2", teacher_id: T, full_name: "B", status: "Active", type: "Private", package_id: "P1" },
    ],
    student_packages: [
      { student_id: "S1", teacher_id: T, package_id: "P1", status: "active", billing_model: "monthly", monthly_amount_cents: 60000, installment_count: 1 },
      { student_id: "S2", teacher_id: T, package_id: "P1", status: "active", billing_model: "monthly", monthly_amount_cents: 40000, installment_count: 1 },
    ],
    classes: [],
    settings: [{ teacher_id: T, default_class_duration: 60 }],
    student_schedules: [
      { id: "SS1", student_id: "S1", weekday: "Monday", start_time: "09:00", end_time: "10:00", duration_minutes: 60 },
      { id: "SS2", student_id: "S2", weekday: "Tuesday", start_time: "10:00", end_time: "11:00", duration_minutes: 60 },
    ],
    class_schedules: [],
    business_goals: [{ id: "G1", teacher_id: T, metric_name: "monthly_revenue", target_value: 8000 }],
  };
});

describe("growth data loading", () => {
  it("fetchCurrentMRR runs its four independent reads in parallel, with the same result", async () => {
    const mrr = await fetchCurrentMRR(T);
    expect(calls.map((c) => c.table).sort()).toEqual(["classes", "packages", "student_packages", "students"]);
    expect(maxInFlight).toBe(4);
    expect(mrr.totalMRR).toBe(1000);
    expect(mrr.hasBillingData).toBe(true);
  });

  it("fetchEffectiveHourlyRate reuses a given MRR (no second MRR read) and loads schedules in parallel", async () => {
    const mrr = await fetchCurrentMRR(T);
    calls = []; maxInFlight = 0;
    const hourly = await fetchEffectiveHourlyRate(T, { mrr: Promise.resolve(mrr) });
    // Only the workload reads: no MRR catalog read ("id, name, price, frequency, ...") again.
    expect(calls.some((c) => c.table === "packages" && c.select.startsWith("id, name, price"))).toBe(false);
    expect(hourly.totalMRR).toBe(1000);
    expect(hourly.weeklyTeachingMinutes).toBe(120);
    expect(hourly.mrr).toBe(mrr);
  });

  it("fetchEffectiveHourlyRate still computes MRR itself when none is given (same values)", async () => {
    const own = await fetchEffectiveHourlyRate(T);
    const mrr = await fetchCurrentMRR(T);
    const reused = await fetchEffectiveHourlyRate(T, { mrr });
    expect({ ...own, mrr: null }).toEqual({ ...reused, mrr: null });
    expect(own.effectiveHourlyRate).toBeGreaterThan(0);
  });

  it("fetchMonthlyGoal: a row is the goal, no row is null, a failed read is an error (never 'no goal')", async () => {
    await expect(fetchMonthlyGoal(T)).resolves.toEqual({ id: "G1", targetValue: 8000 });
    tables.business_goals = [];
    await expect(fetchMonthlyGoal(T)).resolves.toBeNull();
    failTable = "business_goals";
    await expect(fetchMonthlyGoal(T)).rejects.toBeTruthy();
  });
});
