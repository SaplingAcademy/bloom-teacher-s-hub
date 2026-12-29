import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/lib/supabase";
import { hasActiveInviteAccess } from "@/lib/teacher-invites";
import { canAccessFeature, type PlanFeature, type SubscriptionPlan, type UserRole } from "@/lib/plans";

/** Reuse this exact teacher-scoped key for any future plan/role reads. */
export const PLAN_QUERY_KEY = (teacherId: string | undefined) =>
  ["plan", teacherId] as const;

export interface PlanState {
  /** Effective plan: a paid Pro whose subscription lost access counts as free for features. */
  plan: SubscriptionPlan | null;
  role: UserRole | null;
  isSuperAdmin: boolean;
  /** Paid Pro without access (suspended, refunded or cancelled after the paid period). */
  paidAccessLapsed?: boolean;
  /** Pro granted only by an active free access invite (temporary; never a subscription). */
  inviteAccess?: boolean;
}

/**
 * Read-only: never creates subscription/role rows and never invents defaults.
 * On read error or while loading, plan/role stay null — callers must treat
 * null as "unknown" and let the database enforce the rules.
 */
export function usePlan() {
  const { user, session, loading: authLoading } = useAuth();
  const teacherId = user?.id;
  const authenticated = Boolean(teacherId && session?.user.id === teacherId) && !authLoading;

  const query = useQuery({
    queryKey: PLAN_QUERY_KEY(teacherId),
    enabled: authenticated,
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    queryFn: async ({ signal }): Promise<PlanState> => {
      if (!teacherId || !authenticated) return { plan: null, role: null, isSuperAdmin: false };

      const [subscriptionResult, roleResult] = await Promise.all([
        supabase
          .from("teacher_subscriptions")
          .select("plan, access_source")
          .eq("teacher_id", teacherId)
          .abortSignal(signal)
          .maybeSingle(),
        supabase
          .from("user_roles")
          .select("role")
          .eq("user_id", teacherId)
          .eq("role", "super_admin")
          .abortSignal(signal)
          .maybeSingle(),
      ]);

      if (subscriptionResult.error) throw subscriptionResult.error;
      if (roleResult.error) throw roleResult.error;

      const rawPlan = subscriptionResult.data?.plan;
      let plan: SubscriptionPlan | null = rawPlan === "free" || rawPlan === "pro" ? rawPlan : null;
      const isSuperAdmin = roleResult.data?.role === "super_admin";

      // Paid Pro only: the subscription decides access (manual Pro never depends on billing).
      // Same rule as public.teacher_has_pro_access, which the database enforces.
      let paidAccessLapsed = false;
      if (plan === "pro" && subscriptionResult.data?.access_source === "paid") {
        const access = await supabase.rpc("my_billing_access").abortSignal(signal);
        if (access.error) throw access.error;
        const row = (Array.isArray(access.data) ? access.data[0] : access.data) as
          | { has_access?: boolean | null }
          | undefined;
        if (row?.has_access !== true) {
          plan = "free";
          paidAccessLapsed = true;
        }
      }

      // Free access invite (20270101120000): Pro while it lasts, as in teacher_has_pro_access.
      let inviteAccess = false;
      if (plan !== "pro" && !isSuperAdmin && (await hasActiveInviteAccess(supabase, signal))) {
        plan = "pro";
        paidAccessLapsed = false;
        inviteAccess = true;
      }

      return {
        plan,
        inviteAccess,
        role: isSuperAdmin ? "super_admin" : "teacher",
        isSuperAdmin,
        paidAccessLapsed,
      };
    },
  });

  const state: PlanState = authenticated
    ? query.data ?? { plan: null, role: null, isSuperAdmin: false }
    : { plan: null, role: null, isSuperAdmin: false };

  return {
    ...state,
    isLoading: authLoading || (authenticated && query.isLoading),
    error: authenticated ? query.error : null,
    refetch: query.refetch,
  };
}

/**
 * Reusable premium-feature gate built on the real account plan/role.
 * Fails closed: while the plan is loading or unreadable, `allowed` is false —
 * callers should render a neutral loading state via `isLoading` and never
 * release premium content on `error`.
 */
export function useFeatureAccess(feature: PlanFeature) {
  const { plan, isSuperAdmin, isLoading, error } = usePlan();
  return {
    allowed: canAccessFeature(plan, isSuperAdmin, feature),
    isLoading,
    error,
  };
}
