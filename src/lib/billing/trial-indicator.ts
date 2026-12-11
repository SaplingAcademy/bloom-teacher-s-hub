import { supabase } from "@/lib/supabase";
import { TRIAL_WELCOME_QUERY_KEY } from "./trial-welcome";

/**
 * Header "Teste grátis · N/4" pill (read-only, presentation only). Everything comes from the
 * database, never from the account creation date or a counter started in the browser:
 * - the teacher's own production row in 'trialing' (set only by the verified AbacatePay webhook
 *   subscription.trial_started) with trial_ends_at, and no paid cycle yet (activated_at null);
 * - the trial length from public.billing_trial_days() (the same value the webhook uses), so the
 *   trial started at trial_ends_at − length;
 * - teacher_subscriptions.access_source, so manual Pro never shows a trial.
 * Days are consecutive 24-hour periods counted from the start of the trial (timezone independent,
 * same boundaries for every device), capped at the trial length: the start is the row's creation
 * (the checkout that started this trial) and, only without it, trial_ends_at − length. The end
 * AbacatePay reports can be later than start + length (e.g. rounded to the end of a day), so the
 * last day lasts until trial_ends_at instead of becoming "5/4" or hiding the pill before it.
 * The pill disappears at trial_ends_at. Missing or inconsistent data hides it (fail closed).
 */

/** Under the trial-welcome key, so every invalidation of the confirmed trial refreshes the pill. */
export const TRIAL_INDICATOR_QUERY_KEY = (teacherId: string | undefined) =>
  [...TRIAL_WELCOME_QUERY_KEY(teacherId), "indicator"] as const;

const DAY_MS = 86_400_000;

export interface TrialIndicatorSource {
  status: string | null;
  devMode: boolean | null;
  trialEndsAt: string | null;
  /** billing_subscriptions.created_at of the trialing row (the checkout that started it). */
  startedAt?: string | null;
  activatedAt: string | null;
  trialDays: number | null;
  accessSource: string | null;
  isSuperAdmin: boolean;
}

export interface TrialDay {
  day: number;
  total: number;
  /** When the pill must be recomputed (next day boundary or the end of the trial). */
  nextChangeAt: number;
}

export function trialDayIndicator(source: TrialIndicatorSource | null, now: Date): TrialDay | null {
  if (!source) return null;
  const { status, devMode, trialEndsAt, activatedAt, trialDays, accessSource, isSuperAdmin } = source;
  if (status !== "trialing" || devMode !== false || activatedAt !== null) return null;
  if (isSuperAdmin || accessSource === "manual") return null;
  if (trialDays === null || !Number.isInteger(trialDays) || trialDays < 1 || trialDays > 31)
    return null;
  const end = trialEndsAt ? Date.parse(trialEndsAt) : NaN;
  if (!Number.isFinite(end)) return null;
  const at = now.getTime();
  if (at >= end) return null; // expired: hidden, never "5/4"
  const recorded = source.startedAt ? Date.parse(source.startedAt) : NaN;
  const start = Number.isFinite(recorded) && recorded < end ? recorded : end - trialDays * DAY_MS;
  // a 'trialing' row has already started: before the computed start it is still day 1
  if (at < start) return { day: 1, total: trialDays, nextChangeAt: Math.min(start + DAY_MS, end) };
  const day = Math.min(trialDays, Math.floor((at - start) / DAY_MS) + 1);
  const nextChangeAt = day < trialDays ? Math.min(start + day * DAY_MS, end) : end;
  return { day, total: trialDays, nextChangeAt };
}

/** Own rows only (RLS select-own). Any read error is thrown: the pill stays hidden. */
export async function fetchTrialIndicatorSource(
  teacherId: string,
): Promise<TrialIndicatorSource | null> {
  const [trialResult, daysResult, planResult, roleResult] = await Promise.all([
    supabase
      .from("billing_subscriptions")
      .select("status, dev_mode, trial_ends_at, activated_at, created_at")
      .eq("teacher_id", teacherId)
      .eq("dev_mode", false)
      .eq("status", "trialing")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.rpc("billing_trial_days"),
    supabase
      .from("teacher_subscriptions")
      .select("access_source")
      .eq("teacher_id", teacherId)
      .maybeSingle(),
    supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", teacherId)
      .eq("role", "super_admin")
      .maybeSingle(),
  ]);
  if (trialResult.error) throw trialResult.error;
  if (!trialResult.data) return null;
  if (daysResult.error) throw daysResult.error;
  if (planResult.error) throw planResult.error;
  if (roleResult.error) throw roleResult.error;
  const row = trialResult.data as {
    status: string | null;
    dev_mode: boolean | null;
    trial_ends_at: string | null;
    activated_at: string | null;
    created_at?: string | null;
  };
  const days = Array.isArray(daysResult.data) ? daysResult.data[0] : daysResult.data;
  return {
    status: row.status,
    devMode: row.dev_mode,
    trialEndsAt: row.trial_ends_at,
    startedAt: row.created_at ?? null,
    activatedAt: row.activated_at ?? null,
    trialDays: typeof days === "number" ? days : null,
    accessSource:
      (planResult.data as { access_source?: string | null } | null)?.access_source ?? null,
    isSuperAdmin: (roleResult.data as { role?: string } | null)?.role === "super_admin",
  };
}
