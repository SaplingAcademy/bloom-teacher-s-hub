import { currentLanguage, reportUserError, toUserMessage } from "@/lib/user-error";
import { t as i18nT } from "@/lib/i18n";
import { useState, useEffect, useCallback, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/lib/supabase";
import { toast } from "sonner";

import { CANONICAL_LANGUAGES, type TeacherLanguageOption } from "@/lib/teacher-languages";

export { CANONICAL_LANGUAGES, type TeacherLanguageOption };

const LANGUAGE_LABEL_MAP: Record<string, { en: string; pt: string }> = Object.fromEntries(
  CANONICAL_LANGUAGES.map((o) => [o.id, { en: o.labelEn, pt: o.labelPt }]),
);

export function useTeacherLanguages() {
  const { user, profile, updateProfileState, loading: authLoading } = useAuth();
  const [languages, setLanguages] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const updateProfileStateRef = useRef(updateProfileState);
  updateProfileStateRef.current = updateProfileState;
  const profileLanguages: string[] = Array.isArray(profile?.languages_taught)
    ? profile.languages_taught
    : [];
  const profileLanguagesKey = profileLanguages.join("|");
  const userId = user?.id;

  // Source of truth: teacher profile (languages_taught) with onboarding answers as origin.
  // The DB fallback is cached per teacher so re-opening modals never refetches it.
  const fallbackQuery = useQuery({
    queryKey: ["teacher-languages", userId],
    enabled: Boolean(userId) && !authLoading && profileLanguagesKey.length === 0,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data: profileRow } = await supabase
        .from("profiles")
        .select("languages_taught")
        .eq("id", userId!)
        .maybeSingle();

      let resolved: string[] =
        Array.isArray(profileRow?.languages_taught) ? profileRow!.languages_taught : [];

      if (resolved.length === 0) {
        const { data: onboardingRow } = await supabase
          .from("onboarding")
          .select("answers")
          .eq("teacher_id", userId!)
          .maybeSingle();
        const answers: any = onboardingRow?.answers || {};
        if (Array.isArray(answers.languages)) {
          resolved = answers.languages.filter(
            (l: unknown): l is string => typeof l === "string" && l.trim().length > 0,
          );
        }
      }
      return resolved;
    },
  });

  useEffect(() => {
    if (profileLanguagesKey.length > 0) {
      setLanguages(profileLanguagesKey.split("|"));
      setLoading(false);
      return;
    }

    if (authLoading) return;

    if (!userId) {
      setLanguages([]);
      setLoading(false);
      return;
    }

    if (fallbackQuery.isLoading) {
      setLoading(true);
      return;
    }

    const resolved = fallbackQuery.data || [];
    setLanguages(resolved);
    setLoading(false);
    if (resolved.length > 0) {
      updateProfileStateRef.current({ languages_taught: resolved });
    }
  }, [profileLanguagesKey, authLoading, userId, fallbackQuery.data, fallbackQuery.isLoading]);

  // Format helper for display
  const formatLanguageLabel = useCallback((langId: string, uiLang: "en" | "pt" = "pt") => {
    if (!langId) return "";
    const mapEntry = LANGUAGE_LABEL_MAP[langId];
    if (mapEntry) {
      return uiLang === "pt" ? mapEntry.pt : mapEntry.en;
    }
    return langId;
  }, []);

  // Update languages in Supabase and in AuthContext state
  const updateTeacherLanguages = useCallback(
    async (newLanguages: string[]) => {
      const userId = user?.id;
      if (!userId) return false;

      try {
        setLoading(true);
        // 1. Update profiles table
        const { error: profileErr } = await supabase
          .from("profiles")
          .update({ languages_taught: newLanguages })
          .eq("id", userId);

        if (profileErr) throw profileErr;

        // 2. Fetch existing onboarding record to merge
        const { data: record } = await supabase
          .from("onboarding")
          .select("answers")
          .eq("teacher_id", userId)
          .maybeSingle();

        const answers = record?.answers || {};
        await supabase.from("onboarding").upsert(
          {
            teacher_id: userId,
            answers: {
              ...answers,
              languages: newLanguages,
              updated_at: new Date().toISOString(),
            },
          },
          { onConflict: "teacher_id" }
        );

        // 3. Update Auth context profile state
        updateProfileState({ languages_taught: newLanguages });
        setLanguages(newLanguages);
        return true;
      } catch (err: any) {
        console.error("[useTeacherLanguages] Error updating languages:", err);
        toast.error(reportUserError(err, i18nT("errors.saveLanguages", currentLanguage())));
        return false;
      } finally {
        setLoading(false);
      }
    },
    [user, updateProfileState]
  );

  // Check if a language is currently in use across students, classes, leads
  const checkLanguageInUse = useCallback(
    async (langId: string) => {
      const userId = user?.id;
      if (!userId || !langId) return { inUse: false, details: [] };

      const details: string[] = [];

      try {
        // Query students
        const { data: studentsData } = await supabase
          .from("students")
          .select("id, full_name, focus")
          .eq("teacher_id", userId);

        if (studentsData) {
          const matchingStudents = studentsData.filter(
            (s) => s.focus === langId || s.focus?.toLowerCase().includes(langId.toLowerCase())
          );
          if (matchingStudents.length > 0) {
            details.push(`${matchingStudents.length} aluno(s)`);
          }
        }

        // Query leads
        const { data: leadsData } = await supabase
          .from("leads")
          .select("id, full_name, language_studied")
          .eq("teacher_id", userId);

        if (leadsData) {
          const matchingLeads = leadsData.filter(
            (l) => l.language_studied === langId || l.language_studied?.toLowerCase().includes(langId.toLowerCase())
          );
          if (matchingLeads.length > 0) {
            details.push(`${matchingLeads.length} lead(s)`);
          }
        }

        return {
          inUse: details.length > 0,
          details,
        };
      } catch (err) {
        console.warn("[useTeacherLanguages] Error checking language usage:", err);
        return { inUse: false, details: [] };
      }
    },
    [user]
  );

  return {
    languages,
    hasConfiguredLanguages: languages.length > 0,
    loading: loading || authLoading,
    formatLanguageLabel,
    updateTeacherLanguages,
    checkLanguageInUse,
  };
}
