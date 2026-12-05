/**
 * Bloom Student — acesso a dados pelo cliente de sessão (RLS/RPC). Nenhuma chave privada aqui.
 * Aluno: só RPCs student_portal_* (projeções publicadas). Professor: tabelas próprias sob RLS e
 * RPCs para emitir acesso, ligar/desligar e corrigir.
 */
import { supabase } from "@/lib/supabase";

// ---------- tipos compartilhados ----------
export type QuestionKind =
  | "multiple_choice"
  | "true_false"
  | "short_text"
  | "open"
  | "external_link";
export type ActivityStatus = "draft" | "published" | "unpublished";
export type SubmissionStatus = "not_started" | "in_progress" | "submitted" | "graded";
export type LibraryCategory =
  | "reading"
  | "listening"
  | "vocabulary"
  | "grammar"
  | "games"
  | "videos"
  | "useful_links"
  | "audio"
  | "study_guides";
export type AnswerValue = string | number | boolean;
export type Answers = Record<string, AnswerValue>;

export const QUESTION_KINDS: QuestionKind[] = [
  "multiple_choice",
  "true_false",
  "short_text",
  "open",
  "external_link",
];
export const LIBRARY_CATEGORIES: LibraryCategory[] = [
  "reading",
  "listening",
  "vocabulary",
  "grammar",
  "games",
  "videos",
  "audio",
  "useful_links",
  "study_guides",
];
export const CEFR_LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;
export const AGE_RANGES = ["kids", "teens", "adults", "all"] as const;
export const SKILLS = [
  "reading",
  "listening",
  "speaking",
  "writing",
  "vocabulary",
  "grammar",
] as const;

export interface MaterialLink {
  title: string;
  url: string;
}

// ---------- aluno ----------
export interface StudentMe {
  student_name: string;
  teacher_name: string | null;
  language_studied: string | null;
  level: string | null;
}
export interface StudentLesson {
  event_id: string;
  lesson_date: string;
  start_time: string | null;
  end_time: string | null;
  status: string | null;
  delivery_mode: string | null;
  location_link: string | null;
  class_name: string | null;
  title: string;
  summary: string | null;
  objectives: string | null;
  content_covered: string | null;
  homework: string | null;
  materials: MaterialLink[];
  published_at: string | null;
}
export interface StudentActivitySummary {
  activity_id: string;
  title: string;
  instructions: string | null;
  due_at: string | null;
  question_count: number;
  submission_status: SubmissionStatus;
  submitted_at: string | null;
  feedback_released: boolean;
  score: number | null;
  max_score: number | null;
}
export interface StudentQuestion {
  id: string;
  position: number;
  kind: QuestionKind;
  prompt: string;
  options: string[] | null;
  url: string | null;
  points: number;
  answer_key: { index?: number; value?: boolean; accepted?: string[] } | null;
  result: { correct: boolean | null; points: number | null } | null;
}
export interface StudentActivityDetail {
  activity: { id: string; title: string; instructions: string | null; due_at: string | null };
  questions: StudentQuestion[];
  submission: {
    status: Exclude<SubmissionStatus, "not_started">;
    answers: Answers;
    started_at: string;
    submitted_at: string | null;
    feedback_released: boolean;
    feedback: string | null;
    score: number | null;
    max_score: number | null;
  } | null;
}
export interface StudentLibraryItem {
  item_id: string;
  title: string;
  description: string | null;
  category: LibraryCategory;
  content_type: "link" | "text";
  url: string | null;
  body_text: string | null;
  cefr_level: string | null;
  age_range: string | null;
  skills: string[];
  topic: string | null;
  language: string | null;
  published_at: string | null;
}
export interface StudentProgress {
  assigned: number;
  completed: number;
  pending: number;
  overdue: number;
  lessons_published: number;
  history: Array<{
    activity_id: string;
    title: string;
    status: SubmissionStatus;
    submitted_at: string | null;
    feedback_released: boolean;
    feedback: string | null;
    score: number | null;
    max_score: number | null;
  }>;
}

function unwrap<T>(result: { data: unknown; error: { message?: string } | null }): T {
  if (result.error) throw new Error(result.error.message || "request_failed");
  return result.data as T;
}

export const studentApi = {
  me: async () => unwrap<StudentMe>(await supabase.rpc("student_portal_me")),
  lessons: async () => unwrap<StudentLesson[]>(await supabase.rpc("student_portal_lessons")) ?? [],
  activities: async () =>
    unwrap<StudentActivitySummary[]>(await supabase.rpc("student_portal_activities")) ?? [],
  activity: async (id: string) =>
    unwrap<StudentActivityDetail>(
      await supabase.rpc("student_portal_activity", { p_activity: id }),
    ),
  saveAnswers: async (id: string, answers: Answers) =>
    unwrap<{ status: string }>(
      await supabase.rpc("student_portal_save_answers", { p_activity: id, p_answers: answers }),
    ),
  submit: async (id: string, answers: Answers) =>
    unwrap<{ status: string; feedback_released: boolean }>(
      await supabase.rpc("student_portal_submit", { p_activity: id, p_answers: answers }),
    ),
  library: async () =>
    unwrap<StudentLibraryItem[]>(await supabase.rpc("student_portal_library")) ?? [],
  progress: async () => unwrap<StudentProgress>(await supabase.rpc("student_portal_progress")),
};

// ---------- professor ----------
export interface PortalAccount {
  id: string;
  student_id: string;
  email: string;
  status: "invited" | "active" | "disabled";
  code_purpose: "activate" | "reset" | null;
  code_expires_at: string | null;
  activated_at: string | null;
}
export const PORTAL_ACCOUNT_COLUMNS =
  "id, student_id, email, status, code_purpose, code_expires_at, activated_at";

export interface LessonPublication {
  id: string;
  event_id: string;
  title: string;
  summary: string | null;
  objectives: string | null;
  content_covered: string | null;
  homework: string | null;
  materials: MaterialLink[];
  origin: string;
  published: boolean;
  published_at: string | null;
}
export interface TeacherActivity {
  id: string;
  title: string;
  instructions: string | null;
  origin: "manual" | "template" | "library" | "ai";
  status: ActivityStatus;
  due_at: string | null;
  auto_release: boolean;
  published_at: string | null;
  created_at: string;
}
export interface TeacherQuestion {
  id: string;
  activity_id: string;
  position: number;
  kind: QuestionKind;
  prompt: string;
  options: string[] | null;
  answer_key: { index?: number; value?: boolean; accepted?: string[] } | null;
  url: string | null;
  points: number;
}
export interface TeacherAssignment {
  id: string;
  activity_id: string;
  student_id: string | null;
  class_id: string | null;
}
export interface TeacherSubmission {
  id: string;
  activity_id: string;
  student_id: string;
  status: Exclude<SubmissionStatus, "not_started">;
  answers: Answers;
  question_results: Record<string, { correct: boolean | null; points: number | null }>;
  manual_scores: Record<string, number>;
  score: number | null;
  max_score: number | null;
  feedback: string | null;
  feedback_released: boolean;
  submitted_at: string | null;
}
export interface TeacherLibraryItem {
  id: string;
  title: string;
  description: string | null;
  category: LibraryCategory;
  content_type: "link" | "text";
  url: string | null;
  body_text: string | null;
  cefr_level: string | null;
  age_range: string | null;
  skills: string[];
  topic: string | null;
  language: string | null;
  status: "draft" | "published" | "archived";
  audience: "assigned" | "all_my_students";
  cover_image_url: string | null;
  resource_type: "text" | "link" | "video" | "audio" | "study_guide" | "game_link";
  estimated_minutes: number | null;
  collection: string | null;
}

export const teacherPortalApi = {
  available: async () => unwrap<boolean>(await supabase.rpc("student_portal_available")) === true,
  accounts: async () =>
    unwrap<PortalAccount[]>(
      await supabase.from("student_portal_accounts").select(PORTAL_ACCOUNT_COLUMNS),
    ) ?? [],
  issueCode: async (studentId: string, email: string | null) => {
    const rows = unwrap<Array<{ code: string; purpose: "activate" | "reset"; expires_at: string }>>(
      await supabase.rpc("student_portal_issue_code", { p_student: studentId, p_email: email }),
    );
    if (!rows?.[0]) throw new Error("request_failed");
    return rows[0];
  },
  setAccess: async (studentId: string, enabled: boolean) =>
    unwrap<string>(
      await supabase.rpc("student_portal_set_access", { p_student: studentId, p_enabled: enabled }),
    ),
  publications: async () =>
    unwrap<LessonPublication[]>(
      await supabase
        .from("student_lesson_publications")
        .select(
          "id, event_id, title, summary, objectives, content_covered, homework, materials, origin, published, published_at",
        ),
    ) ?? [],
  activities: async () =>
    unwrap<TeacherActivity[]>(
      await supabase
        .from("student_activities")
        .select(
          "id, title, instructions, origin, status, due_at, auto_release, published_at, created_at",
        )
        .order("created_at", { ascending: false }),
    ) ?? [],
  questions: async (activityId: string) =>
    unwrap<TeacherQuestion[]>(
      await supabase
        .from("student_activity_questions")
        .select("id, activity_id, position, kind, prompt, options, answer_key, url, points")
        .eq("activity_id", activityId)
        .order("position"),
    ) ?? [],
  assignments: async (activityId: string) =>
    unwrap<TeacherAssignment[]>(
      await supabase
        .from("student_activity_assignments")
        .select("id, activity_id, student_id, class_id")
        .eq("activity_id", activityId),
    ) ?? [],
  submissions: async (activityId: string) =>
    unwrap<TeacherSubmission[]>(
      await supabase
        .from("student_activity_submissions")
        .select(
          "id, activity_id, student_id, status, answers, question_results, manual_scores, score, max_score, feedback, feedback_released, submitted_at",
        )
        .eq("activity_id", activityId)
        .neq("status", "in_progress"),
    ) ?? [],
  grade: async (
    submissionId: string,
    manualScores: Record<string, number>,
    feedback: string,
    release: boolean,
  ) =>
    unwrap<{ status: string }>(
      await supabase.rpc("student_portal_grade_submission", {
        p_submission: submissionId,
        p_manual_scores: manualScores,
        p_feedback: feedback,
        p_release: release,
      }),
    ),
  library: async () =>
    unwrap<TeacherLibraryItem[]>(
      await supabase
        .from("student_library_items")
        .select(
          "id, title, description, category, content_type, url, body_text, cefr_level, age_range, skills, topic, language, status, audience, cover_image_url, resource_type, estimated_minutes, collection",
        )
        .order("created_at", { ascending: false }),
    ) ?? [],
};

export interface RosterStudent {
  id: string;
  full_name: string;
  status: string | null;
}
export interface RosterClass {
  id: string;
  name: string;
  status: string | null;
}
export interface PortalLessonEvent {
  id: string;
  date: string;
  start_time: string | null;
  end_time: string | null;
  student_id: string | null;
  class_id: string | null;
  event_type: string | null;
  title: string | null;
  student_name: string | null;
  status: string | null;
}

type Target = { student_id: string | null; class_id: string | null };
const targetKey = (t: Target) => (t.student_id ? `s:${t.student_id}` : `c:${t.class_id}`);

/** Escritas do professor: tabelas próprias sob RLS (teacher_id = auth.uid()) e gatilhos de validação. */
export const teacherPortalWrites = {
  /** Só id/nome/status: o portal não lê dados financeiros nem de contato do aluno. */
  roster: async () => {
    const [students, classes] = await Promise.all([
      supabase.from("students").select("id, full_name, status").order("full_name"),
      supabase.from("classes").select("id, name, status").neq("status", "archived").order("name"),
    ]);
    return {
      students: unwrap<RosterStudent[]>(students) ?? [],
      classes: unwrap<RosterClass[]>(classes) ?? [],
    };
  },
  /** Aulas da agenda no intervalo (sem notas privadas) e o conteúdo/tarefa dos planos (sem notas). */
  lessonsInRange: async (from: string, to: string) => {
    const events =
      unwrap<PortalLessonEvent[]>(
        await supabase
          .from("calendar_events")
          .select(
            "id, date, start_time, end_time, student_id, class_id, event_type, title, student_name, status",
          )
          .gte("date", from)
          .lte("date", to)
          .or("event_type.is.null,event_type.neq.custom")
          .order("date", { ascending: false })
          .order("start_time", { ascending: false }),
      ) ?? [];
    const ids = events.map((e) => e.id);
    const plans = ids.length
      ? (unwrap<Array<{ event_id: string; content: string | null; homework: string | null }>>(
          await supabase
            .from("lesson_plans")
            .select("event_id, content, homework")
            .in("event_id", ids),
        ) ?? [])
      : [];
    return { events, plans: new Map(plans.map((p) => [p.event_id, p])) };
  },
  savePublication: async (
    eventId: string,
    existingId: string | null,
    values: Omit<LessonPublication, "id" | "event_id" | "published_at">,
  ) => {
    const query = existingId
      ? supabase.from("student_lesson_publications").update(values).eq("id", existingId)
      : supabase.from("student_lesson_publications").insert({ ...values, event_id: eventId });
    unwrap(await query);
  },
  setPublicationPublished: async (id: string, published: boolean) =>
    unwrap(await supabase.from("student_lesson_publications").update({ published }).eq("id", id)),
  createActivity: async (values: {
    title: string;
    instructions: string | null;
    due_at: string | null;
    auto_release: boolean;
  }) =>
    unwrap<{ id: string }>(
      await supabase
        .from("student_activities")
        .insert({ ...values, origin: "manual" })
        .select("id")
        .single(),
    ).id,
  updateActivity: async (
    id: string,
    values: Partial<
      Pick<TeacherActivity, "title" | "instructions" | "due_at" | "auto_release" | "status">
    >,
  ) => unwrap(await supabase.from("student_activities").update(values).eq("id", id)),
  deleteActivity: async (id: string) =>
    unwrap(await supabase.from("student_activities").delete().eq("id", id)),
  addQuestion: async (
    activityId: string,
    position: number,
    payload: Omit<TeacherQuestion, "id" | "activity_id" | "position">,
  ) =>
    unwrap(
      await supabase
        .from("student_activity_questions")
        .insert({ ...payload, activity_id: activityId, position }),
    ),
  deleteQuestion: async (id: string) =>
    unwrap(await supabase.from("student_activity_questions").delete().eq("id", id)),
  /** Sincroniza atribuições (aluno ou turma) sem recriar as que já existem. */
  syncAssignments: async (
    table:
      | "student_activity_assignments"
      | "student_library_assignments"
      | "student_game_assignments",
    parentColumn: "activity_id" | "item_id" | "game_id",
    parentId: string,
    current: Array<Target & { id: string }>,
    wanted: Target[],
  ) => {
    const wantedKeys = new Set(wanted.map(targetKey));
    const currentKeys = new Set(current.map(targetKey));
    const remove = current.filter((c) => !wantedKeys.has(targetKey(c))).map((c) => c.id);
    const add = wanted
      .filter((w) => !currentKeys.has(targetKey(w)))
      .map((w) => ({ ...w, [parentColumn]: parentId }));
    if (remove.length) unwrap(await supabase.from(table).delete().in("id", remove));
    if (add.length) unwrap(await supabase.from(table).insert(add));
  },
  libraryAssignments: async (itemId: string) =>
    unwrap<Array<Target & { id: string }>>(
      await supabase
        .from("student_library_assignments")
        .select("id, student_id, class_id")
        .eq("item_id", itemId),
    ) ?? [],
  saveLibraryItem: async (id: string | null, values: Omit<TeacherLibraryItem, "id">) => {
    if (id) {
      unwrap(await supabase.from("student_library_items").update(values).eq("id", id));
      return id;
    }
    return unwrap<{ id: string }>(
      await supabase.from("student_library_items").insert(values).select("id").single(),
    ).id;
  },
  deleteLibraryItem: async (id: string) =>
    unwrap(await supabase.from("student_library_items").delete().eq("id", id)),
};

/** Mensagem de erro de RPC → chave estável (os códigos vêm das funções SQL). */
export function portalErrorKey(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const known = [
    "portal_disabled",
    "student_not_found",
    "invalid_email",
    "email_in_use",
    "too_many_requests",
    "access_disabled",
    "activity_locked",
    "activity_without_questions",
    "activity_has_submissions",
    "grading_incomplete",
    "invalid_scores",
    "event_not_found",
    "already_submitted",
    "activity_not_found",
    "student_access_denied",
    "ACCESS_SUBSCRIPTION_REQUIRED",
  ];
  return known.find((code) => message.includes(code)) ?? "generic";
}
