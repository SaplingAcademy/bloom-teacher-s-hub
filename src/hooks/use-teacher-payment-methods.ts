import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { customPaymentMethods } from "@/lib/teacher-payment-methods";

/** Cache key of the teacher's declared payment methods (reuse it when saving them elsewhere). */
export const TEACHER_PAYMENT_METHODS_QUERY_KEY = (teacherId: string | undefined) => ["teacher-payment-methods", teacherId];

/**
 * Custom payment methods the teacher declared (onboarding "Como seus alunos costumam te pagar?"),
 * read from the existing `settings.notification_preferences.payment_methods` with the session
 * client (RLS by teacher). A read failure only hides the custom options: forms keep their
 * built-in methods and Permuta, and nothing is written.
 */
export function useTeacherPaymentMethods(teacherId: string | undefined) {
  const query = useQuery({
    queryKey: TEACHER_PAYMENT_METHODS_QUERY_KEY(teacherId),
    enabled: Boolean(teacherId),
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await supabase
        .from("settings")
        .select("notification_preferences")
        .eq("teacher_id", teacherId!)
        .maybeSingle();
      if (error) throw error;
      const prefs = data?.notification_preferences as { payment_methods?: unknown } | null | undefined;
      return customPaymentMethods(prefs?.payment_methods);
    },
  });
  return { customMethods: query.data ?? [], isLoading: query.isLoading, error: query.error };
}
