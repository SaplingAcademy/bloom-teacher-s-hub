import type { DiceState, PickerState, ScoreState, TimerState, WidgetData, WidgetKind } from "./types";

/** Lesson dynamics placed on the board as real elements; state is saved with the element. */
export const WIDGET_SIZE: Record<WidgetKind, { w: number; h: number }> = {
  timer: { w: 280, h: 200 },
  dice: { w: 260, h: 220 },
  picker: { w: 300, h: 240 },
  score: { w: 340, h: 220 },
};

export const TEAM_COLORS = ["#2f6b4f", "#7c3aed", "#ea580c", "#2563eb"] as const;

export function newWidgetState(kind: WidgetKind, labels: { team: string }): WidgetData["state"] {
  switch (kind) {
    case "timer": return { mode: "countdown", durationMs: 5 * 60_000, elapsedMs: 0, startedAt: null } satisfies TimerState;
    case "dice": return { count: 1, values: [1], rolledAt: null } satisfies DiceState;
    case "picker": return { names: [], useStudents: true, picked: [], current: null } satisfies PickerState;
    case "score": return { teams: [0, 1].map((i) => ({ name: `${labels.team} ${i + 1}`, score: 0, color: TEAM_COLORS[i] })) } satisfies ScoreState;
  }
}

// ---- Timer: runs on the local clock; only start/pause/reset are saved (never every tick).
export function timerElapsed(state: TimerState, now: number): number {
  return state.elapsedMs + (state.startedAt !== null ? Math.max(0, now - state.startedAt) : 0);
}
export function timerDisplayMs(state: TimerState, now: number): number {
  const elapsed = timerElapsed(state, now);
  return state.mode === "countdown" ? Math.max(0, state.durationMs - elapsed) : elapsed;
}
export const timerFinished = (state: TimerState, now: number) => state.mode === "countdown" && timerElapsed(state, now) >= state.durationMs;
export const timerStart = (state: TimerState, now: number): TimerState =>
  state.startedAt !== null || timerFinished(state, now) ? state : { ...state, startedAt: now };
export const timerPause = (state: TimerState, now: number): TimerState =>
  state.startedAt === null ? state : { ...state, elapsedMs: Math.min(timerElapsed(state, now), state.mode === "countdown" ? state.durationMs : Infinity), startedAt: null };
export const timerReset = (state: TimerState): TimerState => ({ ...state, elapsedMs: 0, startedAt: null });
export function timerSetDuration(state: TimerState, minutes: number): TimerState {
  const ms = Math.round(Math.min(180, Math.max(0.25, minutes)) * 60_000);
  return { ...state, mode: "countdown", durationMs: ms, elapsedMs: 0, startedAt: null };
}
export function formatClock(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60), s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

// ---- Dice
export type Rng = () => number;
export function rollDice(state: DiceState, rng: Rng, now: number): DiceState {
  const count = Math.min(3, Math.max(1, Math.round(state.count)));
  return { count, values: Array.from({ length: count }, () => 1 + Math.floor(rng() * 6)), rolledAt: now };
}
export const setDiceCount = (state: DiceState, count: number): DiceState => {
  const n = Math.min(3, Math.max(1, Math.round(count)));
  return { ...state, count: n, values: Array.from({ length: n }, (_, i) => state.values[i] ?? 1) };
};
/** Pip positions (3×3 grid indexes) for a die face. */
export const DICE_PIPS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

// ---- Student draw: one at a time, without repeating until everyone was drawn.
export function parseNames(text: string): string[] {
  const seen = new Set<string>();
  return text.split(/[\n,;]+/).map((n) => n.trim().replace(/\s+/g, " ").slice(0, 60)).filter((n) => n && !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase())).slice(0, 200);
}
export function drawName(state: PickerState, pool: readonly string[], rng: Rng): PickerState {
  if (pool.length === 0) return { ...state, current: null };
  let remaining = pool.filter((name) => !state.picked.includes(name));
  let picked = state.picked;
  if (remaining.length === 0) { remaining = [...pool]; picked = []; } // everyone was drawn: start a new round
  const current = remaining[Math.floor(rng() * remaining.length)] ?? remaining[0];
  return { ...state, current, picked: [...picked.filter((name) => pool.includes(name)), current] };
}
export const resetDraw = (state: PickerState): PickerState => ({ ...state, picked: [], current: null });

// ---- Scoreboard
export function changeScore(state: ScoreState, index: number, delta: number): ScoreState {
  return { teams: state.teams.map((team, i) => i === index ? { ...team, score: Math.max(-999, Math.min(9999, team.score + delta)) } : team) };
}
export function addTeam(state: ScoreState, name: string): ScoreState {
  if (state.teams.length >= 4) return state;
  return { teams: [...state.teams, { name, score: 0, color: TEAM_COLORS[state.teams.length % TEAM_COLORS.length] }] };
}
export const removeTeam = (state: ScoreState, index: number): ScoreState =>
  state.teams.length <= 1 ? state : { teams: state.teams.filter((_, i) => i !== index) };
export const renameTeam = (state: ScoreState, index: number, name: string): ScoreState =>
  ({ teams: state.teams.map((team, i) => i === index ? { ...team, name: name.slice(0, 30) } : team) });
export const resetScores = (state: ScoreState): ScoreState => ({ teams: state.teams.map((team) => ({ ...team, score: 0 })) });
