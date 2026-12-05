import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { studentApi } from "@/lib/student-portal/api";
import { isStudentUser } from "@/lib/student-portal/activation";

/** t() com variáveis {nome} e formatação de datas no idioma atual. */
export function usePortalText() {
  const { t, lang } = useLanguage();
  const locale = lang === "en" ? "en-US" : "pt-BR";
  const tf = useCallback(
    (key: string, vars: Record<string, string | number | null | undefined> = {}) =>
      Object.entries(vars).reduce(
        (text, [name, value]) => text.split(`{${name}}`).join(String(value ?? "")),
        t(key),
      ),
    [t],
  );
  const fmtDate = useCallback(
    (
      value: string | null | undefined,
      opts: Intl.DateTimeFormatOptions = { day: "2-digit", month: "short" },
    ) => {
      if (!value) return "";
      // datas puras (AAAA-MM-DD) são locais, sem fuso
      const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
        ? new Date(`${value}T12:00:00`)
        : new Date(value);
      return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString(locale, opts);
    },
    [locale],
  );
  const fmtDateTime = useCallback(
    (value: string | null | undefined) =>
      value
        ? new Date(value).toLocaleString(locale, {
            day: "2-digit",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
          })
        : "",
    [locale],
  );
  const fmtTime = (value: string | null | undefined) => (value ? value.slice(0, 5) : "");
  return { t, tf, lang, locale, fmtDate, fmtDateTime, fmtTime };
}

/** Sessão do aluno: id do usuário só quando o JWT é de aluno. */
export function useStudentSession() {
  const { user, loading, signOut } = useAuth();
  return {
    user,
    loading,
    isStudent: isStudentUser(user),
    userId: isStudentUser(user) ? user!.id : null,
    signOut,
  };
}

const STALE = 30_000;
export const studentKeys = {
  all: (uid: string | null) => ["student-portal", uid] as const,
  me: (uid: string | null) => ["student-portal", uid, "me"] as const,
  lessons: (uid: string | null) => ["student-portal", uid, "lessons"] as const,
  activities: (uid: string | null) => ["student-portal", uid, "activities"] as const,
  activity: (uid: string | null, id: string) => ["student-portal", uid, "activity", id] as const,
  library: (uid: string | null) => ["student-portal", uid, "library"] as const,
  progress: (uid: string | null) => ["student-portal", uid, "progress"] as const,
};

export function useStudentMe() {
  const { userId } = useStudentSession();
  return useQuery({
    queryKey: studentKeys.me(userId),
    queryFn: studentApi.me,
    enabled: Boolean(userId),
    staleTime: STALE,
  });
}
export function useStudentLessons() {
  const { userId } = useStudentSession();
  return useQuery({
    queryKey: studentKeys.lessons(userId),
    queryFn: studentApi.lessons,
    enabled: Boolean(userId),
    staleTime: STALE,
  });
}
export function useStudentActivities() {
  const { userId } = useStudentSession();
  return useQuery({
    queryKey: studentKeys.activities(userId),
    queryFn: studentApi.activities,
    enabled: Boolean(userId),
    staleTime: STALE,
  });
}
export function useStudentActivity(id: string) {
  const { userId } = useStudentSession();
  return useQuery({
    queryKey: studentKeys.activity(userId, id),
    queryFn: () => studentApi.activity(id),
    enabled: Boolean(userId),
    retry: false,
  });
}
export function useStudentLibrary() {
  const { userId } = useStudentSession();
  return useQuery({
    queryKey: studentKeys.library(userId),
    queryFn: studentApi.library,
    enabled: Boolean(userId),
    staleTime: STALE,
  });
}
export function useStudentProgress() {
  const { userId } = useStudentSession();
  return useQuery({
    queryKey: studentKeys.progress(userId),
    queryFn: studentApi.progress,
    enabled: Boolean(userId),
    staleTime: STALE,
  });
}

/** Data local de hoje (AAAA-MM-DD), sem conversão para UTC. */
export function localToday(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
