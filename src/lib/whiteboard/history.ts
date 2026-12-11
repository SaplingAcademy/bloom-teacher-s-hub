import type { ElementChange } from "./types";

/** Undo/redo of element changes (post-its keep their own save flow and are not in this history). */
export interface History { past: ElementChange[][]; future: ElementChange[][] }
export const HISTORY_LIMIT = 100;
export const emptyHistory = (): History => ({ past: [], future: [] });

export function record(history: History, changes: readonly ElementChange[]): History {
  if (changes.length === 0) return history;
  return { past: [...history.past, [...changes]].slice(-HISTORY_LIMIT), future: [] };
}

/** Changes that undo the last step (inverted), and the new history. */
export function undo(history: History): { changes: ElementChange[]; history: History } | null {
  const last = history.past[history.past.length - 1];
  if (!last) return null;
  return {
    changes: last.map((c) => ({ id: c.id, before: c.after, after: c.before })).reverse(),
    history: { past: history.past.slice(0, -1), future: [last, ...history.future] },
  };
}

export function redo(history: History): { changes: ElementChange[]; history: History } | null {
  const next = history.future[0];
  if (!next) return null;
  return { changes: next, history: { past: [...history.past, next], future: history.future.slice(1) } };
}
