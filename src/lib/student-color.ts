import { supabase } from "@/lib/supabase";
import { BRAND_COLOR_PALETTE, type BrandColorKey } from "@/lib/brand-colors";

/**
 * Student identification color (students.color_key) — a visual preference saved on its own.
 * Only this column is written, scoped to the student and the teacher (RLS still applies); nothing
 * else of the student (name, contacts, package, agreement, invoices, schedules) is sent or touched.
 */

export function isStudentColorKey(value: unknown): value is BrandColorKey {
  return typeof value === "string" && value in BRAND_COLOR_PALETTE;
}

export async function updateStudentColor(input: { teacherId: string; studentId: string; colorKey: BrandColorKey }): Promise<BrandColorKey> {
  if (!isStudentColorKey(input.colorKey)) throw new Error("INVALID_STUDENT_COLOR");
  const { data, error } = await supabase
    .from("students")
    .update({ color_key: input.colorKey })
    .eq("id", input.studentId)
    .eq("teacher_id", input.teacherId)
    .select("id, color_key")
    .single();
  if (error) throw Object.assign(new Error(error.message || "student_color_save_failed"), { code: error.code });
  const saved = (data as { color_key?: string } | null)?.color_key;
  if (!isStudentColorKey(saved) || saved !== input.colorKey) throw new Error("STUDENT_COLOR_READBACK_FAILED");
  return saved;
}

export type ColorSaveStatus = "idle" | "saving" | "error";

/**
 * Latest-wins autosave for one value (pure scheduling, no React):
 * - rapid requests are coalesced by a short debounce;
 * - only one save runs at a time; a newer choice made meanwhile is saved right after it;
 * - the value that stays saved is always the last one requested;
 * - when the last requested value fails, onFailed receives the last value confirmed by the server.
 */
export function createLatestWinsSaver<T>({
  initial, save, delayMs = 250, onStatus, onConfirmed, onFailed,
}: {
  initial: T;
  save: (value: T) => Promise<unknown>;
  delayMs?: number;
  onStatus?: (status: ColorSaveStatus) => void;
  onConfirmed?: (value: T) => void;
  onFailed?: (lastConfirmed: T, failedValue: T, error: unknown) => void;
}) {
  let confirmed = initial;
  let desired = initial;
  let inFlight = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    timer = null;
    if (inFlight) return;
    if (desired === confirmed) { onStatus?.("idle"); return; }
    const value = desired;
    inFlight = true;
    onStatus?.("saving");
    save(value).then(
      () => {
        inFlight = false;
        confirmed = value;
        if (desired !== confirmed) flush();
        else { onConfirmed?.(value); onStatus?.("idle"); }
      },
      (error) => {
        inFlight = false;
        // A newer choice is waiting: try it instead of reverting.
        if (desired !== value) { flush(); return; }
        desired = confirmed;
        onFailed?.(confirmed, value, error);
        onStatus?.("error");
      },
    );
  };

  return {
    request(value: T) {
      desired = value;
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, delayMs);
    },
    /** Saves a pending choice right away (e.g. before switching to another student). */
    flushNow() {
      if (timer) { clearTimeout(timer); flush(); }
    },
    get confirmed() { return confirmed; },
    /** Last value chosen (what the interface shows). */
    get desired() { return desired; },
    /** True while a choice is waiting for the debounce, being saved, or not yet confirmed. */
    get pending() { return timer !== null || inFlight || desired !== confirmed; },
    /**
     * Leaving this student (or the page): the pending choice is saved right away and the running
     * sequence finishes on its own, so the teacher's last choice is never dropped and a failure still
     * reports its rollback.
     */
    dispose() {
      if (timer) { clearTimeout(timer); flush(); }
    },
  };
}

// ---------------------------------------------------------------------------
// One saver per student for the whole session (outside React): reopening a student or switching
// between students keeps the order of that student's saves, so the last choice always wins.
// ---------------------------------------------------------------------------

export interface StudentColorListener {
  status?: (status: ColorSaveStatus) => void;
  failed?: (lastConfirmed: string, failedColor: string) => void;
}
export interface StudentColorHandlers {
  /** Saved and confirmed by the server. */
  confirmed?: (teacherId: string, studentId: string, color: string) => void;
  /** Last choice not saved: restore lastConfirmed. `shown` = an open color field already shows the error. */
  failed?: (teacherId: string, studentId: string, lastConfirmed: string, failedColor: string, shown: boolean) => void;
}

interface StudentColorEntry {
  saver: ReturnType<typeof createLatestWinsSaver<string>>;
  status: ColorSaveStatus;
  subscribe: (listener: StudentColorListener) => () => void;
}

const savers = new Map<string, StudentColorEntry>();
let handlers: StudentColorHandlers = {};
let unloadGuardInstalled = false;

export function setStudentColorHandlers(next: StudentColorHandlers) {
  handlers = next;
}

export function studentColorSaver(teacherId: string, studentId: string, savedColor: string): StudentColorEntry {
  const key = `${teacherId}:${studentId}`;
  const existing = savers.get(key);
  if (existing) return existing;
  installUnloadGuard();
  const listeners = new Set<StudentColorListener>();
  const entry: StudentColorEntry = {
    status: "idle",
    saver: createLatestWinsSaver<string>({
      initial: savedColor,
      save: (color) => updateStudentColor({ teacherId, studentId, colorKey: color as BrandColorKey }),
      onStatus: (status) => { entry.status = status; listeners.forEach((l) => l.status?.(status)); },
      onConfirmed: (color) => handlers.confirmed?.(teacherId, studentId, color),
      onFailed: (lastConfirmed, failedColor, error) => {
        console.error("[Students] Color autosave failed:", error);
        listeners.forEach((l) => l.failed?.(lastConfirmed, failedColor));
        handlers.failed?.(teacherId, studentId, lastConfirmed, failedColor, listeners.size > 0);
      },
    }),
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
  savers.set(key, entry);
  return entry;
}

/** Latest color chosen for a student in this session (pending or confirmed), if any. */
export function latestStudentColor(teacherId: string | undefined, studentId: string): string | undefined {
  return teacherId ? savers.get(`${teacherId}:${studentId}`)?.saver.desired : undefined;
}

export function hasPendingStudentColorSaves(): boolean {
  for (const entry of savers.values()) if (entry.saver.pending) return true;
  return false;
}

export function flushStudentColorSaves() {
  for (const entry of savers.values()) entry.saver.flushNow();
}

/**
 * Leaving the tab: a pending choice is sent right away. If a save is still running when the page
 * is being closed, the browser's standard "changes may not be saved" prompt is shown — sending after
 * the tab is gone cannot be guaranteed, so the teacher is never left with a silent loss.
 */
function installUnloadGuard() {
  if (unloadGuardInstalled || typeof window === "undefined") return;
  unloadGuardInstalled = true;
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushStudentColorSaves(); });
  window.addEventListener("beforeunload", (event) => {
    flushStudentColorSaves();
    if (hasPendingStudentColorSaves()) { event.preventDefault(); event.returnValue = ""; }
  });
}
