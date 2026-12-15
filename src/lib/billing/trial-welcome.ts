import { supabase } from "@/lib/supabase";
import { BLOOM_PRO_TRIAL_DAYS } from "@/lib/billing/pro-plan";

/**
 * Trial welcome pop-up (read-only). The trial is confirmed only by the verified AbacatePay
 * webhook (subscription.trial_started → billing_subscriptions.status = 'trialing'), never by the
 * checkout return. The teacher reads only the own row (RLS select-own).
 */
export const TRIAL_WELCOME_STORAGE_BASE = "bloom.trialWelcome.seen";

export const TRIAL_WELCOME_QUERY_KEY = (teacherId: string | undefined) =>
  ["trial-welcome", teacherId] as const;

export interface ConfirmedTrial {
  id: string;
  status: string | null;
  devMode: boolean | null;
  trialEndsAt: string | null;
  /** billing_subscriptions.created_at: the checkout that started this trial. */
  startedAt?: string | null;
}

const DAY_MS = 86_400_000;
/** The welcome belongs to the first experience: only during the first 24 hours of the trial. */
export const TRIAL_WELCOME_WINDOW_MS = DAY_MS;

/** Latest own production row in 'trialing' (set only by the webhook), or null. */
export async function fetchConfirmedTrial(teacherId: string): Promise<ConfirmedTrial | null> {
  const { data, error } = await supabase
    .from("billing_subscriptions")
    .select("id, status, dev_mode, trial_ends_at, created_at")
    .eq("teacher_id", teacherId)
    .eq("dev_mode", false)
    .eq("status", "trialing")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const row = data as {
    id: string;
    status: string | null;
    dev_mode: boolean | null;
    trial_ends_at: string | null;
    created_at?: string | null;
  };
  return {
    id: row.id,
    status: row.status,
    devMode: row.dev_mode,
    trialEndsAt: row.trial_ends_at,
    startedAt: row.created_at ?? null,
  };
}

/**
 * Candidate for the welcome: production row in 'trialing' with a future end, a plan already loaded
 * (the trial itself unlocks Pro, so "pro" is expected), not super_admin, not seen on this device,
 * and still within the first 24 hours of the trial (start = the row's creation, else
 * trial_ends_at − trial length). Accounts already using Bloom (later trial days, paid/manual Pro)
 * never qualify, whatever the sign-in route. The final once-per-account decision is
 * `claimTrialWelcome` (persisted in the database).
 */
export function shouldShowTrialWelcome(input: {
  trial: ConfirmedTrial | null;
  plan: "free" | "pro" | null;
  isSuperAdmin: boolean;
  seenTrialId: string | null;
  now: Date;
}): boolean {
  const { trial, plan, isSuperAdmin, seenTrialId, now } = input;
  if (!trial || trial.status !== "trialing" || trial.devMode !== false) return false;
  if (plan === null || isSuperAdmin) return false;
  const end = trial.trialEndsAt ? Date.parse(trial.trialEndsAt) : NaN;
  if (!Number.isFinite(end) || end <= now.getTime()) return false;
  const recorded = trial.startedAt ? Date.parse(trial.startedAt) : NaN;
  const start = Number.isFinite(recorded) && recorded < end ? recorded : end - BLOOM_PRO_TRIAL_DAYS * DAY_MS;
  if (now.getTime() - start >= TRIAL_WELCOME_WINDOW_MS) return false;
  return seenTrialId !== trial.id;
}

export type TrialWelcomeClaim = "claimed" | "already" | "unavailable" | "error";

const isMissingSeenColumn = (error: { code?: string; message?: string }) =>
  error.code === "42703" ||
  error.code === "PGRST204" ||
  (!error.code && /trial_welcome_seen_at/.test(error.message ?? "") && /does not exist|could not find/i.test(error.message ?? ""));

/**
 * Once per account, across devices and browsers: atomically marks `settings.trial_welcome_seen_at`
 * (only while still null) before the welcome opens. "claimed" = this call marked it (show);
 * "already" = shown before (never again); "error" = do not show. "unavailable" = the column is
 * not installed yet or the teacher has no settings row: only then the device marker and the
 * first-day window decide. Never creates settings rows and never touches other columns.
 */
export async function claimTrialWelcome(teacherId: string): Promise<TrialWelcomeClaim> {
  const { data, error } = await supabase
    .from("settings")
    .update({ trial_welcome_seen_at: new Date().toISOString() })
    .eq("teacher_id", teacherId)
    .is("trial_welcome_seen_at", null)
    .select("teacher_id");
  if (error) return isMissingSeenColumn(error) ? "unavailable" : "error";
  if (Array.isArray(data) && data.length > 0) return "claimed";
  const { data: row, error: readError } = await supabase
    .from("settings")
    .select("teacher_id")
    .eq("teacher_id", teacherId)
    .maybeSingle();
  if (readError) return "error";
  return row ? "already" : "unavailable";
}
