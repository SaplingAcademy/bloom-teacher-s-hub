/**
 * Landing (/conheca) attention board (approved "palco verde" prototype): an illustrative routine whose
 * tasks appear, get prioritised and finish, in a scripted loop. Pure state transitions — the content is
 * an example, not live data.
 */

export type AttentionState = "attention" | "today" | "normal" | "done";
export type AttentionTaskId =
  | "contract"
  | "plan"
  | "billing"
  | "lesson"
  | "workspace"
  | "material"
  | "community"
  | "signature"
  | "attendance"
  | "review";

/** Example tasks; `finance` ones feed the Financeiro card. */
export const ATTENTION_TASKS: ReadonlyArray<{
  id: AttentionTaskId;
  icon: string;
  finance?: boolean;
}> = [
  { id: "contract", icon: "contract", finance: true },
  { id: "plan", icon: "plan" },
  { id: "billing", icon: "finance", finance: true },
  { id: "lesson", icon: "lesson" },
  { id: "workspace", icon: "workspace" },
  { id: "material", icon: "material" },
  { id: "community", icon: "community" },
  { id: "signature", icon: "sign", finance: true },
  { id: "attendance", icon: "attendance" },
  { id: "review", icon: "review" },
];

export type AttentionStep =
  | ["add", AttentionTaskId, AttentionState]
  | ["set", AttentionTaskId, AttentionState]
  | ["reset"];

/** The story loop: the board fills up, what matters rises, what is done settles at the end. */
export const ATTENTION_SCRIPT: readonly AttentionStep[] = [
  ["add", "lesson", "today"],
  ["add", "plan", "normal"],
  ["add", "billing", "attention"],
  ["add", "material", "normal"],
  ["add", "contract", "attention"],
  ["set", "lesson", "done"],
  ["add", "attendance", "attention"],
  ["set", "material", "done"],
  ["add", "workspace", "normal"],
  ["set", "billing", "today"],
  ["add", "community", "normal"],
  ["set", "contract", "done"],
  ["add", "signature", "attention"],
  ["set", "plan", "today"],
  ["add", "review", "normal"],
  ["set", "attendance", "done"],
  ["reset"],
];

/** Milliseconds between steps. */
export const ATTENTION_STEP_MS = 2200;
/** Rows shown at once; when full, the oldest finished task makes room. */
export const ATTENTION_MAX_ROWS = 6;

export type AttentionTask = { id: AttentionTaskId; state: AttentionState; seq: number };
export type AttentionBoard = { tasks: AttentionTask[]; seq: number };

const RANK: Record<AttentionState, number> = { attention: 0, today: 1, normal: 2, done: 3 };

export const emptyAttentionBoard = (): AttentionBoard => ({ tasks: [], seq: 0 });

/** Board after one script step (tasks kept in priority order: attention → today → this week → done). */
export function applyAttentionStep(board: AttentionBoard, step: AttentionStep): AttentionBoard {
  let { tasks, seq } = board;
  if (step[0] === "reset") return { tasks: [], seq };
  const [op, id, state] = step;
  if (op === "add") {
    if (tasks.some((t) => t.id === id)) return board;
    tasks = [...tasks, { id, state, seq: seq++ }];
    if (tasks.length > ATTENTION_MAX_ROWS) {
      const old = tasks.find((t) => t.state === "done") ?? tasks[0];
      tasks = tasks.filter((t) => t !== old);
    }
  } else {
    // a task that finishes moves behind the others that are already done
    tasks = tasks.map((t) =>
      t.id === id ? { ...t, state, seq: state === "done" ? seq++ : t.seq } : t,
    );
  }
  return { tasks: sortAttentionTasks(tasks), seq };
}

export const sortAttentionTasks = (tasks: AttentionTask[]) =>
  [...tasks].sort((a, b) => RANK[a.state] - RANK[b.state] || a.seq - b.seq);

/** Board after the first `count` steps (used for the reduced-motion static view). */
export function attentionBoardAfter(count: number): AttentionBoard {
  let board = emptyAttentionBoard();
  for (let i = 0; i < count; i++)
    board = applyAttentionStep(board, ATTENTION_SCRIPT[i % ATTENTION_SCRIPT.length]);
  return board;
}

/** Summary numbers shown by the side cards. */
export function attentionSummary(board: AttentionBoard) {
  const finance = new Set(ATTENTION_TASKS.filter((t) => t.finance).map((t) => t.id));
  return {
    attention: board.tasks.filter((t) => t.state === "attention").length,
    finance: board.tasks.filter((t) => finance.has(t.id) && t.state !== "done").length,
    done: board.tasks.filter((t) => t.state === "done").length,
    total: board.tasks.length,
  };
}
