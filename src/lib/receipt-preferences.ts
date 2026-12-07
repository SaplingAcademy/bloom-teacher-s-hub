/**
 * Teacher receipt preferences in `public.settings.receipt_preferences` (jsonb), read and written with
 * the session client under the existing settings RLS (teacher_id = auth.uid()). The column comes
 * from docs/migrations/20261210120000_receipt_preferences_manual.sql; until it is applied the
 * generator keeps working with defaults and reports `persisted: false` instead of failing.
 */
import { supabase } from "@/lib/supabase";
import { normalizeReceiptPreferences, type ReceiptPreferences } from "@/lib/receipt-branding";

export type ReceiptPreferencesRead =
  | { status: "ok"; prefs: ReceiptPreferences }
  | { status: "unavailable"; prefs: ReceiptPreferences }
  | { status: "error"; prefs: ReceiptPreferences };

/** Missing column (migration not applied yet): Postgres 42703 on reads, PostgREST PGRST204 on writes. */
export function isMissingReceiptColumn(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  // Only a genuinely missing column: a constraint or permission error that merely mentions the
  // column (e.g. 23514 on settings_receipt_preferences_size) is a save error, not "unavailable".
  if (error.code === "42703" || error.code === "PGRST204") return true;
  return (
    !error.code &&
    /receipt_preferences/.test(error.message ?? "") &&
    /does not exist|could not find/i.test(error.message ?? "")
  );
}

export async function fetchReceiptPreferences(teacherId: string): Promise<ReceiptPreferencesRead> {
  const { data, error } = await supabase
    .from("settings")
    .select("receipt_preferences")
    .eq("teacher_id", teacherId)
    .maybeSingle();
  if (error) {
    return {
      status: isMissingReceiptColumn(error) ? "unavailable" : "error",
      prefs: normalizeReceiptPreferences(null),
    };
  }
  return {
    status: "ok",
    prefs: normalizeReceiptPreferences(
      (data as { receipt_preferences?: unknown } | null)?.receipt_preferences,
    ),
  };
}

export type ReceiptPreferencesSave = "saved" | "unavailable" | "error";

/** Updates the teacher's settings row (creating it when missing). Never touches other columns. */
export async function saveReceiptPreferences(
  teacherId: string,
  prefs: ReceiptPreferences,
): Promise<ReceiptPreferencesSave> {
  const value = normalizeReceiptPreferences(prefs);
  const { data, error } = await supabase
    .from("settings")
    .update({ receipt_preferences: value })
    .eq("teacher_id", teacherId)
    .select("teacher_id");
  if (error) return isMissingReceiptColumn(error) ? "unavailable" : "error";
  if (data && data.length > 0) return "saved";
  const { error: insertError } = await supabase
    .from("settings")
    .insert({ teacher_id: teacherId, receipt_preferences: value });
  if (insertError) return isMissingReceiptColumn(insertError) ? "unavailable" : "error";
  return "saved";
}
