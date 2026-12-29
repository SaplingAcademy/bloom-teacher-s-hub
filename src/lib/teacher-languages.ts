/**
 * Teaching languages of a teacher, stored in `profiles.languages_taught` (canonical English ids
 * such as "English", or the label the teacher typed for a language Bloom does not list). These
 * values are the language tags used across Bloom (students, leads, settings). Pure.
 */

export interface TeacherLanguageOption {
  id: string; // e.g. "English"
  labelEn: string;
  labelPt: string;
}

export const CANONICAL_LANGUAGES: TeacherLanguageOption[] = [
  { id: "English", labelEn: "English", labelPt: "Inglês" },
  { id: "Spanish", labelEn: "Spanish", labelPt: "Espanhol" },
  { id: "French", labelEn: "French", labelPt: "Francês" },
  { id: "Italian", labelEn: "Italian", labelPt: "Italiano" },
  { id: "German", labelEn: "German", labelPt: "Alemão" },
  { id: "Japanese", labelEn: "Japanese", labelPt: "Japonês" },
  { id: "Korean", labelEn: "Korean", labelPt: "Coreano" },
  { id: "Portuguese", labelEn: "Portuguese", labelPt: "Português" },
  { id: "Mandarin", labelEn: "Mandarin", labelPt: "Mandarim" },
  { id: "Russian", labelEn: "Russian", labelPt: "Russo" },
  { id: "Arabic", labelEn: "Arabic", labelPt: "Árabe" },
];

/** Onboarding toggle that reveals the free-text field; never stored as a language. */
export const OTHER_LANGUAGE = "Other";
export const CUSTOM_LANGUAGE_MAX = 40;

const fold = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

const CANONICAL_BY_FOLD = new Map<string, string>();
for (const option of CANONICAL_LANGUAGES) {
  for (const spelling of [option.id, option.labelEn, option.labelPt]) CANONICAL_BY_FOLD.set(fold(spelling), option.id);
}
CANONICAL_BY_FOLD.set("chines", "Mandarin");
CANONICAL_BY_FOLD.set("chinese", "Mandarin");

/** Canonical id for a typed name ("inglês", "ENGLISH" → "English"); null when Bloom does not list it. */
export function canonicalLanguageId(value: string): string | null {
  return CANONICAL_BY_FOLD.get(fold(value)) ?? null;
}

/** Cleans a typed language: trimmed, single spaces, capped; a listed language becomes its id. */
export function normalizeLanguageTag(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value.replace(/\s+/g, " ").trim().slice(0, CUSTOM_LANGUAGE_MAX).trim();
  if (!clean || fold(clean) === fold(OTHER_LANGUAGE) || fold(clean) === "outro") return null;
  return canonicalLanguageId(clean) ?? clean;
}

/** Keeps the first spelling of each language (case/accent-insensitive); drops blanks and "Other". */
export function dedupeLanguages(values: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const tag = normalizeLanguageTag(raw);
    if (!tag) continue;
    const key = fold(tag);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

/**
 * Languages saved by the onboarding: the chosen ones without the "Other" toggle, plus the typed
 * language while "Other" is selected — as its canonical id when Bloom lists it, never twice.
 */
export function finalOnboardingLanguages(selected: readonly string[], otherLanguage: string | null | undefined): string[] {
  const withOther = selected.includes(OTHER_LANGUAGE);
  return dedupeLanguages([...selected.filter((l) => l !== OTHER_LANGUAGE), ...(withOther ? [otherLanguage ?? ""] : [])]);
}

/** Saved languages that are not in Bloom's list (shown as the teacher typed them). */
export function customLanguages(values: readonly string[]): string[] {
  return dedupeLanguages(values).filter((l) => canonicalLanguageId(l) === null);
}
