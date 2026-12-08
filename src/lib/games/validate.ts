/**
 * Content validation for the editor. A game is saved as "ready" (playable, shareable) only with
 * zero issues; anything else may be kept as a draft. Issues are stable keys translated by the UI
 * (`interactiveGames.issues.<key>`), optionally pointing to an item index.
 */
import { clozeError } from "./cloze";
import { generateCrossword, verifyCrossword } from "./crossword";
import { letterList, normAnswer, tokens } from "./text";
import { generateWordsearch, WORDSEARCH_MAX } from "./wordsearch";
import type { GameContent, GameDraft, GameKind, GameSettings } from "./types";

export interface Issue {
  key: string;
  index?: number;
  params?: Record<string, string | number>;
}

export const LIMITS = {
  title: 120,
  description: 500,
  text: 300,
  maxItems: { crossword: 20, wordsearch: 15, memory: 12, wheel: 24, default: 40 } as Record<
    string,
    number
  >,
  minItems: {
    matching: 2,
    memory: 2,
    crossword: 2,
    wordsearch: 2,
    wheel: 2,
    groups: 2,
    default: 1,
  } as Record<string, number>,
  crosswordWord: [2, 15] as const,
  wordsearchWord: [2, WORDSEARCH_MAX] as const,
  sentenceWords: [2, 20] as const,
};

const max = (kind: GameKind) => LIMITS.maxItems[kind] ?? LIMITS.maxItems.default;
const min = (kind: GameKind) => LIMITS.minItems[kind] ?? LIMITS.minItems.default;
const blank = (v: unknown) => typeof v !== "string" || v.trim().length === 0;
const tooLong = (v: unknown, n = LIMITS.text) => typeof v === "string" && v.trim().length > n;
const isHttps = (v: string) => {
  try {
    return new URL(v).protocol === "https:" && v.length <= 2000;
  } catch {
    return false;
  }
};

/** Items list for the count rules (the main repeated element of each kind). */
export function mainItems(kind: GameKind, content: GameContent): unknown[] {
  const c = content as Record<string, unknown>;
  const field = {
    crossword: "entries",
    wordsearch: "words",
    matching: "pairs",
    memory: "pairs",
    quiz: "questions",
    flashcards: "cards",
    wheel: "items",
    anagram: "words",
    word_order: "sentences",
    cloze: "sentences",
    groups: "items",
    true_false: "statements",
  }[kind];
  return Array.isArray(c?.[field]) ? (c[field] as unknown[]) : [];
}

export function validateGame(draft: GameDraft): Issue[] {
  const issues: Issue[] = [];
  if (blank(draft.title)) issues.push({ key: "titleRequired" });
  else if (tooLong(draft.title, LIMITS.title)) issues.push({ key: "titleTooLong" });
  if (tooLong(draft.description, LIMITS.description)) issues.push({ key: "descriptionTooLong" });
  const items = mainItems(draft.kind, draft.content);
  if (items.length < min(draft.kind))
    issues.push({ key: "notEnoughItems", params: { min: min(draft.kind) } });
  if (items.length > max(draft.kind))
    issues.push({ key: "tooManyItems", params: { max: max(draft.kind) } });
  if (!idsOk(items) || (draft.kind === "groups" && !idsOk(groupsOf(draft.content)))) {
    // malformed structure (e.g. content edited outside the editor): stop before per-item rules
    issues.push({ key: "itemIds" });
    return issues;
  }
  if (!settingsOk(draft.settings)) issues.push({ key: "settings" });
  try {
    issues.push(...kindIssues(draft.kind, draft.content, draft.settings));
  } catch {
    issues.push({ key: "itemIds" }); // unexpected field types never crash the editor
  }
  return issues;
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Same rule as interactive_game_ids_ok: short unique text ids (they link answers and checks). */
function idsOk(list: unknown[]): boolean {
  const ids = list.map((x) =>
    x && typeof x === "object" ? (x as { id?: unknown }).id : undefined,
  );
  return (
    ids.every((id) => typeof id === "string" && ID.test(id)) && new Set(ids).size === ids.length
  );
}
const groupsOf = (content: GameContent) =>
  Array.isArray((content as { groups?: unknown }).groups)
    ? ((content as { groups: unknown[] }).groups ?? [])
    : [];
function settingsOk(settings: GameSettings): boolean {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return false;
  const s = settings as Record<string, unknown>;
  const bools = ["reveal_answers", "diagonal", "reverse", "remove_after_spin"];
  if (bools.some((k) => k in s && typeof s[k] !== "boolean")) return false;
  return (
    !("size" in s) ||
    (Number.isInteger(s.size) && (s.size as number) >= 0 && (s.size as number) <= 16)
  );
}

function kindIssues(kind: GameKind, content: GameContent, settings: GameSettings): Issue[] {
  const out: Issue[] = [];
  const each = <T>(list: T[], fn: (item: T, index: number) => string | null) =>
    list.forEach((item, index) => {
      const key = fn(item, index);
      if (key) out.push({ key, index });
    });
  switch (kind) {
    case "crossword": {
      const c = content as GameContent<"crossword">;
      const [lo, hi] = LIMITS.crosswordWord;
      each(c.entries, (e) => {
        const n = letterList(e.answer).length;
        if (n < lo || n > hi) return "crosswordWordLength";
        if (!/^\p{L}+$/u.test(letterList(e.answer).join(""))) return "lettersOnly";
        if (blank(e.clue) || tooLong(e.clue)) return "clueRequired";
        return null;
      });
      if (!out.length && c.entries.length >= 2 && !verifyCrossword(c.entries, c.layout))
        out.push({ key: "crosswordLayout" });
      break;
    }
    case "wordsearch": {
      const c = content as GameContent<"wordsearch">;
      const [lo, hi] = LIMITS.wordsearchWord;
      each(c.words, (w) => {
        const n = letterList(w.text).length;
        if (n < lo || n > hi) return "wordsearchWordLength";
        if (!/^\p{L}+$/u.test(letterList(w.text).join(""))) return "lettersOnly";
        return null;
      });
      const seen = new Set<string>();
      each(c.words, (w) =>
        seen.has(letterList(w.text).join(""))
          ? "duplicate"
          : (seen.add(letterList(w.text).join("")), null),
      );
      if (!out.length && c.words.length && !verifyWordsearch(c, settings))
        out.push({ key: "wordsearchLayout" });
      break;
    }
    case "matching":
    case "memory": {
      const c = content as GameContent<"matching">;
      each(c.pairs, (p) => {
        if (blank(p.term) || tooLong(p.term, 200)) return "termRequired";
        if (blank(p.match) && !p.image_url) return "matchRequired";
        if (tooLong(p.match, 200)) return "matchRequired";
        if (p.image_url && !isHttps(p.image_url)) return "imageUrlInvalid";
        return null;
      });
      break;
    }
    case "quiz": {
      const c = content as GameContent<"quiz">;
      each(c.questions, (q) => {
        if (blank(q.prompt) || tooLong(q.prompt, 500)) return "promptRequired";
        if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 6)
          return "optionsCount";
        if (q.options.some((o) => blank(o) || tooLong(o, 200))) return "optionRequired";
        if (new Set(q.options.map(normAnswer)).size !== q.options.length) return "optionsDuplicate";
        if (!Number.isInteger(q.correct) || q.correct < 0 || q.correct >= q.options.length)
          return "correctRequired";
        return null;
      });
      break;
    }
    case "flashcards": {
      const c = content as GameContent<"flashcards">;
      each(c.cards, (k) =>
        blank(k.front) || blank(k.back) || tooLong(k.front) || tooLong(k.back) ? "cardSides" : null,
      );
      break;
    }
    case "wheel": {
      const c = content as GameContent<"wheel">;
      each(c.items, (k) => (blank(k.text) || tooLong(k.text, 120) ? "textRequired" : null));
      break;
    }
    case "anagram": {
      const c = content as GameContent<"anagram">;
      each(c.words, (w) => {
        const list = letterList(w.word);
        if (list.length < 2 || list.length > 20) return "anagramLength";
        if (new Set(list).size < 2) return "anagramSameLetters";
        if (tooLong(w.hint ?? "", 200)) return "hintTooLong";
        return null;
      });
      break;
    }
    case "word_order": {
      const c = content as GameContent<"word_order">;
      const [lo, hi] = LIMITS.sentenceWords;
      each(c.sentences, (s) => {
        const list = tokens(s.text);
        if (list.length < lo || list.length > hi || tooLong(s.text)) return "sentenceWords";
        if (new Set(list.map(normAnswer)).size < 2) return "sentenceWords";
        return null;
      });
      break;
    }
    case "cloze": {
      const c = content as GameContent<"cloze">;
      each(c.sentences, (s) => (tooLong(s.text, 500) ? "textTooLong" : clozeError(s.text)));
      break;
    }
    case "groups": {
      const c = content as GameContent<"groups">;
      if (c.groups.length < 2 || c.groups.length > 6) out.push({ key: "groupsCount" });
      const ids = new Set(c.groups.map((g) => g.id));
      c.groups.forEach((g, index) => {
        if (blank(g.name) || tooLong(g.name, 60)) out.push({ key: "groupName", index });
      });
      if (new Set(c.groups.map((g) => normAnswer(g.name))).size !== c.groups.length)
        out.push({ key: "groupDuplicate" });
      each(c.items, (it) =>
        blank(it.text) || tooLong(it.text, 120)
          ? "textRequired"
          : !ids.has(it.group)
            ? "groupRequired"
            : null,
      );
      break;
    }
    case "true_false": {
      const c = content as GameContent<"true_false">;
      each(c.statements, (s) =>
        blank(s.text) || tooLong(s.text)
          ? "textRequired"
          : typeof s.value !== "boolean"
            ? "valueRequired"
            : null,
      );
      break;
    }
  }
  return out;
}

function verifyWordsearch(c: GameContent<"wordsearch">, settings: GameSettings): boolean {
  const layout = c.layout;
  if (!layout || !Array.isArray(layout.rows) || layout.rows.length !== layout.size) return false;
  if (settings.size && settings.size !== layout.size) return false;
  const byId = new Map(c.words.map((w) => [w.id, letterList(w.text)]));
  if (layout.placements.length !== c.words.length) return false;
  return layout.placements.every((p) => {
    const word = byId.get(p.id);
    if (!word) return false;
    if (!settings.diagonal && p.dr !== 0 && p.dc !== 0) return false;
    if (!settings.reverse && (p.dc < 0 || (p.dc === 0 && p.dr < 0))) return false;
    return word.every((l, i) => layout.rows[p.row + p.dr * i]?.[p.col + p.dc * i] === l);
  });
}

/**
 * Regenerates generated layouts when the words changed (crossword grid, word-search letters).
 * Returns the draft unchanged otherwise; generation failures surface as validation issues.
 */
export function prepareDraft(
  draft: GameDraft,
  seed = Date.now(),
): { draft: GameDraft; issue: Issue | null } {
  if (draft.kind === "crossword") {
    const c = draft.content as GameContent<"crossword">;
    if (verifyCrossword(c.entries, c.layout)) return { draft, issue: null };
    const valid = c.entries.filter((e) => letterList(e.answer).length >= 2);
    if (valid.length !== c.entries.length || valid.length < 2)
      return { draft: withContent(draft, { ...c, layout: null }), issue: null };
    const result = generateCrossword(c.entries, seed);
    if (!result.ok) {
      const index = c.entries.findIndex((e) => e.id === result.unplaced[0]);
      return {
        draft: withContent(draft, { ...c, layout: null }),
        issue: { key: "crosswordNoCross", index },
      };
    }
    return { draft: withContent(draft, { ...c, layout: result.layout }), issue: null };
  }
  if (draft.kind === "wordsearch") {
    const c = draft.content as GameContent<"wordsearch">;
    if (verifyWordsearch(c, draft.settings)) return { draft, issue: null };
    if (!c.words.length) return { draft: withContent(draft, { ...c, layout: null }), issue: null };
    const result = generateWordsearch(c.words, draft.settings, seed);
    if (!result.ok) {
      const index =
        "id" in result.error
          ? c.words.findIndex((w) => w.id === (result.error as { id: string }).id)
          : undefined;
      return {
        draft: withContent(draft, { ...c, layout: null }),
        issue: { key: `wordsearch_${result.error.code}`, index },
      };
    }
    return { draft: withContent(draft, { ...c, layout: result.layout }), issue: null };
  }
  return { draft, issue: null };
}

const withContent = (draft: GameDraft, content: GameContent): GameDraft => ({ ...draft, content });
