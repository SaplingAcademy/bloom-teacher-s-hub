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
