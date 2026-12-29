import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";

export interface PackageQueryItem {
  id: string;
  name: string;
  price: number;
  frequency: "total" | "Monthly" | "Weekly" | "One-time" | string;
  duration: number;
  /** Predetermined lessons; null when the teacher did not inform one (never a default). */
  lessons: number | null;
  /** One or more methods joined by " | " (teacher-payment-methods.ts). */
  method: string;
  defaultInstallmentCount: number;
  billingModel: "monthly" | "installment_total" | "one_time";
  billingDurationType: "fixed" | "continuous" | null;
  contractMonths: number | null;
}

export const PACKAGES_QUERY_KEY = (teacherId: string | undefined) => ["packages", teacherId];

export function usePackagesQuery(teacherId: string | undefined) {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: PACKAGES_QUERY_KEY(teacherId),
    queryFn: async (): Promise<PackageQueryItem[]> => {
      if (!teacherId) return [];

      const { data, error } = await supabase
        .from("packages")
        .select("*")
        .eq("teacher_id", teacherId)
        .order("name", { ascending: true });

      if (error) throw error;

      return (data || []).map((d: any) => ({
        id: d.id,
        name: d.name,
        price: Number(d.price) || 0,
        frequency: d.frequency || "Monthly",
        duration: Number(d.lesson_duration_minutes ?? d.duration) || 0,
        lessons: Number(d.lessons) > 0 ? Number(d.lessons) : null,
        method: d.method || "Pix",
        defaultInstallmentCount: d.billing_model === "installment_total" && d.default_installment_count
          ? Number(d.default_installment_count)
          : 0,
        billingModel: d.billing_model || (String(d.frequency).toLowerCase() === "total" ? "installment_total" : String(d.frequency).toLowerCase().includes("one") ? "one_time" : "monthly"),
        billingDurationType: d.billing_duration_type || null,
        contractMonths: d.contract_duration_months != null
          ? Number(d.contract_duration_months)
          : d.billing_model == null && d.contract_months != null
            ? Number(d.contract_months)
            : null,
      }));
    },
    enabled: Boolean(teacherId),
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
  });

  return {
    packages: query.data || [],
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
  };
}
