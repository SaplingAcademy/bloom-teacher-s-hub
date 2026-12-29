/**
 * One question per screen in /onboarding. Pure: the ordered list of questions, which ones are
 * visible for the current answers (conditional questions), navigation and the resume position.
 *
 * Each question keeps the legacy step it belonged to (1–7), so `onboarding.answers.current_step`
 * and the old `bloom.onboarding.step` key stay meaningful for code that reads them; the exact
 * screen is saved as `current_question` / `bloom.onboarding.question`.
 */

export const ONBOARDING_QUESTIONS = [
  { id: "name", step: 1 },
  { id: "languages", step: 1 },
  { id: "management", step: 1 },
  { id: "students", step: 2 },
  { id: "workingDays", step: 3 },
  { id: "sameHours", step: 3, needsWorkingDays: true },
  // Recurring pauses are configured on the hours screen (below valid hours), not on their own.
  { id: "hours", step: 3, needsWorkingDays: true },
  { id: "timeOff", step: 3, optional: true },
  { id: "lessonTypes", step: 4 },
  { id: "packages", step: 4 },
  { id: "monthlyGoal", step: 5 },
  { id: "hourlyRate", step: 5 },
  { id: "paymentMethods", step: 6 },
  { id: "contracts", step: 7 },
] as const satisfies ReadonlyArray<{ id: string; step: number; needsWorkingDays?: boolean; optional?: boolean }>;

export type OnboardingQuestionId = (typeof ONBOARDING_QUESTIONS)[number]["id"];
/** Where the teacher is: the welcome screen, one question, or the final summary. */
export type OnboardingPhase = "welcome" | OnboardingQuestionId | "summary";

type Answers = { workingDays?: readonly string[] | null };
type Question = { id: OnboardingQuestionId; step: number; needsWorkingDays?: boolean; optional?: boolean };
const ALL: readonly Question[] = ONBOARDING_QUESTIONS;

/** Screens that no longer exist, resumed on the screen that now holds their answers. */
const RETIRED_QUESTIONS: Record<string, OnboardingQuestionId> = { restBlocks: "hours" };

export function isQuestionId(value: unknown): value is OnboardingQuestionId {
  return typeof value === "string" && ALL.some((q) => q.id === value);
}

export function questionMeta(id: OnboardingQuestionId): Question {
  return ALL.find((q) => q.id === id)!;
}

/** Questions shown for these answers (the hours questions need at least one working day). */
export function visibleQuestions(data: Answers): OnboardingQuestionId[] {
  const hasDays = (data.workingDays?.length ?? 0) > 0;
  return ALL.filter((q) => !q.needsWorkingDays || hasDays).map((q) => q.id);
}

/** 1-based position among the visible questions, and their total. */
export function questionPosition(id: OnboardingQuestionId, data: Answers): { index: number; total: number } {
  const list = visibleQuestions(data);
  const at = list.indexOf(id);
  return { index: (at === -1 ? nextVisibleIndex(id, list) : at) + 1, total: list.length };
}

function nextVisibleIndex(id: OnboardingQuestionId, list: OnboardingQuestionId[]): number {
  const order = ALL.findIndex((q) => q.id === id);
  const next = list.findIndex((v) => ALL.findIndex((q) => q.id === v) > order);
  return next === -1 ? list.length - 1 : next;
}

/** Share of the questionnaire reached (0–1) for the top progress bar: question N of M = N/M. */
export function questionProgress(phase: OnboardingPhase, data: Answers): number {
  if (phase === "welcome") return 0;
  if (phase === "summary") return 1;
  const { index, total } = questionPosition(phase, data);
  return total > 0 ? Math.min(1, Math.max(0, index / total)) : 0;
}

/** Screen after `phase`: welcome → first question → … → last question → summary. */
export function nextPhase(phase: OnboardingPhase, data: Answers): OnboardingPhase {
  const list = visibleQuestions(data);
  if (phase === "welcome") return list[0];
  if (phase === "summary") return "summary";
  const order = ALL.findIndex((q) => q.id === phase);
  const next = list.find((v) => ALL.findIndex((q) => q.id === v) > order);
  return next ?? "summary";
}

/** Screen before `phase`; the first question has none (null), like the summary's last question. */
export function previousPhase(phase: OnboardingPhase, data: Answers): OnboardingPhase | null {
  const list = visibleQuestions(data);
  if (phase === "welcome") return null;
  if (phase === "summary") return list[list.length - 1];
  const order = ALL.findIndex((q) => q.id === phase);
  const before = list.filter((v) => ALL.findIndex((q) => q.id === v) < order);
  return before.length ? before[before.length - 1] : null;
}

/** Legacy step number (0 = welcome, 1–7 = questions, 8 = summary) for `current_step`. */
export function legacyStepOf(phase: OnboardingPhase): number {
  if (phase === "welcome") return 0;
  if (phase === "summary") return 8;
  return questionMeta(phase).step;
}

/**
 * Where to resume: the saved question when it is valid (moved to the next visible one if its
 * condition no longer holds), else the first question of a legacy step saved before this change.
 */
export function resumePhase(savedQuestion: unknown, legacyStep: unknown, data: Answers): OnboardingPhase | null {
  if (savedQuestion === "welcome" || savedQuestion === "summary") return savedQuestion;
  if (typeof savedQuestion === "string" && savedQuestion in RETIRED_QUESTIONS) savedQuestion = RETIRED_QUESTIONS[savedQuestion];
  const list = visibleQuestions(data);
  if (isQuestionId(savedQuestion)) {
    return list.includes(savedQuestion) ? savedQuestion : list[nextVisibleIndex(savedQuestion, list)];
  }
  const step = typeof legacyStep === "string" ? Number.parseInt(legacyStep, 10) : legacyStep;
  if (typeof step !== "number" || !Number.isInteger(step) || step < 0 || step > 8) return null;
  if (step === 0) return "welcome";
  if (step === 8) return "summary";
  return list.find((id) => questionMeta(id).step === step) ?? list[0];
}
