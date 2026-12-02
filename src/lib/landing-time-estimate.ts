/**
 * Landing page (/conheca) — weekly time estimate for tasks outside lessons.
 * Illustrative scenario for a routine with 10 students (not measured averages, not guaranteed savings).
 * Pure functions only, so the numbers are testable and independent from the UI.
 */
export const LANDING_TASKS = [
  { id: "schedule", minutes: 30 },
  { id: "messages", minutes: 50 },
  { id: "finance", minutes: 40 },
  { id: "planning", minutes: 120 },
  { id: "progress", minutes: 30 },
  { id: "students", minutes: 30 },
  { id: "materials", minutes: 50 },
  { id: "billing", minutes: 20 },
] as const;

export type LandingTaskId = (typeof LANDING_TASKS)[number]["id"];

/** Similar tasks share time: when both are chosen, the shared part counts once (finance + billing). */
const OVERLAPS: ReadonlyArray<{ a: LandingTaskId; b: LandingTaskId; minutes: number }> = [
  { a: "finance", b: "billing", minutes: 10 },
];

/** Initial selection: only "Organizar horários" (30min). */
export const LANDING_DEFAULT_SELECTION: readonly LandingTaskId[] = ["schedule"];

export function estimateWeeklyMinutes(selected: ReadonlySet<LandingTaskId>): number {
  let total = 0;
  for (const task of LANDING_TASKS) if (selected.has(task.id)) total += task.minutes;
  for (const o of OVERLAPS) if (selected.has(o.a) && selected.has(o.b)) total -= o.minutes;
  return Math.max(0, total);
}

/**
 * "3h20min" parts: under one hour only minutes ("30min", "0min"); from one hour on, always hours and
 * two-digit minutes ("4h00min", "5h10min"), so the counter keeps the same shape as it changes.
 */
export function splitDuration(totalMinutes: number): { hours: number | null; minutes: string } {
  const value = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(value / 60);
  const minutes = value % 60;
  if (hours === 0) return { hours: null, minutes: String(minutes) };
  return { hours, minutes: String(minutes).padStart(2, "0") };
}
