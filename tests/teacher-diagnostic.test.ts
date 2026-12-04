import { describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase", () => ({ supabase: { rpc } }));
import { DIAGNOSTIC_STEPS, OBJECTIVE_QUESTIONS, diagnosticsCsv, distribution, type DiagnosticRow } from "../src/lib/teacher-diagnostic";

const full = {
  experience: "3_5", main_activity: "yes", students: "6_10", team: "solo",
  student_info_tools: ["spreadsheet"], payment_tracking: ["bank"], makeup_control: "agenda", admin_tools: "planilha",
  pain_points: ["payments", "collections"], eliminate_one: "cobrar", most_time: "agenda", avoided_task: "não", forgot_info: "no",
  admin_hours: "1_2", day_organization: "agenda", prioritization: "prazo", admin_control: 6,
  business_view: "partly", professionalism: 5, improve: "organizar", wish: "nada",
};

describe("diagnostic structure (admin, read-only)", () => {
  it("has the 5 steps: 22 numbered questions plus the Q14 follow-up", () => {
    expect(DIAGNOSTIC_STEPS.map((s) => s.key)).toEqual(["profile", "lessons", "difficulties", "time", "expectations"]);
    expect(DIAGNOSTIC_STEPS.flatMap((s) => s.questions)).toHaveLength(23);
  });
});

describe("admin analysis", () => {
  const row = (status: DiagnosticRow["status"], answers: Record<string, unknown>, name = "Ana"): DiagnosticRow =>
    ({ teacher_id: name, full_name: name, status, current_step: 5, answers, schema_version: 1, consent_accepted_at: "c", started_at: "s", updated_at: "u", completed_at: status === "completed" ? "d" : null } as DiagnosticRow);
  it("distribution counts completed diagnostics only (multi counts each selection)", () => {
    const pains = OBJECTIVE_QUESTIONS.find((q) => q.id === "pain_points")!;
    const data = distribution([row("completed", { pain_points: ["payments", "collections"] }), row("completed", { pain_points: ["payments"] }, "Bia"), row("in_progress", { pain_points: ["materials"] }, "Caio")], pains);
    expect(data.total).toBe(2);
    expect(data.items.find((i) => i.option === "payments")!.count).toBe(2);
    expect(data.items.find((i) => i.option === "materials")!.count).toBe(0);
  });
  it("CSV has one column per question and neutralizes spreadsheet formulas", () => {
    const csv = diagnosticsCsv([row("completed", { ...full, wish: "=HYPERLINK(\"x\")", pain_points: ["payments"] })], (k) => k, (q, o) => `${q}:${o}`);
    const [header, line] = csv.split("\r\n");
    expect(header.split(",")).toHaveLength(5 + 23 + 3);
    expect(line).toContain("'=HYPERLINK");
    expect(line).toContain("pain_points:payments");
  });
});
