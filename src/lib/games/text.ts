/**
 * Text rules shared by every interactive game (and mirrored in SQL by
 * docs/migrations/20261219120000_interactive_games_manual.sql):
 * - answers compare after NFC, trim, collapsed spaces and case folding; accents must match
 *   (teachers add accepted alternatives when they want to accept a spelling without accent);
 * - grid games (crossword, word search, anagram) use letters only: upper case, no spaces,
 *   apostrophes or hyphens; an accented letter is one cell.
 */
export const collapse = (value: string): string =>
  (value ?? "").normalize("NFC").trim().replace(/\s+/g, " ");

export const normAnswer = (value: string): string => collapse(value).toLocaleLowerCase("pt-BR");

export const letters = (value: string): string =>
  (value ?? "")
    .normalize("NFC")
    .replace(/[\s'’-]/g, "")
    .toLocaleUpperCase("pt-BR");

/** Splits into user-perceived letters (accented letters stay single after NFC). */
export const letterList = (value: string): string[] => Array.from(letters(value));

/** Sentence tokens for "word order": punctuation stays attached to its word. */
export const tokens = (value: string): string[] => {
  const text = collapse(value);
  return text ? text.split(" ") : [];
};
