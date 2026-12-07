import { supabase } from "@/lib/supabase";
import {
  FIRST_REPORT_THRESHOLD,
  PROGRESS_CRITERIA,
  normalizeRating,
  ratedCriteria,
  type ProgressCriterion,
  type ProgressRecord,
} from "@/lib/progress-records";

/**
 * Relatório de Progresso — Etapa 2: relatório consolidado de um período, montado só a partir das
 * avaliações por aula (public.lesson_progress_records). Nada aqui inventa nota, média ou nível: um
 * critério sem avaliação no período fica sem média, e não há conversão para CEFR.
 * Os relatórios salvos ficam em public.progress_reports (RLS por professor); o banco recalcula a
 * contagem e o resumo na gravação, exige pelo menos FIRST_REPORT_THRESHOLD aulas avaliadas no
 * período e só permite editar título e texto depois de salvo.
 */
export const REPORT_TITLE_MAX = 200;
export const REPORT_BODY_MAX = 20000;

export interface CriterionSummary {
  count: number;
  average: number | null;
}
export type ProgressReportCriteria = Record<ProgressCriterion, CriterionSummary>;

export interface ProgressReportSummary {
  criteria: ProgressReportCriteria;
  first_lesson: string | null;
  last_lesson: string | null;
  record_ids: string[];
}

export interface ProgressReport {
  id: string;
  student_id: string;
  period_start: string;
  period_end: string;
  title: string;
  body: string;
  evaluated_lessons: number;
  summary: ProgressReportSummary;
  created_at: string;
  updated_at: string;
}

export interface DatedText {
  date: string;
  text: string;
}

export interface ProgressConsolidation {
  periodStart: string;
  periodEnd: string;
  evaluatedLessons: number;
  required: number;
  remaining: number;
  ready: boolean;
  criteria: ProgressReportCriteria;
  firstLesson: string | null;
  lastLesson: string | null;
  contents: DatedText[];
  notes: DatedText[];
  recordIds: string[];
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isIsoDate = (value: unknown): value is string =>
  typeof value === "string" && DATE_RE.test(value);

/** Período válido: duas datas ISO, início ≤ fim. */
export function isValidPeriod(start: string, end: string): boolean {
  return isIsoDate(start) && isIsoDate(end) && start <= end;
}

/** Avaliações com ao menos um critério dentro do período (inclusive), da mais antiga para a mais recente. */
export function recordsInPeriod<T extends Pick<ProgressRecord, "id" | "lesson_date">>(
  records: T[],
  start: string,
  end: string,
): T[] {
  if (!isValidPeriod(start, end)) return [];
  return records
    .filter(
      (r) =>
        isIsoDate(r.lesson_date) &&
        r.lesson_date >= start &&
        r.lesson_date <= end &&
        ratedCriteria(r as Partial<Record<ProgressCriterion, unknown>>).length > 0,
    )
    .sort((a, b) => a.lesson_date.localeCompare(b.lesson_date) || a.id.localeCompare(b.id));
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function emptyCriteria(): ProgressReportCriteria {
  return Object.fromEntries(
    PROGRESS_CRITERIA.map((k) => [k, { count: 0, average: null }]),
  ) as ProgressReportCriteria;
}

/**
 * Consolida as avaliações do período: média só dos critérios efetivamente avaliados (mesma regra do
 * banco: média aritmética arredondada em 2 casas), conteúdos e observações com a data da aula.
 */
export function consolidateProgress(
  records: ProgressRecord[],
  start: string,
  end: string,
): ProgressConsolidation {
  const inPeriod = recordsInPeriod(records, start, end);
  const criteria = emptyCriteria();
  for (const key of PROGRESS_CRITERIA) {
    const values = inPeriod
      .map((r) => normalizeRating(r[key]))
      .filter((v): v is NonNullable<typeof v> => v !== null);
    criteria[key] = {
      count: values.length,
      average: values.length ? round2(values.reduce((s, v) => s + v, 0) / values.length) : null,
    };
  }
  const evaluatedLessons = new Set(inPeriod.map((r) => r.event_id)).size;
  const texts = (pick: (r: ProgressRecord) => string | null) =>
    inPeriod
      .map((r) => ({ date: r.lesson_date, text: (pick(r) ?? "").trim() }))
      .filter((x) => x.text !== "");
  return {
    periodStart: start,
    periodEnd: end,
    evaluatedLessons,
    required: FIRST_REPORT_THRESHOLD,
    remaining: Math.max(0, FIRST_REPORT_THRESHOLD - evaluatedLessons),
    ready: evaluatedLessons >= FIRST_REPORT_THRESHOLD,
    criteria,
    firstLesson: inPeriod[0]?.lesson_date ?? null,
    lastLesson: inPeriod[inPeriod.length - 1]?.lesson_date ?? null,
    contents: texts((r) => r.content_covered),
    notes: texts((r) => r.notes),
    recordIds: inPeriod.map((r) => r.id),
  };
}

/** Período inicial: da primeira avaliação registrada até hoje (ou só hoje, sem avaliações). */
export function defaultReportPeriod(
  records: Array<Pick<ProgressRecord, "lesson_date">>,
  today: string,
) {
  const dates = records
    .map((r) => r.lesson_date)
    .filter(isIsoDate)
    .sort();
  const first = dates[0] ?? today;
  return {
    start: first <= today ? first : today,
    end: dates.length && dates[dates.length - 1] > today ? dates[dates.length - 1] : today,
  };
}

export interface ReportTextOptions {
  t: (key: string) => string;
  fmt: (template: string, ...args: Array<string | number>) => string;
  formatDate: (iso: string) => string;
  formatAverage: (n: number) => string;
  studentName: string;
}

export function defaultReportTitle(
  consolidation: Pick<ProgressConsolidation, "periodStart" | "periodEnd">,
  o: ReportTextOptions,
) {
  return o.fmt(
    o.t("progressReport.defaultTitle"),
    o.formatDate(consolidation.periodStart),
    o.formatDate(consolidation.periodEnd),
  );
}

/**
 * Texto inicial editável: apenas fatos registrados (aulas avaliadas, médias por critério, conteúdos e
 * observações). A conclusão fica para o professor escrever; nada de nível ou nota inventados.
 */
export function buildReportDraft(c: ProgressConsolidation, o: ReportTextOptions): string {
  const lines: string[] = [];
  lines.push(
    o.fmt(
      o.t("progressReport.draft.intro"),
      o.studentName,
      o.formatDate(c.periodStart),
      o.formatDate(c.periodEnd),
      c.evaluatedLessons,
    ),
  );
  lines.push("");
  lines.push(o.t("progressReport.draft.criteriaTitle"));
  for (const key of PROGRESS_CRITERIA) {
    const s = c.criteria[key];
    const label = o.t(`progress.criteria.${key}`);
    lines.push(
      s.average === null
        ? o.fmt(o.t("progressReport.draft.criterionNone"), label)
        : o.fmt(
            o.t(
              s.count === 1
                ? "progressReport.draft.criterionOne"
                : "progressReport.draft.criterion",
            ),
            label,
            o.formatAverage(s.average),
            s.count,
          ),
    );
  }
  if (c.contents.length) {
    lines.push("", o.t("progressReport.draft.contentsTitle"));
    for (const item of c.contents) lines.push(`• ${o.formatDate(item.date)}: ${item.text}`);
  }
  if (c.notes.length) {
    lines.push("", o.t("progressReport.draft.notesTitle"));
    for (const item of c.notes) lines.push(`• ${o.formatDate(item.date)}: ${item.text}`);
  }
  lines.push("", o.t("progressReport.draft.closingTitle"), o.t("progressReport.draft.closingHint"));
  return lines.join("\n").slice(0, REPORT_BODY_MAX);
}

/** Lê o resumo gravado pelo banco sem confiar no formato: valores inválidos viram "sem avaliação". */
export function normalizeSummary(raw: unknown): ProgressReportSummary {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const rawCriteria =
    obj.criteria && typeof obj.criteria === "object"
      ? (obj.criteria as Record<string, unknown>)
      : {};
  const criteria = emptyCriteria();
  for (const key of PROGRESS_CRITERIA) {
    const item =
      rawCriteria[key] && typeof rawCriteria[key] === "object"
        ? (rawCriteria[key] as Record<string, unknown>)
        : {};
    const count = Number(item.count);
    const average =
      item.average === null || item.average === undefined ? null : Number(item.average);
    const validCount = Number.isInteger(count) && count > 0 ? count : 0;
    criteria[key] = {
      count: validCount,
      average:
        validCount && average !== null && Number.isFinite(average) && average >= 1 && average <= 5
          ? average
          : null,
    };
  }
  return {
    criteria,
    first_lesson: isIsoDate(obj.first_lesson) ? obj.first_lesson : null,
    last_lesson: isIsoDate(obj.last_lesson) ? obj.last_lesson : null,
    record_ids: Array.isArray(obj.record_ids)
      ? obj.record_ids.filter((x): x is string => typeof x === "string")
      : [],
  };
}

export function canSaveReport(
  c: Pick<ProgressConsolidation, "ready" | "periodStart" | "periodEnd">,
  title: string,
  body: string,
) {
  return (
    c.ready &&
    isValidPeriod(c.periodStart, c.periodEnd) &&
    title.trim().length >= 1 &&
    title.trim().length <= REPORT_TITLE_MAX &&
    body.trim().length >= 1 &&
    body.length <= REPORT_BODY_MAX
  );
}

export type ProgressReportErrorKind =
  | "not_deployed"
  | "threshold"
  | "student"
  | "period"
  | "immutable"
  | "not_allowed"
  | "generic";

export function progressReportErrorKind(error: unknown): ProgressReportErrorKind {
  const e = (error ?? {}) as { code?: string; message?: string };
  const message = String(e.message ?? error ?? "");
  if (
    e.code === "42P01" ||
    e.code === "PGRST205" ||
    (/progress_reports/.test(message) && /does not exist|schema cache|not find/i.test(message))
  )
    return "not_deployed";
  if (message.includes("PROGRESS_REPORT_THRESHOLD") || message.includes("threshold_check"))
    return "threshold";
  if (message.includes("PROGRESS_REPORT_STUDENT")) return "student";
  if (message.includes("PROGRESS_REPORT_PERIOD") || message.includes("period_check"))
    return "period";
  if (message.includes("PROGRESS_REPORT_IMMUTABLE")) return "immutable";
  if (e.code === "42501" || /row-level security/.test(message)) return "not_allowed";
  return "generic";
}

const REPORT_COLUMNS =
  "id, student_id, period_start, period_end, title, body, evaluated_lessons, summary, created_at, updated_at";

function mapReport(row: Record<string, unknown>): ProgressReport {
  return {
    ...(row as unknown as ProgressReport),
    evaluated_lessons: Number(row.evaluated_lessons) || 0,
    summary: normalizeSummary(row.summary),
  };
}

export function progressReportsQueryKey(
  teacherId: string | undefined,
  studentId: string | undefined,
) {
  return ["progress-reports", teacherId ?? "", "student", studentId ?? ""] as const;
}

export async function fetchProgressReports(
  teacherId: string,
  studentId: string,
): Promise<ProgressReport[]> {
  if (!teacherId || !studentId) throw new Error("Missing progress report scope");
  const { data, error } = await supabase
    .from("progress_reports")
    .select(REPORT_COLUMNS)
    .eq("teacher_id", teacherId)
    .eq("student_id", studentId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data || []).map((row) => mapReport(row as unknown as Record<string, unknown>));
}

/**
 * Salva um relatório novo. Só envia aluno, período, título e texto: o banco define o professor,
 * recalcula aulas avaliadas e resumo a partir das avaliações e recusa períodos com menos de 5 aulas.
 * As avaliações originais nunca são alteradas.
 */
export async function createProgressReport(
  teacherId: string,
  input: { studentId: string; periodStart: string; periodEnd: string; title: string; body: string },
): Promise<ProgressReport> {
  if (!teacherId || !input.studentId) throw new Error("Missing progress report scope");
  if (!isValidPeriod(input.periodStart, input.periodEnd)) throw new Error("PROGRESS_REPORT_PERIOD");
  const { data, error } = await supabase
    .from("progress_reports")
    .insert({
      student_id: input.studentId,
      period_start: input.periodStart,
      period_end: input.periodEnd,
      title: input.title.trim(),
      body: input.body.trim(),
      // Placeholder exigido pelo NOT NULL; o gatilho do banco sobrescreve com a contagem real.
      evaluated_lessons: 0,
    })
    .select(REPORT_COLUMNS)
    .single();
  if (error) throw error;
  return mapReport(data as unknown as Record<string, unknown>);
}

/** Edita apenas título e texto de um relatório salvo (período, contagem e resumo são imutáveis). */
export async function updateProgressReport(
  teacherId: string,
  reportId: string,
  input: { title: string; body: string },
): Promise<ProgressReport> {
  if (!teacherId || !reportId) throw new Error("Missing progress report scope");
  const { data, error } = await supabase
    .from("progress_reports")
    .update({ title: input.title.trim(), body: input.body.trim() })
    .eq("id", reportId)
    .eq("teacher_id", teacherId)
    .select(REPORT_COLUMNS)
    .single();
  if (error) throw error;
  return mapReport(data as unknown as Record<string, unknown>);
}

/** Relatório salvo → mesma forma usada na pré-visualização/PDF de um relatório novo. */
export function consolidationFromReport(
  report: ProgressReport,
): Pick<
  ProgressConsolidation,
  "periodStart" | "periodEnd" | "evaluatedLessons" | "criteria" | "ready"
> {
  return {
    periodStart: report.period_start,
    periodEnd: report.period_end,
    evaluatedLessons: report.evaluated_lessons,
    criteria: report.summary.criteria,
    ready: true,
  };
}

export function reportFileName(studentName: string, periodEnd: string) {
  const slug =
    studentName
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^A-Za-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase() || "aluno";
  return `relatorio-progresso-${slug}-${periodEnd}.pdf`;
}
