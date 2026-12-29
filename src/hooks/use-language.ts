import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import { Language, DEFAULT_LANGUAGE, resolveLanguage, matchLanguage, languageToHtmlLang, languageToLocale, t as translate, formatStatusLabel as formatStatus, formatWeekdayName as formatWeekday } from "@/lib/i18n";
import { supabase } from "@/lib/supabase";
import type { User } from "@supabase/supabase-js";
import { isStudentUser } from "@/lib/student-portal/activation";

interface LanguageContextProps {
  lang: Language;
  setLang: (lang: Language) => void;
  t: (key: string, fallback?: string) => string;
  formatStatus: (status: string | undefined | null) => string;
  formatWeekday: (day: string | undefined | null, short?: boolean) => string;
}

const LANG_KEY = "bloom.dashboard.lang";
const LANG_MANUAL_KEY = "bloom.dashboard.lang.manual";

const LanguageContext = createContext<LanguageContextProps | undefined>(undefined);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  // SSR-safe initial value (pt-BR, Bloom's default); the device choice is applied after hydration.
  const [lang, setLangState] = useState<Language>(DEFAULT_LANGUAGE);

  const applyLang = useCallback((next: Language) => {
    setLangState(next);
    if (typeof window !== "undefined") localStorage.setItem(LANG_KEY, next);
  }, []);

  // Keeps <html lang> in step (screen readers, spell-check, browser translation prompts).
  useEffect(() => {
    if (typeof document !== "undefined") document.documentElement.lang = languageToHtmlLang(lang);
  }, [lang]);

  // 1) Before any account preference is known: a manual choice made on this device wins,
  //    otherwise pt-BR (resolveLanguage). The browser locale is not used, so an English browser no
  //    longer turns the invite, sign-up, e-mail confirmation, sign-in or onboarding into English.
  useEffect(() => {
    if (typeof window === "undefined") return;
    applyLang(resolveLanguage({
      manual: localStorage.getItem(LANG_MANUAL_KEY) === "1",
      saved: localStorage.getItem(LANG_KEY),
    }));
  }, [applyLang]);

  // 2) Once signed in, profiles.locale (the teacher's saved choice) prevails.
  useEffect(() => {
    let active = true;
    async function syncFromProfile(user: User | null | undefined) {
      const userId = user?.id;
      // Conta de aluno (Bloom Student) não tem perfil de professor: mantém o idioma do dispositivo.
      if (!userId || isStudentUser(user)) return;
      try {
        const { data: profile } = await supabase
          .from("profiles")
          .select("locale")
          .eq("id", userId)
          .maybeSingle();
        // Only a saved locale changes anything; an empty one keeps the device choice or pt-BR,
        // and nothing is written to the profile here (existing preferences are never overwritten).
        const dbLang = matchLanguage(profile?.locale);
        if (active && dbLang) applyLang(dbLang);
      } catch (err) {
        console.warn("[useLanguage] Error syncing profile language:", err);
      }
    }
    supabase.auth.getUser().then(({ data }) => syncFromProfile(data.user));
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" || event === "INITIAL_SESSION") syncFromProfile(session?.user);
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [applyLang]);

  // Manual choice: remembered on this device and saved to profiles.locale.
  const setLang = useCallback(async (newLang: Language) => {
    applyLang(newLang);
    if (typeof window !== "undefined") {
      localStorage.setItem(LANG_MANUAL_KEY, "1");
      window.dispatchEvent(new Event("storage"));
    }
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user && !isStudentUser(user)) {
        await supabase
          .from("profiles")
          .update({ locale: languageToLocale(newLang) })
          .eq("id", user.id);
      }
    } catch (err) {
      console.warn("[useLanguage] Error persisting language to profile:", err);
    }
  }, [applyLang]);

  const t = useCallback((key: string, fallback?: string) => {
    return translate(key, lang, fallback);
  }, [lang]);

  const fmtStatus = useCallback((status: string | undefined | null) => {
    return formatStatus(status, lang);
  }, [lang]);

  const fmtWeekday = useCallback((day: string | undefined | null, short: boolean = false) => {
    return formatWeekday(day, lang, short);
  }, [lang]);

  return React.createElement(
    LanguageContext.Provider,
    { value: { lang, setLang, t, formatStatus: fmtStatus, formatWeekday: fmtWeekday } },
    children
  );
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (context === undefined) {
    throw new Error("useLanguage must be used within a LanguageProvider");
  }
  return context;
}
