/**
 * Bloom Games — motor puro (sem React, sem rede). Espelha a montagem e a correção feitas no banco
 * (bloom_student_game_build / student_portal_game_answer em 20261209120000), para:
 *  - a pré-visualização do professor (motor local, nada é gravado);
 *  - testes das regras de correção e pontuação.
 * Para o aluno, a montagem e a correção acontecem SEMPRE no servidor; o navegador só recebe a
 * rodada (payload) sem gabarito e envia cada resposta para conferência.
 */

export type GameType = "memory" | "matching" | "quiz" | "unscramble" | "word_order" | "true_false";
export type SetKind = "pairs" | "questions" | "sentences" | "statements";
export type PairMode = "translation" | "definition" | "image" | "related" | "question_answer";
export type ContentOrigin = "manual" | "template" | "library" | "ai";

export const GAME_TYPES: GameType[] = [
  "memory",
  "matching",
  "quiz",
  "unscramble",
  "word_order",
  "true_false",
];
export const SET_KINDS: SetKind[] = ["pairs", "questions", "sentences", "statements"];
export const PAIR_MODES: PairMode[] = [
  "translation",
  "definition",
  "image",
  "related",
  "question_answer",
];
export const MAX_SET_ITEMS = 60;

export interface PairItem {
  id: string;
  term: string;
  match?: string | null;
  image_url?: string | null;
}
export interface QuestionItem {
  id: string;
  prompt: string;
  options: string[];
  correct: number;
  image_url?: string | null;
}
export interface SentenceItem {
  id: string;
  text: string;
  hint?: string | null;
}
export interface StatementItem {
  id: string;
  text: string;
  value: boolean;
}
export type SetItem = PairItem | QuestionItem | SentenceItem | StatementItem;

export interface GameSettings {
  max_attempts?: number | null;
  item_limit?: number | null;
  show_answers?: boolean;
  pair_mode?: PairMode | null;
}

/** Formatos que cada tipo de conjunto alimenta (um conjunto de pares serve a 4 jogos). */
const COMPATIBLE: Record<GameType, SetKind[]> = {
  memory: ["pairs"],
  matching: ["pairs"],
  quiz: ["pairs", "questions"],
  unscramble: ["pairs"],
  word_order: ["sentences"],
  true_false: ["statements"],
};
export const isCompatible = (type: GameType, kind: SetKind) => COMPATIBLE[type].includes(kind);
export const compatibleTypes = (kind: SetKind) => GAME_TYPES.filter((t) => isCompatible(t, kind));
export const minItems = (type: GameType, kind: SetKind) =>
  type === "memory" || type === "matching" || (type === "quiz" && kind === "pairs") ? 2 : 1;

/** Pares que podem virar pergunta de quiz: só os que têm resposta em TEXTO (par só com imagem fica de fora). */
export const quizPairItems = (items: SetItem[]) =>
  (items as PairItem[]).filter((it) => (it.match ?? "").trim().length > 0);

/**
 * Motivo que impede publicar o jogo com este conjunto (null = pode publicar). Mesmas regras de
 * bloom_student_game_publish_error no banco: o quiz de pares precisa de pelo menos duas respostas
 * em texto diferentes, senão não há alternativas para escolher.
 */
export function publishError(
  type: GameType,
  kind: SetKind,
  items: SetItem[],
): "incompatible" | "quizNeedsTextAnswers" | "notEnoughItems" | null {
  if (!isCompatible(type, kind)) return "incompatible";
  if (type === "quiz" && kind === "pairs")
    return new Set(quizPairItems(items).map((it) => normalizeText(it.match ?? ""))).size < 2
      ? "quizNeedsTextAnswers"
      : null;
  return items.length < minItems(type, kind) ? "notEnoughItems" : null;
}

// ---------- validação (mesmas regras do CHECK no banco) ----------
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const len = (v: unknown) => (typeof v === "string" ? v.trim().length : 0);
export const isSafeUrl = (v: string) => {
  try {
    const u = new URL(v);
    return u.protocol === "https:" && v.length <= 2000;
  } catch {
    return false;
  }
};

/** Primeiro erro (chave estável) ou null. */
export function validateItems(kind: SetKind, items: SetItem[]): string | null {
  if (items.length === 0) return "itemsRequired";
  if (items.length > MAX_SET_ITEMS) return "tooManyItems";
  if (new Set(items.map((i) => i.id)).size !== items.length) return "duplicateIds";
  for (const raw of items) {
    if (!ID_RE.test(raw.id)) return "invalidId";
    const image = (raw as PairItem).image_url;
    if (image && !isSafeUrl(image)) return "imageUrlInvalid";
    if (kind === "pairs") {
      const it = raw as PairItem;
      if (len(it.term) < 1 || len(it.term) > 200) return "termRequired";
      if ((it.match ?? "").length > 200) return "matchTooLong";
      if (len(it.match) < 1 && !it.image_url) return "matchRequired";
    } else if (kind === "questions") {
      const it = raw as QuestionItem;
      if (len(it.prompt) < 1 || len(it.prompt) > 500) return "promptRequired";
      if (!Array.isArray(it.options) || it.options.length < 2 || it.options.length > 6)
        return "optionsInvalid";
      if (it.options.some((o) => len(o) < 1 || len(o) > 200)) return "optionsInvalid";
      if (new Set(it.options.map((o) => o.trim().toLowerCase())).size !== it.options.length)
        return "optionsDuplicate";
      if (!Number.isInteger(it.correct) || it.correct < 0 || it.correct >= it.options.length)
        return "correctRequired";
    } else if (kind === "sentences") {
      const it = raw as SentenceItem;
      const words = (it.text ?? "").trim().split(/\s+/).filter(Boolean).length;
      if (len(it.text) < 3 || len(it.text) > 300 || words < 2 || words > 20)
        return "sentenceInvalid";
      if ((it.hint ?? "").length > 200) return "hintTooLong";
    } else {
      const it = raw as StatementItem;
      if (len(it.text) < 1 || len(it.text) > 300) return "statementRequired";
      if (typeof it.value !== "boolean") return "valueRequired";
    }
  }
  return null;
}

/** Remove campos vazios e espaços antes de salvar (o banco guarda só o necessário). */
export function cleanItems(kind: SetKind, items: SetItem[]): SetItem[] {
  return items.map((raw) => {
    if (kind === "pairs") {
      const it = raw as PairItem;
      return {
        id: it.id,
        term: it.term.trim(),
        ...(it.match?.trim() ? { match: it.match.trim() } : {}),
        ...(it.image_url?.trim() ? { image_url: it.image_url.trim() } : {}),
      };
    }
    if (kind === "questions") {
      const it = raw as QuestionItem;
      return {
        id: it.id,
        prompt: it.prompt.trim(),
        options: it.options.map((o) => o.trim()),
        correct: it.correct,
        ...(it.image_url?.trim() ? { image_url: it.image_url.trim() } : {}),
      };
    }
    if (kind === "sentences") {
      const it = raw as SentenceItem;
      return {
        id: it.id,
        text: it.text.trim().replace(/\s+/g, " "),
        ...(it.hint?.trim() ? { hint: it.hint.trim() } : {}),
      };
    }
    const it = raw as StatementItem;
    return { id: it.id, text: it.text.trim(), value: it.value };
  });
}

export function newItemId(rng: () => number = Math.random): string {
  return `i${Math.floor(rng() * 36 ** 8)
    .toString(36)
    .padStart(8, "0")}`;
}
export function emptyItem(kind: SetKind, rng?: () => number): SetItem {
  const id = newItemId(rng);
  if (kind === "pairs") return { id, term: "", match: "" };
  if (kind === "questions") return { id, prompt: "", options: ["", ""], correct: 0 };
  if (kind === "sentences") return { id, text: "", hint: "" };
  return { id, text: "", value: true };
}

// ---------- rodada (mesma forma que o servidor devolve ao aluno) ----------
export interface Card {
  id: string;
  text: string | null;
  image_url?: string | null;
}
export interface MemoryPayload {
  cards: Card[];
  pairs: number;
}
export interface MatchingPayload {
  left: Card[];
  right: Card[];
}
export interface QuizRound {
  id: string;
  prompt: string;
  image_url?: string | null;
  options: string[];
}
export interface UnscrambleRound {
  id: string;
  letters: string[];
  hint?: string | null;
  image_url?: string | null;
}
export interface WordOrderRound {
  id: string;
  tokens: string[];
  hint?: string | null;
}
export interface TrueFalseRound {
  id: string;
  text: string;
}
export type ItemsPayload = {
  items: Array<QuizRound | UnscrambleRound | WordOrderRound | TrueFalseRound>;
};
export type GamePayload = MemoryPayload | MatchingPayload | ItemsPayload;

export interface ReviewEntry {
  prompt: string;
  answer: string | boolean;
}
export interface BuiltGame {
  type: GameType;
  total: number;
  payload: GamePayload;
  /** gabarito: fica no servidor para o aluno; aqui só para a pré-visualização local */
  key: Record<string, string | number | boolean>;
  review: Record<string, ReviewEntry>;
}

export type GameResponse =
  | { a: string; b: string }
  | { option: number }
  | { value: boolean }
  | { text: string }
  | { order: number[] };

export const normalizeText = (v: string) => v.trim().replace(/\s+/g, " ").toLowerCase();
const compact = (v: string) => v.replace(/\s+/g, "").toLowerCase();

function shuffle<T>(list: T[], rng: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
/** Embaralha evitando devolver a ordem original quando possível (até 6 tentativas). */
function scramble<T>(list: T[], rng: () => number, same: (a: T[]) => boolean): T[] {
  let out = shuffle(list, rng);
  for (let i = 0; i < 5 && list.length > 1 && same(out); i++) out = shuffle(list, rng);
  return out;
}

export function buildGame(
  type: GameType,
  kind: SetKind,
  items: SetItem[],
  settings: GameSettings = {},
  rng: () => number = Math.random,
): BuiltGame {
  let token = 0;
  const tok = () => `t${(token++).toString(36)}${Math.floor(rng() * 1e6).toString(36)}`;
  let limit = settings.item_limit ?? (type === "memory" ? 8 : 20);
  if (type === "memory") limit = Math.min(limit, 12);
  // quiz de pares: só pares com resposta em texto e com alternativas suficientes
  if (type === "quiz" && kind === "pairs")
    items = publishError(type, kind, items) ? [] : quizPairItems(items);
  const picked = shuffle(items, rng).slice(0, limit);
  const key: BuiltGame["key"] = {};
  const review: BuiltGame["review"] = {};

  if (type === "memory" || type === "matching") {
    const left: Card[] = [];
    const right: Card[] = [];
    for (const raw of picked) {
      const it = raw as PairItem;
      const a = tok();
      const b = tok();
      left.push({ id: a, text: it.term });
      right.push({ id: b, text: it.match || null, image_url: it.image_url || null });
      key[a] = it.id;
      key[b] = it.id;
      review[it.id] = { prompt: it.term, answer: it.match || "🖼" };
    }
    const payload: GamePayload =
      type === "memory"
        ? { cards: shuffle([...left, ...right], rng), pairs: picked.length }
        : { left: shuffle(left, rng), right: shuffle(right, rng) };
    return { type, total: picked.length, payload, key, review };
  }

  const rounds: ItemsPayload["items"] = [];
  for (const raw of picked) {
    const id = tok();
    if (type === "quiz" && kind === "pairs") {
      const it = raw as PairItem;
      const answer = (it.match ?? "").trim();
      const byNorm = new Map<string, string>();
      for (const x of items as PairItem[]) {
        const m = (x.match ?? "").trim();
        if (m && normalizeText(m) !== normalizeText(answer) && !byNorm.has(normalizeText(m)))
          byNorm.set(normalizeText(m), m);
      }
      const others = shuffle([...byNorm.values()], rng).slice(0, 3);
      const options = shuffle([answer, ...others], rng);
      rounds.push({ id, prompt: it.term, image_url: it.image_url || null, options });
      key[id] = options.indexOf(answer);
      review[id] = { prompt: it.term, answer };
    } else if (type === "quiz") {
      const it = raw as QuestionItem;
      const answer = it.options[it.correct];
      const options = shuffle(it.options, rng);
      rounds.push({ id, prompt: it.prompt, image_url: it.image_url || null, options });
      key[id] = options.indexOf(answer);
      review[id] = { prompt: it.prompt, answer };
    } else if (type === "unscramble") {
      const it = raw as PairItem;
      const word = it.term.trim().replace(/\s+/g, "");
      const letters = scramble([...word], rng, (l) => l.join("") === word);
      rounds.push({ id, letters, hint: it.match || null, image_url: it.image_url || null });
      key[id] = word.toLowerCase();
      review[id] = { prompt: it.match || "…", answer: it.term.trim() };
    } else if (type === "word_order") {
      const it = raw as SentenceItem;
      const words = it.text.trim().split(/\s+/);
      const tokens = scramble(words, rng, (w) => w.join(" ") === words.join(" "));
      rounds.push({ id, tokens, hint: it.hint || null });
      key[id] = normalizeText(it.text);
      review[id] = { prompt: it.hint || "…", answer: it.text.trim() };
    } else {
      const it = raw as StatementItem;
      rounds.push({ id, text: it.text });
      key[id] = it.value;
      review[id] = { prompt: it.text, answer: it.value };
    }
  }
  return { type, total: picked.length, payload: { items: rounds }, key, review };
}

/** Correção de uma resposta (mesmas regras do servidor). null = resposta inválida. */
export function checkResponse(
  built: BuiltGame,
  itemId: string | null,
  response: GameResponse,
): boolean | null {
  const { type, key } = built;
  if (type === "memory" || type === "matching") {
    const r = response as { a: string; b: string };
    if (!(r.a in key) || !(r.b in key) || r.a === r.b) return null;
    if (type === "matching" && !(built.payload as MatchingPayload).left.some((c) => c.id === r.a))
      return null;
    return key[r.a] === key[r.b];
  }
  if (!itemId || !(itemId in key)) return null;
  if (type === "quiz") return (response as { option: number }).option === key[itemId];
  if (type === "true_false") return (response as { value: boolean }).value === key[itemId];
  if (type === "unscramble") return compact((response as { text: string }).text) === key[itemId];
  const round = (built.payload as ItemsPayload).items.find((x) => x.id === itemId) as
    | WordOrderRound
    | undefined;
  const order = (response as { order: number[] }).order;
  if (
    !round ||
    !Array.isArray(order) ||
    order.length !== round.tokens.length ||
    new Set(order).size !== order.length ||
    order.some((i) => !Number.isInteger(i) || i < 0 || i >= round.tokens.length)
  )
    return null;
  return normalizeText(order.map((i) => round.tokens[i]).join(" ")) === key[itemId];
}

/** Pontuação 0–100: memória/associação descontam erros; os demais contam acertos. */
export function computeScore(type: GameType, total: number, correct: number, errors: number) {
  if (total <= 0) return 0;
  const raw =
    type === "memory" || type === "matching"
      ? (100 * correct) / Math.max(total + errors, 1)
      : (100 * correct) / total;
  return Math.min(100, Math.round(raw * 100) / 100);
}

// ---------- interface comum (servidor para o aluno, local para a pré-visualização) ----------
export interface AnswerFeedback {
  correct: boolean;
  done: boolean;
}
export interface AttemptReview {
  prompt: string;
  answer: string | boolean;
  your_answer: unknown;
  correct: boolean | null;
}
export interface AttemptResult {
  attempt_id: string;
  attempt_no: number;
  status: "in_progress" | "completed";
  total: number;
  correct: number;
  errors: number;
  score: number | null;
  started_at: string;
  finished_at: string | null;
  review: AttemptReview[] | null;
}
export interface GameEngine {
  answer(itemId: string | null, response: GameResponse): Promise<AnswerFeedback>;
  finish(): Promise<AttemptResult>;
}

/** Motor local da pré-visualização: mesma correção do servidor, nada é gravado. */
export function localEngine(built: BuiltGame): GameEngine {
  const matched = new Set<string>();
  const answers: Record<string, { response: unknown; correct: boolean }> = {};
  let errors = 0;
  const started = new Date().toISOString();
  const correctCount = () =>
    built.type === "memory" || built.type === "matching"
      ? matched.size
      : Object.values(answers).filter((a) => a.correct).length;
  return {
    async answer(itemId, response) {
      const ok = checkResponse(built, itemId, response);
      if (ok === null) throw new Error("invalid_response");
      if (built.type === "memory" || built.type === "matching") {
        const pair = String(built.key[(response as { a: string }).a]);
        if (matched.has(pair)) throw new Error("invalid_response");
        if (ok) matched.add(pair);
        else errors++;
        return { correct: ok, done: matched.size >= built.total };
      }
      if (itemId! in answers) throw new Error("already_answered");
      answers[itemId!] = { response, correct: ok };
      if (!ok) errors++;
      return { correct: ok, done: Object.keys(answers).length >= built.total };
    },
    async finish() {
      const correct = correctCount();
      return {
        attempt_id: "preview",
        attempt_no: 1,
        status: "completed",
        total: built.total,
        correct,
        errors,
        score: computeScore(built.type, built.total, correct, errors),
        started_at: started,
        finished_at: new Date().toISOString(),
        review: Object.entries(built.review).map(([id, r]) => ({
          ...r,
          your_answer: answers[id]?.response ?? null,
          correct:
            built.type === "memory" || built.type === "matching"
              ? matched.has(id)
              : (answers[id]?.correct ?? null),
        })),
      };
    },
  };
}
