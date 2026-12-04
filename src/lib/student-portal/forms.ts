/**
 * Bloom Student — regras puras dos formulários do professor (espelham as validações do banco,
 * que continuam sendo a autoridade). Sem rede.
 */
import type { MaterialLink, QuestionKind } from "./api";

export interface QuestionDraft {
  kind: QuestionKind;
  prompt: string;
  options: string[];
  correctIndex: number;
  correctBool: boolean;
  accepted: string;
  url: string;
  points: string;
}

export interface QuestionPayload {
  kind: QuestionKind;
  prompt: string;
  options: string[] | null;
  answer_key: Record<string, unknown> | null;
  url: string | null;
  points: number;
}

export function emptyQuestionDraft(kind: QuestionKind = "multiple_choice"): QuestionDraft {
  return {
    kind,
    prompt: "",
    options: ["", ""],
    correctIndex: 0,
    correctBool: true,
    accepted: "",
    url: "",
    points: kind === "external_link" ? "0" : "1",
  };
}

export function isSafeUrl(value: string | null | undefined): boolean {
  if (!value || value.length > 2000) return false;
  try {
    const url = new URL(value.trim());
    return (url.protocol === "https:" || url.protocol === "http:") && !/[\s<>"]/.test(value.trim());
  } catch {
    return false;
  }
}

/** Converte o rascunho em payload do banco; devolve a chave de erro i18n quando inválido. */
export function buildQuestionPayload(
  draft: QuestionDraft,
): { ok: true; value: QuestionPayload } | { ok: false; error: string } {
  const prompt = draft.prompt.trim();
  if (!prompt) return { ok: false, error: "promptRequired" };
  const points = Number(draft.points.replace(",", "."));
  if (!Number.isFinite(points) || points < 0 || points > 1000)
    return { ok: false, error: "pointsInvalid" };
  const base = { kind: draft.kind, prompt, options: null, answer_key: null, url: null, points };
  switch (draft.kind) {
    case "multiple_choice": {
      const options = draft.options.map((o) => o.trim());
      if (options.length < 2 || options.length > 8 || options.some((o) => !o))
        return { ok: false, error: "optionsInvalid" };
      if (draft.correctIndex < 0 || draft.correctIndex >= options.length)
        return { ok: false, error: "correctRequired" };
      return { ok: true, value: { ...base, options, answer_key: { index: draft.correctIndex } } };
    }
    case "true_false":
      return { ok: true, value: { ...base, answer_key: { value: draft.correctBool } } };
    case "short_text": {
      const accepted = draft.accepted
        .split(/\n|;/)
        .map((a) => a.trim())
        .filter(Boolean);
      if (accepted.length < 1 || accepted.length > 20)
        return { ok: false, error: "acceptedRequired" };
      return { ok: true, value: { ...base, answer_key: { accepted } } };
    }
    case "open":
      return { ok: true, value: base };
    case "external_link":
      if (!isSafeUrl(draft.url)) return { ok: false, error: "urlInvalid" };
      return { ok: true, value: { ...base, url: draft.url.trim() } };
  }
}

/** Materiais: linhas "Título | https://..." (ou só a URL). Ignora linhas vazias; erro se URL insegura. */
export function parseMaterials(
  text: string,
): { ok: true; value: MaterialLink[] } | { ok: false; error: string } {
  const links: MaterialLink[] = [];
  for (const line of text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)) {
    const [first, ...rest] = line.split("|");
    const url = (rest.length ? rest.join("|") : first).trim();
    const title = (rest.length ? first : url).trim().slice(0, 200);
    if (!isSafeUrl(url)) return { ok: false, error: "urlInvalid" };
    links.push({ title, url });
  }
  if (links.length > 30) return { ok: false, error: "tooManyMaterials" };
  return { ok: true, value: links };
}

export function formatMaterials(materials: MaterialLink[] | null | undefined): string {
  return (materials ?? [])
    .map((m) => (m.title && m.title !== m.url ? `${m.title} | ${m.url}` : m.url))
    .join("\n");
}

/**
 * Pré-preenche a publicação a partir do plano de aula. Só conteúdo e tarefa entram:
 * as notas privadas do plano e da agenda NUNCA são copiadas.
 */
export function publicationPrefill(input: {
  plan?: { content?: string | null; homework?: string | null } | null;
  eventTitle?: string | null;
  fallbackTitle: string;
}) {
  return {
    title: (input.eventTitle?.trim() || input.fallbackTitle).slice(0, 200),
    summary: "",
    objectives: "",
    content_covered: input.plan?.content?.trim() ?? "",
    homework: input.plan?.homework?.trim() ?? "",
    origin: input.plan ? ("lesson_plan" as const) : ("manual" as const),
  };
}

/** Prazo vencido e ainda não enviado. */
export function isOverdue(dueAt: string | null, status: string, now: Date = new Date()): boolean {
  return (
    Boolean(dueAt) &&
    new Date(dueAt as string).getTime() < now.getTime() &&
    (status === "not_started" || status === "in_progress")
  );
}
