import { supabase } from "@/lib/supabase";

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
}

/** Latest own production row in 'trialing' (set only by the webhook), or null. */
export async function fetchConfirmedTrial(teacherId: string): Promise<ConfirmedTrial | null> {
  const { data, error } = await supabase
    .from("billing_subscriptions")
    .select("id, status, dev_mode, trial_ends_at")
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
  };
  return { id: row.id, status: row.status, devMode: row.dev_mode, trialEndsAt: row.trial_ends_at };
}

/**
 * Shown once per confirmed trial: production row in 'trialing' with a future end, a plan already
 * loaded (the trial itself unlocks Pro, so "pro" is expected), not super_admin, and not seen for
 * this trial yet. Manual Pro and paying teachers never get a trial (the checkout refuses it).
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
  return seenTrialId !== trial.id;
}
