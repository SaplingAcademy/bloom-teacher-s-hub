import { supabase } from "@/lib/supabase";

/**
 * Diagnóstico Inicial — removed from the teacher flow (no gate, no questionnaire). Kept only so
 * admins can read the answers already collected (list_teacher_diagnostics, read-only). Question
 * ids and options mirror the stored answers. Labels live in i18n (diagnostic.q.<id>.label).
 */
export type Answers = Record<string, string | string[] | number>;

type Base = { id: string; showIf?: (answers: Answers) => boolean };
export type Question =
  | (Base & { type: "single"; options: readonly string[] })
  | (Base & { type: "multi"; options: readonly string[]; otherKey: string })
  | (Base & { type: "text"; short?: boolean })
  | (Base & { type: "scale" });

export const DIAGNOSTIC_SCHEMA_VERSION = 1;

export const DIAGNOSTIC_STEPS: readonly { key: string; questions: readonly Question[] }[] = [
  { key: "profile", questions: [
    { id: "experience", type: "single", options: ["lt1", "1_2", "3_5", "6_10", "gt10"] },
    { id: "main_activity", type: "single", options: ["yes", "no"] },
    { id: "other_activity", type: "text", short: true, showIf: (a) => a.main_activity === "no" },
    { id: "students", type: "single", options: ["0_5", "6_10", "11_20", "21_40", "gt40"] },
    { id: "team", type: "single", options: ["solo", "with_others"] },
  ] },
  { key: "lessons", questions: [
    { id: "student_info_tools", type: "multi", otherKey: "student_info_tools_other",
      options: ["paper", "spreadsheet", "google_calendar", "whatsapp", "notion", "app", "none", "other"] },
    { id: "payment_tracking", type: "multi", otherKey: "payment_tracking_other",
      options: ["spreadsheet", "notebook", "finance_app", "bank", "whatsapp", "memory", "other"] },
    { id: "makeup_control", type: "text" },
    { id: "admin_tools", type: "text" },
  ] },
  { key: "difficulties", questions: [
    { id: "pain_points", type: "multi", otherKey: "pain_points_other",
      options: ["schedule", "makeups", "payments", "collections", "forecast", "lesson_count", "student_info", "materials", "progress", "communication", "priorities", "other"] },
    { id: "eliminate_one", type: "text" },
    { id: "most_time", type: "text" },
    { id: "avoided_task", type: "text" },
    { id: "forgot_info", type: "single", options: ["yes", "no"] },
    { id: "forgot_info_detail", type: "text", showIf: (a) => a.forgot_info === "yes" },
  ] },
  { key: "time", questions: [
    { id: "admin_hours", type: "single", options: ["lt1", "1_2", "2_4", "4_6", "gt6"] },
    { id: "day_organization", type: "text" },
    { id: "prioritization", type: "text" },
    { id: "admin_control", type: "scale" },
  ] },
  { key: "expectations", questions: [
    { id: "business_view", type: "single", options: ["yes", "partly", "no"] },
    { id: "professionalism", type: "scale" },
    { id: "improve", type: "text" },
    { id: "wish", type: "text" },
  ] },
];

export const isVisible = (question: Question, answers: Answers) => !question.showIf || question.showIf(answers);

// ---- Admin analysis ----

export interface DiagnosticRow {
  teacher_id: string; full_name: string | null; status: "in_progress" | "completed"; current_step: number; answers: Answers;
  schema_version: number; consent_accepted_at: string | null; started_at: string; updated_at: string; completed_at: string | null;
}
export async function listDiagnostics(): Promise<DiagnosticRow[]> {
  const { data, error } = await supabase.rpc("list_teacher_diagnostics");
  if (error) throw error;
  return (data ?? []) as DiagnosticRow[];
}

export const OBJECTIVE_QUESTIONS = DIAGNOSTIC_STEPS.flatMap((step) => step.questions)
  .filter((q): q is Extract<Question, { type: "single" | "multi" | "scale" }> => q.type !== "text");

/** Count of each option (scales: 0–10) among completed diagnostics; multi counts each selection. */
export function distribution(rows: readonly DiagnosticRow[], question: (typeof OBJECTIVE_QUESTIONS)[number]) {
  const done = rows.filter((row) => row.status === "completed");
  const options = question.type === "scale" ? Array.from({ length: 11 }, (_, i) => String(i)) : [...question.options];
  const counts = new Map(options.map((option) => [option, 0]));
  for (const row of done) {
    const value = row.answers[question.id];
    const values = Array.isArray(value) ? value : value === undefined || value === "" ? [] : [String(value)];
    for (const v of values) if (counts.has(v)) counts.set(v, counts.get(v)! + 1);
  }
  return { total: done.length, items: options.map((option) => ({ option, count: counts.get(option)! })) };
}

/** CSV with one column per question (and "Other" details), formula-injection safe. */
export function diagnosticsCsv(rows: readonly DiagnosticRow[], label: (key: string) => string, optionLabel: (questionId: string, option: string) => string): string {
  const columns = DIAGNOSTIC_STEPS.flatMap((step) => step.questions.flatMap((q) => (q.type === "multi" ? [q.id, q.otherKey] : [q.id])));
  const cell = (value: unknown) => {
    let text = value === undefined || value === null ? "" : String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\n\r;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const header = [label("teacher"), label("status"), label("consent"), label("started"), label("completed"), ...columns.map((c) => label(`q.${c}`))];
  const lines = rows.map((row) => {
    const values = columns.map((column) => {
      const value = row.answers[column];
      const question = OBJECTIVE_QUESTIONS.find((q) => q.id === column);
      if (Array.isArray(value)) return value.map((v) => optionLabel(column, v)).join("; ");
      if (question && question.type === "single" && typeof value === "string" && value) return optionLabel(column, value);
      return value;
    });
    return [row.full_name ?? "", label(`statusValue.${row.status}`), row.consent_accepted_at ?? "", row.started_at, row.completed_at ?? "", ...values].map(cell).join(",");
  });
  return [header.map(cell).join(","), ...lines].join("\r\n");
}
