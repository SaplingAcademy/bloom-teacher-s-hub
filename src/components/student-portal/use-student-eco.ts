import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { studentEcoApi } from "@/lib/student-portal/ecosystem";
import { studentKeys, useStudentSession } from "./use-student-portal";

const STALE = 30_000;
export const ecoKeys = {
  plans: (uid: string | null) => [...studentKeys.all(uid), "plans"] as const,
  plan: (uid: string | null, id: string) => [...studentKeys.all(uid), "plan", id] as const,
  lesson: (uid: string | null, id: string) => [...studentKeys.all(uid), "lesson", id] as const,
  library: (uid: string | null) => [...studentKeys.all(uid), "library-items"] as const,
  folders: (uid: string | null) => [...studentKeys.all(uid), "folders"] as const,
  games: (uid: string | null) => [...studentKeys.all(uid), "games"] as const,
  game: (uid: string | null, id: string) => [...studentKeys.all(uid), "game", id] as const,
};

function useStudentQuery<T>(key: readonly unknown[], fn: () => Promise<T>, retry = true) {
  const { userId } = useStudentSession();
  return useQuery({
    queryKey: key,
    queryFn: fn,
    enabled: Boolean(userId),
    staleTime: STALE,
    retry: retry ? 1 : false,
  });
}

export function useEcoKeys() {
  const { userId } = useStudentSession();
  return { uid: userId };
}
export const usePlans = () => {
  const { uid } = useEcoKeys();
  return useStudentQuery(ecoKeys.plans(uid), studentEcoApi.plans);
};
export const usePlan = (id: string | null) => {
  const { uid } = useEcoKeys();
  const { userId } = useStudentSession();
  return useQuery({
    queryKey: ecoKeys.plan(uid, id ?? ""),
    queryFn: () => studentEcoApi.plan(id!),
    enabled: Boolean(userId && id),
    staleTime: STALE,
    retry: false,
  });
};
export const useLesson = (id: string) => {
  const { uid } = useEcoKeys();
  return useStudentQuery(ecoKeys.lesson(uid, id), () => studentEcoApi.lesson(id), false);
};
export const useLibraryItems = () => {
  const { uid } = useEcoKeys();
  return useStudentQuery(ecoKeys.library(uid), studentEcoApi.libraryItems);
};
export const useFolders = () => {
  const { uid } = useEcoKeys();
  return useStudentQuery(ecoKeys.folders(uid), studentEcoApi.folders);
};
export const useGames = () => {
  const { uid } = useEcoKeys();
  return useStudentQuery(ecoKeys.games(uid), studentEcoApi.games);
};
export const useGame = (id: string) => {
  const { uid } = useEcoKeys();
  return useStudentQuery(ecoKeys.game(uid, id), () => studentEcoApi.game(id), false);
};

/** Mutação do aluno que, ao concluir, recarrega tudo do portal (dados vêm sempre do servidor). */
export function useStudentMutation<A, R>(fn: (args: A) => Promise<R>) {
  const { userId } = useStudentSession();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => qc.invalidateQueries({ queryKey: studentKeys.all(userId) }),
  });
}
