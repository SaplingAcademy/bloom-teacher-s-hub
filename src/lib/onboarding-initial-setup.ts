import { supabase } from "@/lib/supabase";
import { saveMonthlyGoal } from "@/lib/growth-engine";
import { createTeacherTimeOffBatch } from "@/lib/time-off-engine";

/** Package row exactly as the onboarding stores it (teacher_id is set by the database). */
export interface OnboardingPackageRow {
  name: string;
  price: number;
  lessons?: number | null;
  lesson_duration_minutes?: number | null;
  frequency?: string | null;
  default_installment_count?: number | null;
  billing_model?: string | null;
  billing_duration_type?: string | null;
  contract_duration_months?: number | null;
  /** Payment methods joined by " | " (packages.method); ignored by databases without 20261229120000. */
  method?: string | null;
}

export interface OnboardingTimeOffRow {
  start_date: string;
  end_date: string;
  title?: string;
}

export interface OnboardingInitialSetup {
  packages: OnboardingPackageRow[];
  /** Monthly revenue goal in reais; null = goal not defined (nothing is written). */
  monthlyGoal: number | null;
  timeOff: OnboardingTimeOffRow[];
}

/** Missing RPC (migration 20261213120000 not applied yet) → the legacy direct writes are used. */
export function isInitialSetupRpcMissing(
  error: { code?: string; message?: string } | null,
): boolean {
  return (
    error?.code === "PGRST202" ||
    error?.code === "42883" ||
    /could not find the function/i.test(error?.message ?? "")
  );
}

/**
 * Writes the onboarding's initial packages, monthly goal and days off for the signed-in teacher
 * through `bloom_onboarding_initial_setup` (must run BEFORE profiles.onboarding_completed = true).
 * The database decides everything: teacher_id is auth.uid(), and an account without a valid
 * subscription (with the write block on) may only record this first setup. Errors are returned,
 * never turned into success.
 */
export async function saveOnboardingInitialSetup(
  teacherId: string,
  setup: OnboardingInitialSetup,
): Promise<{ success: boolean; error?: string }> {
  const hasWork =
    setup.packages.length > 0 || setup.monthlyGoal !== null || setup.timeOff.length > 0;
  if (!hasWork) return { success: true };

  const call = (packages: OnboardingPackageRow[]) =>
    supabase.rpc("bloom_onboarding_initial_setup", {
      p_packages: packages,
      p_monthly_goal: setup.monthlyGoal,
      p_time_off: setup.timeOff.map((p) => ({ ...p, type: "Férias" })),
    });
  let { error } = await call(setup.packages);
  // A database whose packages.lessons is still NOT NULL (20261229120000 not applied) refuses an
  // empty lesson count; the whole call was rolled back, so it is retried once without that key.
  if (error && isLessonsNotNullViolation(error) && setup.packages.some((p) => p.lessons == null)) {
    ({ error } = await call(setup.packages.map(withoutEmptyLessons)));
  }
  if (!error) return { success: true };
  if (!isInitialSetupRpcMissing(error)) return { success: false, error: error.message };
  return legacyInitialSetup(teacherId, setup);
}

/** NOT NULL violation on packages.lessons (database without migration 20261229120000). */
export function isLessonsNotNullViolation(error: { code?: string; message?: string } | null): boolean {
  return error?.code === "23502" && /lessons/i.test(error?.message ?? "");
}

function withoutEmptyLessons(pkg: OnboardingPackageRow): OnboardingPackageRow {
  if (pkg.lessons != null) return pkg;
  const { lessons: _omit, ...rest } = pkg;
  return rest;
}

/** Previous behaviour (direct writes under RLS), kept until the migration is applied. */
async function legacyInitialSetup(
  teacherId: string,
  setup: OnboardingInitialSetup,
): Promise<{ success: boolean; error?: string }> {
  if (setup.packages.length > 0) {
    const rows = (packages: OnboardingPackageRow[]) =>
      packages.map((pkg) => ({ ...pkg, teacher_id: teacherId, method: pkg.method || "Pix" }));
    let { error } = await supabase.from("packages").insert(rows(setup.packages));
    if (error && isLessonsNotNullViolation(error)) {
      ({ error } = await supabase.from("packages").insert(rows(setup.packages.map(withoutEmptyLessons))));
    }
    if (error) console.warn("[Onboarding] Packages insert warning:", error.message);
  }
  if (setup.monthlyGoal !== null) {
    const goalRes = await saveMonthlyGoal(teacherId, setup.monthlyGoal);
    if (!goalRes.success)
      return { success: false, error: goalRes.error || "monthly goal save failed" };
  }
  if (setup.timeOff.length > 0) {
    const offRes = await createTeacherTimeOffBatch(
      teacherId,
      setup.timeOff.map((p) => ({
        startDate: p.start_date,
        endDate: p.end_date,
        type: "Férias" as const,
        title: p.title,
      })),
    );
    if (!offRes.success) console.warn("[Onboarding] Time off save warning:", offRes.error);
  }
  return { success: true };
}
