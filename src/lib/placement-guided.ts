import { supabase } from "@/lib/supabase";
import { CEFR_LEVELS, type CefrLevel, type PlacementSkill } from "@/lib/placement";

/**
 * Bloom Placement — Guided mode (teacher applies translation drills in a meeting).
 * Schema: docs/migrations/20261130120000_placement_guided_applications_manual.sql (manual SQL).
 * Reads go through RLS (only the responsible Pro teacher); every write goes through the
 * server-validated functions placement_start/record/finish_guided_* — the UI never inserts rows.
 */

export type ApplicationStatus = "in_progress" | "completed" | "cancelled";
export type ResponseOutcome = "correct" | "with_errors" | "no_answer";
export type SelectionSource = "suggested" | "manual";

export interface SnapshotItem {
  id: string;
  skill: PlacementSkill;
  level: CefrLevel;
  level_rank: number;
  item_type: string;
  section_position: number;
  position: number;
  prompt: { text?: string } & Record<string, unknown>;
  answer_key: { reference?: string } & Record<string, unknown>;
  metadata: Record<string, unknown>;
}

export interface ApplicationSnapshot {
  template: { id: string; title: string; version: number };
  sections: { id: string; skill: PlacementSkill; position: number; title: string | null }[];
  items: SnapshotItem[];
}

export interface PlacementApplication {
  id: string;
  teacher_id: string;
  student_id: string;
  template_id: string;
  template_version: number;
  template_title: string;
  snapshot: ApplicationSnapshot;
  mode: "guided" | "independent";
  skills: PlacementSkill[];
  status: ApplicationStatus;
  started_at: string;
  completed_at: string | null;
}

export type ApplicationSummary = Omit<PlacementApplication, "snapshot" | "teacher_id">;

export interface ResponseError {
  id: string;
  response_id: string;
  ordinal: number;
  start_offset: number;
  end_offset: number;
  expected_text: string;
  produced_text: string | null;
}

export interface ApplicationResponse {
  id: string;
  application_id: string;
  sequence: number;
  item_id: string;
  skill: PlacementSkill;
  level: CefrLevel;
  prompt_text: string;
  reference_text: string;
  outcome: ResponseOutcome;
  spoken_text: string | null;
  teacher_note: string | null;
  selection_source: SelectionSource;
  recorded_at: string;
  errors: ResponseError[];
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

type DbError = { code?: string; message?: string } | null | undefined;

export const PLACEMENT_GUIDED_NOT_DEPLOYED = "PLACEMENT_GUIDED_NOT_DEPLOYED";

/** The guided-mode migration is not applied yet (tables or functions missing). */
export function isGuidedNotDeployed(error: DbError): boolean {
  if (!error) return false;
  const message = error.message ?? "";
  return error.code === "42P01" || error.code === "PGRST205" || error.code === "PGRST202" || error.code === "42883"
    || (/placement_(applications|application_responses|response_errors)|placement_(start|record|finish)_guided/.test(message) && /does not exist|could not find/i.test(message));
}

export type GuidedErrorKind = "notDeployed" | "closed" | "duplicate" | "notPublished" | "noDrills" | "student" | "invalid" | "failed";

/** Teacher-facing reason for a refused guided-mode write (markers raised by the functions). */
export function guidedErrorKind(error: unknown): GuidedErrorKind {
  const message = error instanceof Error ? error.message : (error as DbError)?.message ?? "";
  if (message === PLACEMENT_GUIDED_NOT_DEPLOYED) return "notDeployed";
  if (message.includes("PLACEMENT_APPLICATION_CLOSED")) return "closed";
  if (message.includes("PLACEMENT_RESPONSE_DUPLICATE")) return "duplicate";
  if (message.includes("PLACEMENT_TEMPLATE_NOT_PUBLISHED")) return "notPublished";
  if (message.includes("PLACEMENT_NO_DRILL_ITEMS")) return "noDrills";
  if (message.includes("PLACEMENT_STUDENT_NOT_FOUND")) return "student";
  if (message.includes("PLACEMENT_ERROR_SPAN_INVALID") || message.includes("PLACEMENT_RESPONSE_INVALID")) return "invalid";
  return "failed";
}

function check(error: DbError): void {
  if (!error) return;
  if (isGuidedNotDeployed(error)) throw new Error(PLACEMENT_GUIDED_NOT_DEPLOYED);
  throw Object.assign(new Error(error.message || "placement_guided_request_failed"), { code: error.code });
}

// ---------------------------------------------------------------------------
// Reference marking (pure). Offsets are Unicode code points, end exclusive — the same unit the
// database uses (substring) — so a repeated word is identified by its position, never by its text.
// ---------------------------------------------------------------------------

export interface ReferenceToken {
  index: number;
  text: string;
  start: number;
  end: number;
  /** Words can be marked; spaces and punctuation cannot. */
  word: boolean;
}

const WORD_CHAR = /[\p{L}\p{N}'’-]/u;
const SPACE = /\s/u;

/** Words, runs of spaces and single punctuation marks, with code-point offsets. */
export function tokenizeReference(reference: string): ReferenceToken[] {
  const chars = Array.from(reference);
  const tokens: ReferenceToken[] = [];
  let i = 0;
  while (i < chars.length) {
    let j = i + 1;
    const word = WORD_CHAR.test(chars[i]);
    if (word) while (j < chars.length && WORD_CHAR.test(chars[j])) j++;
    else if (SPACE.test(chars[i])) while (j < chars.length && SPACE.test(chars[j])) j++;
    tokens.push({ index: tokens.length, text: chars.slice(i, j).join(""), start: i, end: j, word });
    i = j;
  }
  return tokens;
}

export interface MarkedSpan {
  start: number;
  end: number;
  expected: string;
  tokenIndexes: number[];
}

/**
 * Selected word tokens → error spans, one per marked word (so each substitution, e.g. "him" → "her",
 * is recorded on its own even when the wrong words are next to each other). The database also
 * accepts multi-word spans; this teacher view keeps the tap-one-word interaction.
 */
export function spansFromSelection(reference: string, tokens: readonly ReferenceToken[], selected: ReadonlySet<number>): MarkedSpan[] {
  const chars = Array.from(reference);
  return tokens
    .filter((token) => token.word && selected.has(token.index))
    .map((token) => ({ start: token.start, end: token.end, expected: chars.slice(token.start, token.end).join(""), tokenIndexes: [token.index] }));
}

/** Outcome implied by the marking: any span means "with errors". */
export function outcomeFromSpans(spans: readonly MarkedSpan[]): Extract<ResponseOutcome, "correct" | "with_errors"> {
  return spans.length > 0 ? "with_errors" : "correct";
}

/** Payload of p_errors: positions, the expected text (checked by the server) and what the student said. */
export function errorsPayload(spans: readonly MarkedSpan[], produced: Readonly<Record<number, string>>) {
  return spans.map((s) => {
    const said = (produced[s.start] ?? "").trim();
    return { start: s.start, end: s.end, expected: s.expected, ...(said ? { produced: said.slice(0, 200) } : {}) };
  });
}

/** Saved errors rendered over the reference: plain and marked segments, in order. */
export function referenceSegments(reference: string, errors: readonly Pick<ResponseError, "start_offset" | "end_offset" | "produced_text">[]) {
  const chars = Array.from(reference);
  const sorted = [...errors].sort((a, b) => a.start_offset - b.start_offset);
  const out: { text: string; error: boolean; produced: string | null }[] = [];
  let at = 0;
  for (const e of sorted) {
    if (e.start_offset > at) out.push({ text: chars.slice(at, e.start_offset).join(""), error: false, produced: null });
    out.push({ text: chars.slice(e.start_offset, e.end_offset).join(""), error: true, produced: e.produced_text });
    at = e.end_offset;
  }
  if (at < chars.length) out.push({ text: chars.slice(at).join(""), error: false, produced: null });
  return out;
}

// ---------------------------------------------------------------------------
// Next-question suggestion (pure, deterministic, no AI). It only picks what to ask next; it does
// NOT classify the student's CEFR level.
//
//  1. Candidates: snapshot questions not answered yet (never repeats).
//  2. Skill: stay in the skill of the last answer while it still has candidates and fewer than
//     MAX_PER_SKILL answers; otherwise move to the next selected skill (template section order)
//     that still has candidates.
//  3. Target level in that skill: no answer there yet → START_LEVEL (A2). Otherwise, from the level
//     of the last answer in that skill: correct → one level up; with exactly one error → same
//     level; two or more errors or "didn't know" → one level down. Clamped to A1–C2.
//  4. Pick the available level closest to the target (tie → the lower one).
//  5. Topic: at that level, prefer the topic of the last answer with errors in this skill
//     (reinforcement); otherwise a topic not yet asked in this skill (variety).
//  6. Tie-break: template order (section, position).
// ---------------------------------------------------------------------------

export const START_LEVEL: CefrLevel = "A2";
export const MAX_PER_SKILL = 6;

export type SuggestionReason = "start" | "up" | "same" | "down" | "nextSkill";
export interface Suggestion { item: SnapshotItem; reason: SuggestionReason; targetLevel: CefrLevel }

type AnsweredLike = Pick<ApplicationResponse, "item_id" | "skill" | "level" | "outcome" | "sequence"> & { errors: { length: number } | unknown[] };

export function itemTopic(item: Pick<SnapshotItem, "metadata">): string | null {
  const bank = item.metadata?.bank as { topic?: unknown } | undefined;
  const topic = bank?.topic ?? item.metadata?.topic;
  return typeof topic === "string" && topic.trim() ? topic.trim() : null;
}

const rank = (level: CefrLevel) => CEFR_LEVELS.indexOf(level);

export function nextTargetLevel(last: Pick<AnsweredLike, "level" | "outcome"> & { errorCount: number }): { level: CefrLevel; reason: SuggestionReason } {
  const at = rank(last.level);
  if (last.outcome === "correct") return { level: CEFR_LEVELS[Math.min(at + 1, CEFR_LEVELS.length - 1)], reason: "up" };
  if (last.outcome === "with_errors" && last.errorCount <= 1) return { level: last.level, reason: "same" };
  return { level: CEFR_LEVELS[Math.max(at - 1, 0)], reason: "down" };
}

export function suggestNextItem(snapshot: Pick<ApplicationSnapshot, "items" | "sections">, responses: readonly AnsweredLike[]): Suggestion | null {
  const answered = new Set(responses.map((r) => r.item_id));
  const candidates = snapshot.items.filter((i) => !answered.has(i.id));
  if (candidates.length === 0) return null;
  const ordered = [...responses].sort((a, b) => a.sequence - b.sequence);
  const last = ordered.at(-1);
  const skillOrder = [...new Set([...snapshot.sections].sort((a, b) => a.position - b.position).map((s) => s.skill)
    .concat(snapshot.items.map((i) => i.skill)))];
  const count = (skill: PlacementSkill) => ordered.filter((r) => r.skill === skill).length;
  const hasCandidates = (skill: PlacementSkill) => candidates.some((i) => i.skill === skill);

  let skill: PlacementSkill | undefined;
  let changedSkill = false;
  if (last && hasCandidates(last.skill) && count(last.skill) < MAX_PER_SKILL) skill = last.skill;
  else {
    const from = last ? skillOrder.indexOf(last.skill) : -1;
    const rotated = [...skillOrder.slice(from + 1), ...skillOrder.slice(0, from + 1)];
    skill = rotated.find((s) => hasCandidates(s) && count(s) < MAX_PER_SKILL) ?? rotated.find(hasCandidates);
    changedSkill = Boolean(last);
  }
  if (!skill) return null;

  const inSkill = ordered.filter((r) => r.skill === skill);
  const lastInSkill = inSkill.at(-1);
  const errorCount = (r: AnsweredLike) => (Array.isArray(r.errors) ? r.errors.length : (r.errors as { length: number }).length);
  const target = lastInSkill
    ? nextTargetLevel({ level: lastInSkill.level, outcome: lastInSkill.outcome, errorCount: errorCount(lastInSkill) })
    : { level: START_LEVEL, reason: "start" as SuggestionReason };

  const pool = candidates.filter((i) => i.skill === skill);
  const distance = (i: SnapshotItem) => Math.abs(rank(i.level) - rank(target.level));
  const best = Math.min(...pool.map(distance));
  const nearest = pool.filter((i) => distance(i) === best);
  const lowest = Math.min(...nearest.map((i) => rank(i.level)));
  const atLevel = nearest.filter((i) => rank(i.level) === lowest);

  const topicsAsked = new Set(inSkill.map((r) => itemTopic(snapshot.items.find((i) => i.id === r.item_id) ?? { metadata: {} })).filter(Boolean));
  const lastErrorItem = [...inSkill].reverse().find((r) => r.outcome !== "correct");
  const reinforce = lastErrorItem ? itemTopic(snapshot.items.find((i) => i.id === lastErrorItem.item_id) ?? { metadata: {} }) : null;
  const byOrder = (a: SnapshotItem, b: SnapshotItem) => a.section_position - b.section_position || a.position - b.position;
  const sorted = [...atLevel].sort(byOrder);
  const pick = (reinforce && sorted.find((i) => itemTopic(i) === reinforce))
    || sorted.find((i) => { const tp = itemTopic(i); return tp !== null && !topicsAsked.has(tp); })
    || sorted[0];
  return { item: pick, reason: changedSkill && !lastInSkill ? "nextSkill" : target.reason, targetLevel: target.level };
}

/** Remaining questions (not answered), in template order, for the manual chooser. */
export function remainingItems(snapshot: Pick<ApplicationSnapshot, "items">, responses: readonly Pick<ApplicationResponse, "item_id">[]): SnapshotItem[] {
  const answered = new Set(responses.map((r) => r.item_id));
  return snapshot.items.filter((i) => !answered.has(i.id)).sort((a, b) => a.section_position - b.section_position || a.position - b.position);
}

// ---------------------------------------------------------------------------
// Data access (session client, RLS; writes only through the database functions)
// ---------------------------------------------------------------------------

const SUMMARY_COLUMNS = "id,student_id,template_id,template_version,template_title,mode,skills,status,started_at,completed_at";

export async function fetchApplications(): Promise<(ApplicationSummary & { responses: number })[]> {
  const { data, error } = await supabase.from("placement_applications").select(SUMMARY_COLUMNS).order("started_at", { ascending: false }).limit(200);
  check(error);
  const rows = (data ?? []) as ApplicationSummary[];
  const counts: Record<string, number> = {};
  if (rows.length) {
    const res = await supabase.from("placement_application_responses").select("application_id").in("application_id", rows.map((r) => r.id));
    check(res.error);
    for (const r of (res.data ?? []) as { application_id: string }[]) counts[r.application_id] = (counts[r.application_id] ?? 0) + 1;
  }
  return rows.map((r) => ({ ...r, responses: counts[r.id] ?? 0 }));
}

export async function fetchApplication(id: string): Promise<{ application: PlacementApplication; responses: ApplicationResponse[] } | null> {
  const [appRes, respRes, errRes] = await Promise.all([
    supabase.from("placement_applications").select(`${SUMMARY_COLUMNS},teacher_id,snapshot`).eq("id", id).maybeSingle(),
    supabase.from("placement_application_responses").select("id,application_id,sequence,item_id,skill,level,prompt_text,reference_text,outcome,spoken_text,teacher_note,selection_source,recorded_at").eq("application_id", id).order("sequence"),
    supabase.from("placement_response_errors").select("id,response_id,ordinal,start_offset,end_offset,expected_text,produced_text").eq("application_id", id).order("ordinal"),
  ]);
  check(appRes.error); check(respRes.error); check(errRes.error);
  if (!appRes.data) return null;
  const errors = (errRes.data ?? []) as ResponseError[];
  const responses = ((respRes.data ?? []) as Omit<ApplicationResponse, "errors">[]).map((r) => ({ ...r, errors: errors.filter((e) => e.response_id === r.id) }));
  return { application: appRes.data as PlacementApplication, responses };
}

/** Enabled skills of a template and how many active drills each one has (drives the start form). */
export async function fetchTemplateDrillSkills(templateId: string): Promise<{ skill: PlacementSkill; position: number; drills: number }[]> {
  const [sections, items] = await Promise.all([
    supabase.from("placement_sections").select("skill,position,enabled").eq("template_id", templateId).order("position"),
    supabase.from("placement_items").select("skill,item_type,active").eq("template_id", templateId),
  ]);
  if (sections.error) throw Object.assign(new Error(sections.error.message), { code: sections.error.code });
  if (items.error) throw Object.assign(new Error(items.error.message), { code: items.error.code });
  const drills = (items.data ?? []) as { skill: PlacementSkill; item_type: string; active: boolean }[];
  return ((sections.data ?? []) as { skill: PlacementSkill; position: number; enabled: boolean }[])
    .filter((s) => s.enabled)
    .map((s) => ({ skill: s.skill, position: s.position, drills: drills.filter((i) => i.skill === s.skill && i.active && i.item_type === "translation_drill").length }));
}

export async function startGuidedApplication(studentId: string, templateId: string, skills: readonly PlacementSkill[]): Promise<{ application_id: string; resumed: boolean }> {
  const { data, error } = await supabase.rpc("placement_start_guided_application", { p_student_id: studentId, p_template_id: templateId, p_skills: [...skills] });
  check(error);
  return data as { application_id: string; resumed: boolean };
}

export async function recordGuidedResponse(input: {
  applicationId: string; itemId: string; outcome: ResponseOutcome; errors: ReturnType<typeof errorsPayload>;
  spokenText: string; note: string; source: SelectionSource;
}): Promise<{ response_id: string; sequence: number }> {
  const { data, error } = await supabase.rpc("placement_record_guided_response", {
    p_application_id: input.applicationId, p_item_id: input.itemId, p_outcome: input.outcome, p_errors: input.errors,
    p_spoken_text: input.spokenText.trim() || null, p_teacher_note: input.note.trim() || null, p_selection_source: input.source,
  });
  check(error);
  return data as { response_id: string; sequence: number };
}

export async function finishGuidedApplication(applicationId: string, status: "completed" | "cancelled"): Promise<void> {
  const { error } = await supabase.rpc("placement_finish_guided_application", { p_application_id: applicationId, p_status: status });
  check(error);
}
