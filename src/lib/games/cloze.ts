/**
 * "Completar lacunas" syntax: words in square brackets become blanks; alternatives accepted for the
 * same blank are separated by "|" (the first one is shown as the expected answer).
 *   "I [am|'m] a teacher." → texts ["I ", " a teacher."], blanks [["am", "'m"]]
 * The SQL projection splits on the same pattern (`\[[^\[\]]*\]`).
 */
import { normAnswer } from "./text";

export interface ParsedCloze {
  texts: string[];
  blanks: string[][];
}

const BLANK = /\[([^[\]]*)\]/g;

export function parseCloze(text: string): ParsedCloze {
  const texts: string[] = [];
  const blanks: string[][] = [];
  let last = 0;
  for (const m of (text ?? "").matchAll(BLANK)) {
    texts.push(text.slice(last, m.index));
    blanks.push(
      m[1]
        .split("|")
        .map((a) => a.trim())
        .filter(Boolean),
    );
    last = (m.index ?? 0) + m[0].length;
  }
  texts.push((text ?? "").slice(last));
  return { texts, blanks };
}

/** Problem with the sentence syntax, or null. */
export function clozeError(text: string): "noBlank" | "emptyBlank" | "brackets" | null {
  const { texts, blanks } = parseCloze(text);
  if (texts.some((t) => /[[\]]/.test(t))) return "brackets";
  if (blanks.length === 0) return "noBlank";
  if (blanks.some((b) => b.length === 0)) return "emptyBlank";
  return null;
}

export const blankAccepts = (accepted: string[], answer: string) =>
  normAnswer(answer).length > 0 && accepted.some((a) => normAnswer(a) === normAnswer(answer));
