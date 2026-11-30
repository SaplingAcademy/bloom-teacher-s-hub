import { supabase } from "@/lib/supabase";

/**
 * Relatório de Progresso — Etapa 1: uma avaliação por aluno e por aula (public.lesson_progress_records).
 * Critérios opcionais de 1 a 5 estrelas; null = não avaliado (nunca zero). Sem cálculo de CEFR.
 * Leitura/escrita pelo cliente de sessão sob RLS; o banco define professor e data da aula.
 */
export const PROGRESS_CRITERIA = [
  "pronunciation",
  "listening",
  "content_mastery",
  "english_communication",
  "task_completion",
  "effort",
] as const;
export type ProgressCriterion = (typeof PROGRESS_CRITERIA)[number];
export type ProgressRating = 1 | 2 | 3 | 4 | 5;
export type ProgressRatings = Record<ProgressCriterion, ProgressRating | null>;

export const PROGRESS_SCALE = [1, 2, 3, 4, 5] as const;
/** Avaliações (aulas distintas) necessárias para o primeiro relatório. */
export const FIRST_REPORT_THRESHOLD = 5;
export const PROGRESS_TEXT_MAX = 4000;

export interface ProgressRecord extends ProgressRatings {
  id: string;
  event_id: string;
  student_id: string;
  lesson_date: string;
  content_covered: string | null;
  notes: string | null;
  updated_at: string;
}

export interface ProgressDraft {
  ratings: ProgressRatings;
  contentCovered: string;
  notes: string;
}

const COLUMNS = `id, event_id, student_id, lesson_date, ${PROGRESS_CRITERIA.join(", ")}, content_covered, notes, updated_at`;

export function emptyRatings(): ProgressRatings {
  return Object.fromEntries(PROGRESS_CRITERIA.map((key) => [key, null])) as ProgressRatings;
}

export function emptyDraft(): ProgressDraft {
  return { ratings: emptyRatings(), contentCovered: "", notes: "" };
}

export function draftFromRecord(record: ProgressRecord | null | undefined): ProgressDraft {
  if (!record) return emptyDraft();
  const ratings = emptyRatings();
  for (const key of PROGRESS_CRITERIA) ratings[key] = normalizeRating(record[key]);
  return { ratings, contentCovered: record.content_covered ?? "", notes: record.notes ?? "" };
}

export function normalizeRating(value: unknown): ProgressRating | null {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 5 ? (n as ProgressRating) : null;
}

export function ratedCriteria(ratings: Partial<Record<ProgressCriterion, unknown>>): ProgressCriterion[] {
  return PROGRESS_CRITERIA.filter((key) => normalizeRating(ratings[key]) !== null);
}

export function canSaveDraft(draft: ProgressDraft): boolean {
  return ratedCriteria(draft.ratings).length >= 1
    && draft.contentCovered.length <= PROGRESS_TEXT_MAX && draft.notes.length <= PROGRESS_TEXT_MAX;
}

/** Linha enviada ao banco: critérios não avaliados vão como null (nunca 0); textos vazios viram null. */
export function draftToRow(draft: ProgressDraft) {
  if (!canSaveDraft(draft)) throw new Error("PROGRESS_NO_RATING");
  const row: Record<string, string | number | null> = {};
  for (const key of PROGRESS_CRITERIA) row[key] = normalizeRating(draft.ratings[key]);
  row.content_covered = draft.contentCovered.trim() || null;
  row.notes = draft.notes.trim() || null;
  return row as Record<ProgressCriterion, ProgressRating | null> & { content_covered: string | null; notes: string | null };
}

/** Conta aulas distintas avaliadas (uma avaliação com vários critérios conta uma vez). */
export function countEvaluatedLessons(records: Array<Pick<ProgressRecord, "event_id"> & Partial<ProgressRatings>>): number {
  return new Set(records.filter((r) => ratedCriteria(r).length > 0).map((r) => r.event_id)).size;
}

export function firstReportProgress(count: number) {
  const done = Math.max(0, count);
  return { done: Math.min(done, FIRST_REPORT_THRESHOLD), total: FIRST_REPORT_THRESHOLD, available: done >= FIRST_REPORT_THRESHOLD };
}

export type ProgressErrorKind = "not_deployed" | "duplicate" | "cancelled" | "not_allowed" | "no_rating" | "generic";

export function progressErrorKind(error: unknown): ProgressErrorKind {
  const e = (error ?? {}) as { code?: string; message?: string };
  const message = String(e.message ?? error ?? "");
  if (e.code === "42P01" || e.code === "PGRST205" || /lesson_progress_records/.test(message) && /does not exist|schema cache|not find/i.test(message)) return "not_deployed";
  if (message.includes("PROGRESS_NO_RATING") || message.includes("rated_check")) return "no_rating";
  if (message.includes("PROGRESS_EVENT_CANCELLED")) return "cancelled";
  if (e.code === "23505") return "duplicate";
  if (e.code === "42501" || /row-level security|PROGRESS_RECORD_IMMUTABLE/.test(message)) return "not_allowed";
  return "generic";
}

function mapRecord(row: Record<string, unknown>): ProgressRecord {
  const record = { ...row } as unknown as ProgressRecord;
  for (const key of PROGRESS_CRITERIA) record[key] = normalizeRating(row[key]);
  return record;
}

export async function fetchProgressForEvent(teacherId: string, eventId: string): Promise<ProgressRecord[]> {
  if (!teacherId || !eventId) throw new Error("Missing progress scope");
  const { data, error } = await supabase.from("lesson_progress_records").select(COLUMNS)
    .eq("teacher_id", teacherId).eq("event_id", eventId);
  if (error) throw error;
  return (data || []).map((row) => mapRecord(row as unknown as Record<string, unknown>));
}

export async function fetchProgressForStudent(teacherId: string, studentId: string): Promise<ProgressRecord[]> {
  if (!teacherId || !studentId) throw new Error("Missing progress scope");
  const { data, error } = await supabase.from("lesson_progress_records").select(COLUMNS)
    .eq("teacher_id", teacherId).eq("student_id", studentId)
    .order("lesson_date", { ascending: false });
  if (error) throw error;
  return (data || []).map((row) => mapRecord(row as unknown as Record<string, unknown>));
}

/**
 * Cria ou edita a avaliação deste aluno nesta aula. A chave única (event_id, student_id) garante
 * que salvar de novo atualiza a mesma linha em vez de duplicar. Retorna o que o banco gravou.
 */
export async function saveProgressRecord(teacherId: string, eventId: string, studentId: string, draft: ProgressDraft): Promise<ProgressRecord> {
  if (!teacherId || !eventId || !studentId) throw new Error("Missing progress scope");
  const row = draftToRow(draft);
  const existing = await supabase.from("lesson_progress_records").select("id")
    .eq("teacher_id", teacherId).eq("event_id", eventId).eq("student_id", studentId).maybeSingle();
  if (existing.error) throw existing.error;
  const result = existing.data
    ? await supabase.from("lesson_progress_records").update(row)
      .eq("id", existing.data.id).eq("teacher_id", teacherId).select(COLUMNS).single()
    : await supabase.from("lesson_progress_records").insert({ ...row, event_id: eventId, student_id: studentId })
      .select(COLUMNS).single();
  if (result.error) {
    // Outra aba criou a avaliação no meio do caminho: atualiza a existente, sem duplicar.
    if (!existing.data && result.error.code === "23505") return saveProgressRecord(teacherId, eventId, studentId, draft);
    throw result.error;
  }
  return mapRecord(result.data as unknown as Record<string, unknown>);
}

export interface ProgressLessonOption {
  event_id: string;
  date: string;
  class_id: string | null;
}

/**
 * Aulas que o aluno pode receber avaliação: individuais dele ou da turma em que é membro ativo,
 * já ocorridas (até hoje) e não canceladas. Não precisam ser consecutivas.
 */
export async function fetchStudentEvaluableLessons(teacherId: string, studentId: string, today: string): Promise<ProgressLessonOption[]> {
  if (!teacherId || !studentId) throw new Error("Missing progress scope");
  const members = await supabase.from("class_members").select("class_id")
    .eq("teacher_id", teacherId).eq("student_id", studentId).eq("status", "active").is("left_at", null);
  if (members.error) throw members.error;
  const classIds = [...new Set((members.data || []).map((m) => m.class_id).filter(Boolean))];
  const scope = classIds.length ? `student_id.eq.${studentId},class_id.in.(${classIds.join(",")})` : `student_id.eq.${studentId}`;
  const { data, error } = await supabase.from("calendar_events").select("id, date, class_id, status")
    .eq("teacher_id", teacherId).or(scope).lte("date", today)
    .order("date", { ascending: false }).limit(60);
  if (error) throw error;
  return (data || []).filter((e) => e.date && e.status !== "Cancelled")
    .map((e) => ({ event_id: e.id, date: e.date, class_id: e.class_id ?? null }));
}

export function progressQueryKey(teacherId: string | undefined, studentId: string | undefined) {
  return ["progress-records", teacherId ?? "", "student", studentId ?? ""] as const;
}
export function progressEventQueryKey(teacherId: string | undefined, eventId: string | undefined) {
  return ["progress-records", teacherId ?? "", "event", eventId ?? ""] as const;
}
