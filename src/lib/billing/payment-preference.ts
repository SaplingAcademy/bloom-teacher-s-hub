import { supabase } from "@/lib/supabase";
import { parsePaymentPreference, type PaymentPreference } from "./payment-switch";

/**
 * The teacher's payment preference after the free trial (public.teacher_payment_preferences, own
 * row under RLS). Only a preference: saving it never creates a checkout, cancels the card or
 * charges anything. Read errors are thrown (the UI then simply hides the question/reminder).
 */
export const PAYMENT_PREFERENCE_QUERY_KEY = (teacherId: string | undefined) =>
  ["billing-payment-preference", teacherId] as const;

export async function fetchPaymentPreference(teacherId: string): Promise<PaymentPreference | null> {
  const { data, error } = await supabase
    .from("teacher_payment_preferences" as never)
    .select("preferred_method")
    .eq("teacher_id", teacherId)
    .maybeSingle();
  if (error) throw error;
  return parsePaymentPreference((data as { preferred_method?: unknown } | null)?.preferred_method);
}

/** Upsert of the own row (repeated clicks/tabs keep one row; dates come from the database). */
export async function savePaymentPreference(
  teacherId: string,
  method: PaymentPreference,
): Promise<void> {
  const { error } = await supabase
    .from("teacher_payment_preferences" as never)
    .upsert({ teacher_id: teacherId, preferred_method: method } as never, {
      onConflict: "teacher_id",
    });
  if (error) throw error;
}
