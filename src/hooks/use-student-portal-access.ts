import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { teacherPortalApi } from "@/lib/student-portal/api";

/**
 * Whether the signed-in teacher may manage Bloom Student, as decided by the database
 * (`student_portal_available()`). Shares the cache entry used by the /portal-aluno page.
 * Fails closed: while loading or on any error the answer is false.
 */
export function useStudentPortalAccess(): boolean {
  const tid = useAuth().user?.id;
  const query = useQuery({
    queryKey: ["student-portal-teacher", tid, "available"],
    queryFn: teacherPortalApi.available,
    enabled: Boolean(tid),
    staleTime: 5 * 60_000,
  });
  return query.data === true;
}
