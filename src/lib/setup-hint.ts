import { supabase } from "@/lib/supabase";

/**
 * "Termine de personalizar sua Bloom" hint on Today (presentation only). Dismissing it never
 * completes or changes onboarding: it only hides this reminder for the teacher.
 * Persistence: `settings.today_setup_hint_dismissed_at` (survives refresh, sign-in again and other
 * devices) plus a per-account browser marker (user-storage) as a shortcut and the fallback while
 * the column is not installed or the teacher has no settings row.
 */
export const SETUP_HINT_STORAGE_BASE = "bloom.today.setupHintDismissed";
export const SETUP_HINT_QUERY_KEY = (teacherId: string | undefined) => ["today-setup-hint", teacherId] as const;

const isMissingColumn = (error: { code?: string; message?: string }) =>
  error.code === "42703" ||
  error.code === "PGRST204" ||
  (!error.code &&
    /today_setup_hint_dismissed_at/.test(error.message ?? "") &&
    /does not exist|could not find/i.test(error.message ?? ""));

/** true = dismissed in the account; false = not dismissed (or no settings row / column yet). */
export async function fetchSetupHintDismissed(teacherId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("settings")
    .select("today_setup_hint_dismissed_at")
    .eq("teacher_id", teacherId)
    .maybeSingle();
  if (error) {
    if (isMissingColumn(error)) return false;
    throw error;
  }
  return Boolean((data as { today_setup_hint_dismissed_at?: string | null } | null)?.today_setup_hint_dismissed_at);
}

export type SetupHintDismissResult = "saved" | "local";

/** Records the dismissal in the teacher's settings row (never creates rows or touches other columns). */
export async function dismissSetupHint(teacherId: string): Promise<SetupHintDismissResult> {
  const { data, error } = await supabase
    .from("settings")
    .update({ today_setup_hint_dismissed_at: new Date().toISOString() })
    .eq("teacher_id", teacherId)
    .select("teacher_id");
  if (error) {
    if (isMissingColumn(error)) return "local";
    throw error;
  }
  return Array.isArray(data) && data.length > 0 ? "saved" : "local";
}

/** Shown only while onboarding is not completed (or was skipped) and the hint was not dismissed. */
export function shouldShowSetupHint(input: {
  onboardingCompleted: boolean | null | undefined;
  onboardingStatus: string | null | undefined;
  dismissedInAccount: boolean | undefined;
  dismissedOnDevice: boolean;
}): boolean {
  const pending = !input.onboardingCompleted || input.onboardingStatus === "skipped";
  if (!pending || input.dismissedOnDevice) return false;
  // wait for the account read: never flash the hint before knowing it was dismissed elsewhere
  return input.dismissedInAccount === false;
}
