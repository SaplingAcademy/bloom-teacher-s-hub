/**
 * Bloom Student — ecossistema (20261209120000): planos/jornada, aulas com itens vinculados,
 * biblioteca pessoal, Bloom Games e progresso. Cliente de sessão apenas (RLS/RPC).
 * Aluno: só RPCs student_portal_*. Professor: tabelas próprias sob RLS.
 */
import { supabase } from "@/lib/supabase";
import type { MaterialLink } from "./api";
import type {
  AttemptResult,
  ContentOrigin,
  GamePayload,
  GameResponse,
  GameSettings,
  GameType,
  SetItem,
  SetKind,
} from "./games";

function unwrap<T>(result: { data: unknown; error: { message?: string } | null }): T {
  if (result.error) throw new Error(result.error.message || "request_failed");
  return result.data as T;
}

export type LessonState = "held" | "upcoming" | "not_confirmed" | "cancelled";
/** null = professor ocultou a presença desta aula. */
export type AttendanceView = "present" | "absent" | "late" | "excused" | "not_recorded" | null;
export type EcoLibraryCategory =
  | "reading"
  | "listening"
  | "vocabulary"
  | "grammar"
  | "videos"
  | "audio"
  | "useful_links"
  | "study_guides"
  | "games";
export const ECO_LIBRARY_CATEGORIES: EcoLibraryCategory[] = [
  "reading",
  "listening",
  "vocabulary",
  "grammar",
  "videos",
  "audio",
  "useful_links",
  "study_guides",
];
export type ResourceType = "text" | "link" | "video" | "audio" | "study_guide" | "game_link";
export const RESOURCE_TYPES: ResourceType[] = [
  "text",
  "link",
  "video",
  "audio",
  "study_guide",
  "game_link",
];

// ---------- aluno ----------
export interface StudentPlanSummary {
  plan_id: string;
  title: string;
  description: string | null;
  class_name: string | null;
  concluded: boolean;
  lessons: number;
  held: number;
  next_date: string | null;
}
export interface StudentLessonSummary {
  event_id: string;
  lesson_number: number | null;
  date: string;
  start_time: string | null;
  end_time: string | null;
  title: string;
  objectives: string | null;
  content_covered: string | null;
  class_name: string | null;
  state: LessonState;
  attendance: AttendanceView;
  materials: number;
  activities: number;
  activities_done: number;
  games: number;
  games_done: number;
}
export interface StudentLessonDetail extends StudentLessonSummary {
  plan: { plan_id: string; title: string } | null;
  summary: string | null;
  homework: string | null;
  published_at: string | null;
  delivery_mode: string | null;
  location_link: string | null;
  links: MaterialLink[];
  library: Array<{
    item_id: string;
    title: string;
    category: EcoLibraryCategory;
    resource_type: ResourceType;
    estimated_minutes: number | null;
    cover_image_url: string | null;
  }>;
  activity_items: Array<{
    activity_id: string;
    title: string;
    due_at: string | null;
    status: string;
    feedback_released: boolean;
  }>;
  game_items: Array<{
    game_id: string;
    title: string;
    game_type: GameType;
    due_at: string | null;
    attempts: number;
    best_score: number | null;
    first_score: number | null;
    last_score: number | null;
    best_with_answers: boolean;
  }>;
}
export interface StudentLibraryEntry {
  item_id: string;
  title: string;
  description: string | null;
  category: EcoLibraryCategory;
  resource_type: ResourceType;
  content_type: "link" | "text";
  cover_image_url: string | null;
  cefr_level: string | null;
  age_range: string | null;
  skills: string[];
  topic: string | null;
  language: string | null;
  estimated_minutes: number | null;
  published_at: string | null;
  teacher_name: string | null;
  saved: boolean;
  favorite: boolean;
  last_viewed_at: string | null;
  folders: string[];
}
export interface StudentLibraryContent {
  item_id: string;
  title: string;
  description: string | null;
  category: EcoLibraryCategory;
  resource_type: ResourceType;
  content_type: "link" | "text";
  url: string | null;
  body_text: string | null;
  cover_image_url: string | null;
  cefr_level: string | null;
  topic: string | null;
  estimated_minutes: number | null;
}
export interface StudentFolder {
  folder_id: string;
  name: string;
  created_at: string;
  items: string[];
}
export interface StudentGameSummary {
  game_id: string;
  title: string;
  game_type: GameType;
  instructions: string | null;
  due_at: string | null;
  max_attempts: number | null;
  published_at: string | null;
  show_answers: boolean;
  attempts: number;
  in_progress: boolean;
  best_score: number | null;
  /** Primeira, última e melhor nota (tentativas concluídas). */
  first_score: number | null;
  last_score: number | null;
  /** A melhor nota veio de uma tentativa feita depois de o gabarito ter sido liberado. */
  best_with_answers: boolean;
  last_played_at: string | null;
}
export interface StudentGameDetail {
  game_id: string;
  title: string;
  game_type: GameType;
  instructions: string | null;
  due_at: string | null;
  max_attempts: number | null;
  pair_mode: string | null;
  show_answers: boolean;
  attempts: Array<{
    attempt_id: string;
    attempt_no: number;
    status: "in_progress" | "completed";
    score: number | null;
    correct: number;
    errors: number;
    total: number;
    answers_known: boolean;
    started_at: string;
    finished_at: string | null;
  }>;
}
export interface StudentGameStart {
  attempt_id: string;
  attempt_no: number;
  game_type: GameType;
  title: string;
  instructions: string | null;
  pair_mode: string | null;
  total: number;
  payload: GamePayload;
  progress: {
    correct: number;
    errors: number;
    answered: Record<string, boolean> | null;
    matched: string[] | null;
  };
}
export interface StudentEcoProgress {
  assigned: number;
  completed: number;
  pending: number;
  overdue: number;
  lessons_published: number;
  lessons_held: number;
  attendance: Record<"present" | "late" | "absent" | "excused" | "not_recorded", number>;
  games: {
    available: number;
    played: number;
    attempts: number;
    results: Array<{
      game_id: string;
      title: string;
      game_type: GameType;
      attempts: number;
      best_score: number | null;
      first_score: number | null;
      last_score: number | null;
      best_with_answers: boolean;
      last_at: string | null;
    }>;
  };
  materials_viewed: number;
  history: Array<{
    activity_id: string;
    title: string;
    status: string;
    submitted_at: string | null;
    feedback_released: boolean;
    feedback: string | null;
    score: number | null;
    max_score: number | null;
  }>;
}

export const studentEcoApi = {
  plans: async () => unwrap<StudentPlanSummary[]>(await supabase.rpc("student_portal_plans")) ?? [],
  plan: async (planId: string) =>
    unwrap<{
      plan: Omit<StudentPlanSummary, "lessons" | "held" | "next_date">;
      lessons: StudentLessonSummary[];
    }>(await supabase.rpc("student_portal_plan", { p_plan: planId })),
  lesson: async (eventId: string) =>
    unwrap<StudentLessonDetail>(await supabase.rpc("student_portal_lesson", { p_event: eventId })),
  libraryItems: async () =>
    unwrap<StudentLibraryEntry[]>(await supabase.rpc("student_portal_library_items")) ?? [],
  libraryOpen: async (itemId: string) =>
    unwrap<StudentLibraryContent>(
      await supabase.rpc("student_portal_library_open", { p_item: itemId }),
    ),
  libraryMark: async (itemId: string, saved: boolean | null, favorite: boolean | null) =>
    unwrap<{ saved: boolean; favorite: boolean }>(
      await supabase.rpc("student_portal_library_mark", {
        p_item: itemId,
        p_saved: saved,
        p_favorite: favorite,
      }),
    ),
  folders: async () => unwrap<StudentFolder[]>(await supabase.rpc("student_portal_folders")) ?? [],
  folderSave: async (folderId: string | null, name: string) =>
    unwrap<string>(
      await supabase.rpc("student_portal_folder_save", { p_folder: folderId, p_name: name }),
    ),
  folderDelete: async (folderId: string) =>
    unwrap(await supabase.rpc("student_portal_folder_delete", { p_folder: folderId })),
  folderItem: async (folderId: string, itemId: string, add: boolean) =>
    unwrap(
      await supabase.rpc("student_portal_folder_item", {
        p_folder: folderId,
        p_item: itemId,
        p_add: add,
      }),
    ),
  games: async () => unwrap<StudentGameSummary[]>(await supabase.rpc("student_portal_games")) ?? [],
  game: async (gameId: string) =>
    unwrap<StudentGameDetail>(await supabase.rpc("student_portal_game", { p_game: gameId })),
  gameStart: async (gameId: string) =>
    unwrap<StudentGameStart>(await supabase.rpc("student_portal_game_start", { p_game: gameId })),
  gameAnswer: async (attemptId: string, itemId: string | null, response: GameResponse) =>
    unwrap<{ correct: boolean; done: boolean }>(
      await supabase.rpc("student_portal_game_answer", {
        p_attempt: attemptId,
        p_item: itemId,
        p_response: response,
      }),
    ),
  gameFinish: async (attemptId: string) =>
    unwrap<AttemptResult>(
      await supabase.rpc("student_portal_game_finish", { p_attempt: attemptId }),
    ),
  gameAttempt: async (attemptId: string) =>
    unwrap<AttemptResult>(
      await supabase.rpc("student_portal_game_attempt", { p_attempt: attemptId }),
    ),
  progress: async () => unwrap<StudentEcoProgress>(await supabase.rpc("student_portal_progress")),
};

// ---------- professor ----------
export interface LearningPlan {
  id: string;
  student_id: string | null;
  class_id: string | null;
  document_id: string | null;
  title: string;
  description: string | null;
  status: "draft" | "published";
  origin: ContentOrigin;
  published_at: string | null;
}
export interface PlanDocument {
  id: string;
  title: string | null;
  plan_number: number;
}
export interface PlanLessonRow {
  event_id: string;
  lesson_number: number | null;
  content: string | null;
  homework: string | null;
  completed: boolean | null;
  date: string | null;
  start_time: string | null;
  status: string | null;
  student_id: string | null;
  class_id: string | null;
}
export interface LessonLink {
  id: string;
  event_id: string;
  kind: "library" | "activity" | "game";
  library_item_id: string | null;
  activity_id: string | null;
  game_id: string | null;
  position: number;
}
export interface GameSetRow {
  id: string;
  title: string;
  kind: SetKind;
  items: SetItem[];
  origin: ContentOrigin;
  updated_at: string;
}
export interface GameRow {
  id: string;
  set_id: string;
  game_type: GameType;
  title: string;
  instructions: string | null;
  settings: GameSettings;
  status: "draft" | "published" | "unpublished";
  due_at: string | null;
  origin: ContentOrigin;
  approved_at: string | null;
  published_at: string | null;
  created_at: string;
}
/** Colunas permitidas ao professor (o gabarito interno "state" não é legível). */
export interface GameAttemptRow {
  id: string;
  game_id: string;
  student_id: string;
  attempt_no: number;
  status: "in_progress" | "completed";
  total_items: number;
  correct_count: number;
  error_count: number;
  score: number | null;
  /** Começou quando o aluno já podia conhecer o gabarito (tentativa anterior com gabarito liberado). */
  answers_known: boolean;
  started_at: string;
  finished_at: string | null;
}
export interface TeacherStudentProgress {
  attendance: Record<"present" | "late" | "absent" | "excused", number>;
  lessons_published: number;
  lessons_held: number;
  activities: { assigned: number; submitted: number; graded: number; released: number };
  games: {
    available: number;
    played: number;
    attempts: number;
    results: Array<{
      game_id: string;
      title: string;
      game_type: GameType;
      show_answers: boolean;
      attempts: number;
      best_score: number | null;
      first_score: number | null;
      last_score: number | null;
      best_with_answers: boolean;
      last_at: string | null;
    }>;
  };
  materials: { available: number; viewed: number };
  plans: Array<{
    plan_id: string;
    title: string;
    status: string;
    lessons_published: number;
    lessons_held: number;
  }>;
}

type Subject = { student_id: string | null; class_id: string | null };
const PLAN_COLS =
  "id, student_id, class_id, document_id, title, description, status, origin, published_at";
const GAME_COLS =
  "id, set_id, game_type, title, instructions, settings, status, due_at, origin, approved_at, published_at, created_at";
const ATTEMPT_COLS =
  "id, game_id, student_id, attempt_no, status, total_items, correct_count, error_count, score, answers_known, started_at, finished_at";

export const teacherEcoApi = {
  plans: async () =>
    unwrap<LearningPlan[]>(
      await supabase.from("student_learning_plans").select(PLAN_COLS).order("created_at"),
    ) ?? [],
  documents: async (subject: Subject) => {
    let q = supabase.from("lesson_plan_documents").select("id, title, plan_number");
    q = subject.student_id
      ? q.eq("student_id", subject.student_id)
      : q.eq("class_id", subject.class_id!);
    return unwrap<PlanDocument[]>(await q.order("plan_number", { ascending: false })) ?? [];
  },
  /** Lições do Lesson Plan escolhido (ativo ou concluído), sem notas privadas. */
  planLessons: async (subject: Subject, documentId: string | null): Promise<PlanLessonRow[]> => {
    let q = supabase
      .from("lesson_plans")
      .select("event_id, lesson_number, content, homework, completed, student_id, class_id");
    q = documentId
      ? q.eq("archived_document_id", documentId)
      : (subject.student_id
          ? q.eq("student_id", subject.student_id)
          : q.eq("class_id", subject.class_id!)
        ).is("archived_document_id", null);
    const rows =
      unwrap<Array<Omit<PlanLessonRow, "date" | "start_time" | "status">>>(
        await q.order("lesson_number", { ascending: true }),
      ) ?? [];
    const ids = rows.map((r) => r.event_id);
    const events = ids.length
      ? (unwrap<
          Array<{ id: string; date: string; start_time: string | null; status: string | null }>
        >(
          await supabase
            .from("calendar_events")
            .select("id, date, start_time, status")
            .in("id", ids),
        ) ?? [])
      : [];
    const byId = new Map(events.map((e) => [e.id, e]));
    return rows
      .map((r) => {
        const e = byId.get(r.event_id);
        return {
          ...r,
          date: e?.date ?? null,
          start_time: e?.start_time ?? null,
          status: e?.status ?? null,
        };
      })
      .sort(
        (a, b) =>
          (a.date ?? "").localeCompare(b.date ?? "") ||
          (a.lesson_number ?? 0) - (b.lesson_number ?? 0),
      );
  },
  createPlan: async (
    values: Subject & { document_id: string | null; title: string; description: string | null },
  ) =>
    unwrap<{ id: string }>(
      await supabase
        .from("student_learning_plans")
        .insert({ ...values, origin: "manual" })
        .select("id")
        .single(),
    ).id,
  updatePlan: async (
    id: string,
    values: Partial<Pick<LearningPlan, "title" | "description" | "status">>,
  ) => unwrap(await supabase.from("student_learning_plans").update(values).eq("id", id)),
  deletePlan: async (id: string) =>
    unwrap(await supabase.from("student_learning_plans").delete().eq("id", id)),
  links: async (eventIds: string[]) =>
    eventIds.length
      ? (unwrap<LessonLink[]>(
          await supabase
            .from("student_lesson_links")
            .select("id, event_id, kind, library_item_id, activity_id, game_id, position")
            .in("event_id", eventIds),
        ) ?? [])
      : [],
  addLink: async (eventId: string, kind: LessonLink["kind"], itemId: string) =>
    unwrap(
      await supabase.from("student_lesson_links").insert({
        event_id: eventId,
        kind,
        library_item_id: kind === "library" ? itemId : null,
        activity_id: kind === "activity" ? itemId : null,
        game_id: kind === "game" ? itemId : null,
      }),
    ),
  removeLink: async (id: string) =>
    unwrap(await supabase.from("student_lesson_links").delete().eq("id", id)),
  /** Presença visível ao aluno por aula publicada (o professor pode ocultar). */
  attendanceFlags: async (eventIds: string[]) =>
    eventIds.length
      ? (unwrap<Array<{ event_id: string; show_attendance: boolean }>>(
          await supabase
            .from("student_lesson_publications")
            .select("event_id, show_attendance")
            .in("event_id", eventIds),
        ) ?? [])
      : [],
  setShowAttendance: async (eventId: string, value: boolean) =>
    unwrap(
      await supabase
        .from("student_lesson_publications")
        .update({ show_attendance: value })
        .eq("event_id", eventId),
    ),
  sets: async () =>
    unwrap<GameSetRow[]>(
      await supabase
        .from("student_game_sets")
        .select("id, title, kind, items, origin, updated_at")
        .order("updated_at", { ascending: false }),
    ) ?? [],
  saveSet: async (
    id: string | null,
    // com jogo publicado usando o conjunto, só o título pode mudar (itens travados no banco)
    values: { title: string; kind?: SetKind; items?: SetItem[] },
  ) => {
    if (id) {
      unwrap(await supabase.from("student_game_sets").update(values).eq("id", id));
      return id;
    }
    return unwrap<{ id: string }>(
      await supabase
        .from("student_game_sets")
        .insert({ ...values, origin: "manual" })
        .select("id")
        .single(),
    ).id;
  },
  deleteSet: async (id: string) =>
    unwrap(await supabase.from("student_game_sets").delete().eq("id", id)),
  games: async () =>
    unwrap<GameRow[]>(
      await supabase
        .from("student_games")
        .select(GAME_COLS)
        .order("created_at", { ascending: false }),
    ) ?? [],
  createGame: async (values: {
    set_id: string;
    game_type: GameType;
    title: string;
    instructions: string | null;
    settings: GameSettings;
    due_at: string | null;
    origin?: ContentOrigin;
  }) =>
    unwrap<{ id: string }>(
      await supabase
        .from("student_games")
        .insert({ origin: "manual", ...values })
        .select("id")
        .single(),
    ).id,
  updateGame: async (
    id: string,
    values: Partial<
      Pick<
        GameRow,
        "title" | "instructions" | "settings" | "status" | "due_at" | "game_type" | "set_id"
      >
    >,
  ) => unwrap(await supabase.from("student_games").update(values).eq("id", id)),
  deleteGame: async (id: string) =>
    unwrap(await supabase.from("student_games").delete().eq("id", id)),
  gameAssignments: async (gameId: string) =>
    unwrap<Array<Subject & { id: string }>>(
      await supabase
        .from("student_game_assignments")
        .select("id, student_id, class_id")
        .eq("game_id", gameId),
    ) ?? [],
  attempts: async (gameId: string) =>
    unwrap<GameAttemptRow[]>(
      await supabase
        .from("student_game_attempts")
        .select(ATTEMPT_COLS)
        .eq("game_id", gameId)
        .order("started_at", { ascending: false }),
    ) ?? [],
  studentProgress: async (studentId: string) =>
    unwrap<TeacherStudentProgress>(
      await supabase.rpc("student_portal_teacher_progress", { p_student: studentId }),
    ),
};

/**
 * Resumo das tentativas concluídas de um aluno (mesmas regras de bloom_student_game_stats no banco):
 * primeira (menor número), última (término mais recente), melhor nota e se a melhor veio de uma
 * tentativa feita depois de o gabarito ter sido liberado.
 */
export function summarizeAttempts(
  list: Pick<GameAttemptRow, "attempt_no" | "status" | "score" | "answers_known" | "finished_at">[],
) {
  const done = list.filter((a) => a.status === "completed");
  if (done.length === 0)
    return { attempts: 0, first: null, last: null, best: null, bestWithAnswers: false };
  const byNo = [...done].sort((a, b) => a.attempt_no - b.attempt_no);
  const byEnd = [...done].sort(
    (a, b) =>
      (b.finished_at ?? "").localeCompare(a.finished_at ?? "") || b.attempt_no - a.attempt_no,
  );
  const byScore = [...done].sort(
    (a, b) => Number(b.score ?? -1) - Number(a.score ?? -1) || a.attempt_no - b.attempt_no,
  );
  return {
    attempts: done.length,
    first: byNo[0].score,
    last: byEnd[0].score,
    best: byScore[0].score,
    bestWithAnswers: Boolean(byScore[0].answers_known),
  };
}

/** Erros do ecossistema → chave estável de tradução (códigos vindos das funções SQL). */
export function ecoErrorKey(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const known = [
    "no_attempts_left",
    "already_answered",
    "attempt_not_found",
    "game_not_found",
    "game_has_attempts",
    "game_locked",
    "game_set_incompatible",
    "game_not_enough_items",
    "game_quiz_needs_text_answers",
    "set_kind_locked",
    "set_locked_published",
    "folder_name_taken",
    "folder_name_invalid",
    "folder_limit",
    "folder_full",
    "folder_not_found",
    "item_not_found",
    "lesson_not_found",
    "plan_not_found",
    "plan_document_mismatch",
    "link_owner_mismatch",
    "invalid_response",
    "violates foreign key",
    "duplicate key",
    "student_access_denied",
    "ACCESS_SUBSCRIPTION_REQUIRED",
  ];
  const hit = known.find((code) => message.includes(code));
  if (hit === "violates foreign key") return "set_in_use";
  if (hit === "duplicate key") return "duplicate";
  return hit ?? "generic";
}
