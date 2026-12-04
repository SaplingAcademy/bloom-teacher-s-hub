import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import {
  ACCESS_GATE_QUERY_KEY,
  isGateNotDeployed,
  parseAccessGate,
  type AccessGateState,
} from "@/lib/billing/access-gate";

/**
 * Reads public.my_access_gate (own account only). Read failures stay errors (the layout shows a
 * retry screen), never "ok"; only a missing function (migration not applied) means "ok".
 */
export function useAccessGate(teacherId: string | undefined) {
  return useQuery({
    queryKey: ACCESS_GATE_QUERY_KEY(teacherId),
    enabled: Boolean(teacherId),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<AccessGateState> => {
      const { data, error } = await supabase.rpc("my_access_gate");
      if (error) {
        if (isGateNotDeployed(error)) return { gate: "ok", trialEndsAt: null };
        throw error;
      }
      return parseAccessGate(data);
    },
  });
}
