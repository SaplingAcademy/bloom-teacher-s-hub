/**
 * Public projection + answer checking, mirrored by the SQL functions interactive_game_public /
 * interactive_game_check (docs/migrations/20261219120000_interactive_games_manual.sql).
 *
 * Players never receive answer keys for graded games: quiz/true-false keep only prompts, matching
 * and memory sides use opaque ids (the pairing is the answer), anagrams receive sorted letters,
 * sentences receive tokens in a neutral order, cloze receives only the text around blanks, groups
 * receive items without their group and crosswords receive only cell positions and clues.
 * Answers are checked by `check` (server for shared links, `localChecker` for teacher previews).
 */
import { blankAccepts, parseCloze } from "./cloze";
import { letterList, letters, normAnswer, tokens } from "./text";
import type {
  CheckRequest,
  CheckResult,
  Checker,
  GameContent,
  GameDraft,
  GameKind,
  Pair,
  PlayableGame,
  PlayData,
} from "./types";

/** Local opaque id (FNV-1a); the server uses md5(game id + suffix). Never compared across them. */
export function opaque(secret: string, suffix: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const text = `${secret}:${suffix}`;
  for (let i = 0; i < text.length; i++) {
    h1 = Math.imul(h1 ^ text.charCodeAt(i), 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ text.charCodeAt(i), 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

const byKey = <T>(list: T[], key: (t: T) => string) =>
  list.slice().sort((a, b) => (key(a) < key(b) ? -1 : 1));

export function toPlayData(draft: GameDraft, secret: string): PlayData {
  const k = draft.kind;
  switch (k) {
    case "crossword": {
      const c = draft.content as GameContent<"crossword">;
      const byId = new Map(c.entries.map((e) => [e.id, e]));
      return {
        rows: c.layout?.rows ?? 0,
        cols: c.layout?.cols ?? 0,
        words: (c.layout?.placements ?? [])
          .filter((p) => byId.has(p.id))
          .map((p) => ({
            ...p,
            length: letterList(byId.get(p.id)!.answer).length,
            clue: byId.get(p.id)!.clue,
          }))
          .sort((a, b) => a.number - b.number || (a.dir < b.dir ? -1 : 1)),
      } satisfies PlayData<"crossword">;
    }
    case "wordsearch": {
      const c = draft.content as GameContent<"wordsearch">;
      return {
        rows: c.layout?.rows ?? [],
        words: c.words.map((w) => w.text.trim()),
      } satisfies PlayData<"wordsearch">;
    }
    case "matching": {
      const c = draft.content as GameContent<"matching">;
      return {
        left: c.pairs.map((p) => ({ id: p.id, text: p.term })),
        right: byKey(
          c.pairs.map((p) => ({
            id: opaque(secret, `m:${p.id}`),
            text: p.match,
            image_url: p.image_url ?? null,
          })),
          (r) => r.id,
        ),
      } satisfies PlayData<"matching">;
    }
    case "memory": {
      const c = draft.content as GameContent<"memory">;
      return {
        cards: byKey(
          c.pairs.flatMap((p) => [
            { id: opaque(secret, `t:${p.id}`), text: p.term, image_url: null },
            { id: opaque(secret, `m:${p.id}`), text: p.match, image_url: p.image_url ?? null },
          ]),
          (r) => r.id,
        ),
      } satisfies PlayData<"memory">;
    }
    case "quiz": {
      const c = draft.content as GameContent<"quiz">;
      return {
        questions: c.questions.map((q) => ({
          id: q.id,
          prompt: q.prompt,
          options: q.options.map((text, id) => ({ id, text })),
        })),
      } satisfies PlayData<"quiz">;
    }
    case "flashcards":
      return { cards: (draft.content as GameContent<"flashcards">).cards.map((c) => ({ ...c })) };
    case "wheel":
      return { items: (draft.content as GameContent<"wheel">).items.map((i) => ({ ...i })) };
    case "anagram": {
      const c = draft.content as GameContent<"anagram">;
      return {
        words: c.words.map((w) => ({
          id: w.id,
          letters: letterList(w.word).sort(),
          hint: w.hint?.trim() || null,
        })),
      } satisfies PlayData<"anagram">;
    }
    case "word_order": {
      const c = draft.content as GameContent<"word_order">;
      return {
        sentences: c.sentences.map((s) => ({
          id: s.id,
          tokens: byKey(
            tokens(s.text).map((t, i) => ({ t, k: opaque(secret, `${s.id}:${i}:${t}`) })),
            (x) => x.k,
          ).map((x) => x.t),
          hint: s.hint?.trim() || null,
        })),
      } satisfies PlayData<"word_order">;
    }
    case "cloze": {
      const c = draft.content as GameContent<"cloze">;
      return {
        sentences: c.sentences.map((s) => {
          const parsed = parseCloze(s.text);
          return { id: s.id, texts: parsed.texts, blanks: parsed.blanks.length };
        }),
      } satisfies PlayData<"cloze">;
    }
    case "groups": {
      const c = draft.content as GameContent<"groups">;
      return {
        groups: c.groups.map((g) => ({ id: g.id, name: g.name })),
        items: byKey(
          c.items.map((i) => ({ id: i.id, text: i.text })),
          (i) => opaque(secret, `i:${i.id}`),
        ),
      } satisfies PlayData<"groups">;
    }
    case "true_false":
      return {
        statements: (draft.content as GameContent<"true_false">).statements.map((s) => ({
          id: s.id,
          text: s.text,
        })),
      } satisfies PlayData<"true_false">;
  }
  throw new Error(`unknown game kind ${k satisfies never}`);
}

export function toPlayable(draft: GameDraft, secret: string): PlayableGame {
  return {
    kind: draft.kind,
    title: draft.title,
    description: draft.description,
    settings: { ...draft.settings },
    data: toPlayData(draft, secret),
  };
}

/** Same rule as interactive_game_check: pure, used for previews and by the tests. */
export function checkAnswer(draft: GameDraft, secret: string, req: CheckRequest): CheckResult {
  const reveal = draft.settings.reveal_answers !== false;
  const sol = <T>(v: T) => (reveal ? v : undefined);
  const content = draft.content as unknown as Record<string, unknown>;
  switch (req.kind) {
    case "crossword": {
      // "Verificar" never reveals; solutions only when the student gives up ("Mostrar respostas").
      const entries = (content.entries as GameContent<"crossword">["entries"]) ?? [];
      const giveUp = reveal && req.reveal === true;
      const results = req.answers.slice(0, 40).map((a) => {
        const e = entries.find((x) => x.id === a.word);
        const correct = Boolean(e) && letters(a.text ?? "") === letters(e!.answer);
        return e && giveUp
          ? { id: a.word, correct, solution: letters(e.answer) }
          : { id: a.word, correct };
      });
      return { correct: results.length > 0 && results.every((r) => r.correct), results };
    }
    case "matching": {
      const pairs = (content.pairs as Pair[]) ?? [];
      const left = pairs.find((p) => p.id === req.left);
      const right = pairs.find((p) => opaque(secret, `m:${p.id}`) === req.right);
      return { correct: Boolean(left && right) && samePair(left!, right!) };
    }
    case "memory": {
      const pairs = (content.pairs as Pair[]) ?? [];
      const find = (id: string) => {
        for (const p of pairs) {
          if (opaque(secret, `t:${p.id}`) === id) return { p, side: "t" };
          if (opaque(secret, `m:${p.id}`) === id) return { p, side: "m" };
        }
        return null;
      };
      const a = find(req.a);
      const b = find(req.b);
      return {
        correct: Boolean(a && b && req.a !== req.b && a.side !== b.side && samePair(a.p, b.p)),
      };
    }
    case "quiz": {
      const q = ((content.questions as GameContent<"quiz">["questions"]) ?? []).find(
        (x) => x.id === req.question,
      );
      return {
        correct: Boolean(q) && q!.correct === req.option,
        solution: q ? sol(q.correct) : undefined,
      };
    }
    case "anagram": {
      const w = ((content.words as GameContent<"anagram">["words"]) ?? []).find(
        (x) => x.id === req.word,
      );
      return {
        correct: Boolean(w) && letters(req.text) === letters(w!.word),
        solution: w ? sol(letters(w.word)) : undefined,
      };
    }
    case "word_order": {
      const s = ((content.sentences as GameContent<"word_order">["sentences"]) ?? []).find(
        (x) => x.id === req.sentence,
      );
      const correct = Boolean(s) && normAnswer(req.tokens.join(" ")) === normAnswer(s!.text);
      return { correct, solution: s ? sol(tokens(s.text).join(" ")) : undefined };
    }
    case "cloze": {
      const s = ((content.sentences as GameContent<"cloze">["sentences"]) ?? []).find(
        (x) => x.id === req.sentence,
      );
      if (!s) return { correct: false, results: [] };
      const { blanks } = parseCloze(s.text);
      const results = blanks.map((accepted, i) => ({
        correct: blankAccepts(accepted, req.answers[i] ?? ""),
        solution: sol(accepted[0]),
      }));
      return { correct: results.length > 0 && results.every((r) => r.correct), results };
    }
    case "groups": {
      const it = ((content.items as GameContent<"groups">["items"]) ?? []).find(
        (x) => x.id === req.item,
      );
      return {
        correct: Boolean(it) && it!.group === req.group,
        solution: it ? sol(it.group) : undefined,
      };
    }
    case "true_false": {
      const st = ((content.statements as GameContent<"true_false">["statements"]) ?? []).find(
        (x) => x.id === req.statement,
      );
      return {
        correct: Boolean(st) && st!.value === req.value,
        solution: st ? sol(st.value) : undefined,
      };
    }
  }
}

/** Repeated pairs count: a term matches any card whose pair has the same term and match. */
function samePair(a: Pair, b: Pair) {
  return (
    a.id === b.id ||
    (normAnswer(a.term) === normAnswer(b.term) && normAnswer(a.match) === normAnswer(b.match))
  );
}

export function localChecker(draft: GameDraft, secret: string): Checker {
  return async (req) => checkAnswer(draft, secret, req);
}

/** Which kinds talk to the checker (others are fully playable from public data). */
export const CHECKED_KINDS: GameKind[] = [
  "crossword",
  "matching",
  "memory",
  "quiz",
  "anagram",
  "word_order",
  "cloze",
  "groups",
  "true_false",
];
