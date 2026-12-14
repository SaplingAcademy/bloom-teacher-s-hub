/**
 * Data access for interactive games. Teachers use their own session client under RLS
 * (`interactive_games`, teacher_id = auth.uid()); shared links only call the two public RPCs.
 * A missing migration surfaces as GameApiError("unavailable") so the UI never fakes persistence.
 */
import { supabase } from "@/lib/supabase";
import { newShareToken } from "./random";
import { normalizeMeta, normalizeTags, type LibraryMeta, type Visibility } from "./blueprint";
import {
  isGameKind,
  type CheckRequest,
  type CheckResult,
  type GameDraft,
  type GameRecord,
  type GameStatus,
  type PlayableGame,
} from "./types";

export type GameApiErrorCode =
  | "unavailable"
  | "not_authenticated"
  | "not_found"
  | "subscription"
  | "invalid" // the database refused "ready" (detail = issue key, same as the editor's)
  | "publish" // the database refused publishing (detail = PublishIssue key)
  | "rate_limited" // too many plays started on this game/client
  | "limit" // check budget of this play used up
  | "session" // play expired or unknown
  | "failed";
export class GameApiError extends Error {
  constructor(
    public code: GameApiErrorCode,
    public detail?: string,
  ) {
    super(`interactive-games:${code}`);
    this.name = "GameApiError";
  }
}

type PgError = { code?: string; message?: string; details?: string | null } | null;
export function classifyError(error: PgError): GameApiErrorCode {
  const code = error?.code ?? "";
  if (["42P01", "PGRST205", "PGRST202", "42883"].includes(code)) return "unavailable";
  if (/ACCESS_SUBSCRIPTION_REQUIRED/.test(error?.message ?? "")) return "subscription";
  if (code === "23514" && /GAME_INVALID/.test(error?.message ?? "")) return "invalid";
  if (code === "23514" && /GAME_PUBLISH_INVALID/.test(error?.message ?? "")) return "publish";
  if (code === "PGRST116" || code === "P0002") return "not_found";
  return "failed";
}
const fail = (error: PgError): never => {
  const code = classifyError(error);
  throw new GameApiError(code, code === "invalid" || code === "publish" ? (error?.details ?? undefined) : undefined);
};

const COLUMNS =
  "id, kind, title, description, content, settings, status, shared, share_token, created_at, updated_at";
/** Library columns (20261228120000). Read only when installed; older databases fall back to COLUMNS. */
const LIBRARY_COLUMNS = `${COLUMNS}, language, level, audience, theme, tags, visibility, published_at, moderation_removed_at, schema_version, engine_version, source_game_id`;
const isMissingColumn = (error: PgError) => error?.code === "42703" || error?.code === "PGRST204";
/** Set after the first read: whether the library columns exist (reset only by a reload). */
let libraryColumns: boolean | null = null;
/** true/false once known; null before the first read or write. */
export const libraryInstalled = (): boolean | null => libraryColumns;
export const GAMES_QUERY_KEY = (teacherId: string | undefined) =>
  ["interactive-games", teacherId] as const;

// Supabase generated types do not know this manual-migration table yet.
const table = () => (supabase as unknown as { from: (t: string) => any }).from("interactive_games"); // eslint-disable-line @typescript-eslint/no-explicit-any
const rpc = (fn: string, args: Record<string, unknown>) =>
  (
    supabase as unknown as {
      rpc: (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: PgError }>;
    }
  ).rpc(fn, args);

function toRecord(row: Record<string, unknown>): GameRecord {
  if (!isGameKind(row.kind)) throw new GameApiError("failed");
  const library =
    "visibility" in row
      ? {
          meta: normalizeMeta(row as Partial<Record<keyof LibraryMeta, unknown>>),
          visibility: (row.visibility === "published" ? "published" : "private") as Visibility,
          published_at: typeof row.published_at === "string" ? row.published_at : null,
          removed: Boolean(row.moderation_removed_at),
          schema_version: Number(row.schema_version ?? 1),
          engine_version: Number(row.engine_version ?? 1),
          source_game_id: typeof row.source_game_id === "string" ? row.source_game_id : null,
        }
      : undefined;
  return {
    ...(library ? { library } : {}),
    id: String(row.id),
    kind: row.kind,
    title: String(row.title ?? ""),
    description: String(row.description ?? ""),
    content: (row.content ?? {}) as GameRecord["content"],
    settings: (row.settings ?? {}) as GameRecord["settings"],
    status: row.status === "ready" ? "ready" : "draft",
    shared: Boolean(row.shared),
    share_token: String(row.share_token ?? ""),
    created_at: String(row.created_at ?? ""),
    updated_at: String(row.updated_at ?? ""),
  };
}

/** Runs a select with the library columns, falling back to the original ones when not installed. */
async function selectRows<T>(run: (columns: string) => PromiseLike<{ data: T; error: PgError }>) {
  if (libraryColumns !== false) {
    const result = await run(LIBRARY_COLUMNS);
    if (!isMissingColumn(result.error)) {
      if (!result.error) libraryColumns = true;
      return result;
    }
    libraryColumns = false;
  }
  return run(COLUMNS);
}

export async function listGames(): Promise<GameRecord[]> {
  const { data, error } = await selectRows((c) => table().select(c).order("updated_at", { ascending: false }));
  if (error) fail(error);
  return ((data ?? []) as Record<string, unknown>[]).map(toRecord);
}

export async function getGame(id: string): Promise<GameRecord> {
  const { data, error } = await selectRows((c) => table().select(c).eq("id", id).maybeSingle());
  if (error) fail(error);
  if (!data) throw new GameApiError("not_found");
  return toRecord(data as Record<string, unknown>);
}

const metaPayload = (meta: LibraryMeta | undefined) =>
  meta
    ? {
        language: meta.language,
        level: meta.level,
        audience: meta.audience,
        theme: meta.theme.trim(),
        tags: normalizeTags(meta.tags),
      }
    : {};
/**
 * Writes with the library columns; if the database does not have them yet (migration pending), the
 * same write is retried once with the original columns only, so the games keep working as before.
 */
async function writeRow(
  build: (columns: string, withMeta: boolean) => PromiseLike<{ data: unknown; error: PgError }>,
): Promise<GameRecord> {
  let result = await build(libraryColumns === false ? COLUMNS : LIBRARY_COLUMNS, libraryColumns !== false);
  if (isMissingColumn(result.error) && libraryColumns !== false) {
    libraryColumns = false;
    result = await build(COLUMNS, false);
  } else if (!result.error && libraryColumns === null) {
    libraryColumns = true;
  }
  if (result.error) fail(result.error);
  return toRecord(result.data as Record<string, unknown>);
}

/** Inserts or updates; returns the row the database confirmed. A ready game keeps its sharing. */
export async function saveGame(
  draft: GameDraft,
  status: GameStatus,
  untitled: string,
): Promise<GameRecord> {
  return writeRow((columns, withMeta) => {
    const payload = {
      kind: draft.kind,
      title: draft.title.trim() || untitled,
      description: draft.description.trim(),
      content: draft.content,
      settings: draft.settings,
      status,
      ...(status === "draft" ? { shared: false } : {}),
      ...(withMeta ? metaPayload(draft.meta) : {}),
    };
    const query = draft.id ? table().update(payload).eq("id", draft.id) : table().insert(payload);
    return query.select(columns).single();
  });
}

export async function duplicateGame(game: GameRecord, suffix: string): Promise<GameRecord> {
  return writeRow((columns, withMeta) =>
    table()
      .insert({
        kind: game.kind,
        title: `${game.title} ${suffix}`.slice(0, 120),
        description: game.description,
        content: game.content,
        settings: game.settings,
        status: "draft",
        ...(withMeta ? metaPayload(game.library?.meta) : {}),
      })
      .select(columns)
      .single(),
  );
}

export async function deleteGame(id: string): Promise<void> {
  const { error } = await table().delete().eq("id", id);
  if (error) fail(error);
}

/** Turns the link on/off; `rotate` issues a new token so old links stop working. */
export async function setSharing(id: string, shared: boolean, rotate = false): Promise<GameRecord> {
  return writeRow((columns) =>
    table()
      .update({ shared, ...(rotate ? { share_token: newShareToken() } : {}) })
      .eq("id", id)
      .select(columns)
      .single(),
  );
}

export const shareUrl = (token: string, origin = globalThis.location?.origin ?? "") =>
  `${origin}/jogar/${token}`;

// ---------- public link ----------
export async function fetchPublicGame(token: string): Promise<PlayableGame | null> {
  const { data, error } = await rpc("interactive_game_public", { p_token: token });
  if (error) fail(error);
  const row = data as PlayableGame | null;
  return row && isGameKind(row.kind) ? row : null;
}

/** Opens a play on a shared link (the server limits plays per client and per game). */
export async function startPublicPlay(token: string): Promise<string> {
  const { data, error } = await rpc("interactive_game_start", { p_token: token });
  if (error) fail(error);
  const row = data as { session?: string; error?: string } | null;
  if (row?.error === "rate_limited") throw new GameApiError("rate_limited");
  if (!row?.session) throw new GameApiError("not_found");
  return row.session;
}

export async function checkPublicAnswer(
  token: string,
  session: string,
  request: CheckRequest,
): Promise<CheckResult> {
  const { data, error } = await rpc("interactive_game_check", {
    p_token: token,
    p_session: session,
    p_answer: request,
  });
  if (error) fail(error);
  const row = data as (CheckResult & { error?: string }) | null;
  if (row?.error === "session") throw new GameApiError("session");
  if (row?.error === "limit") throw new GameApiError("limit");
  if (!row || typeof row.correct !== "boolean") throw new GameApiError("not_found");
  return row;
}

/**
 * Checker for a shared link: opens a play lazily on the first answer (none for games without
 * answer keys) and once more if the play expired. `reset()` starts a new play (restart).
 */
export function publicChecker(token: string) {
  let play: Promise<string> | null = null;
  const open = () =>
    (play ??= startPublicPlay(token).catch((e) => ((play = null), Promise.reject(e))));
  const check = async (request: CheckRequest): Promise<CheckResult> => {
    try {
      return await checkPublicAnswer(token, await open(), request);
    } catch (e) {
      if (!(e instanceof GameApiError) || e.code !== "session") throw e;
      play = null;
      return checkPublicAnswer(token, await open(), request);
    }
  };
  return { check, reset: () => void (play = null) };
}

/** Publishes (after the teacher confirmed) or unpublishes an own game; the database validates. */
export async function setVisibility(
  id: string,
  visibility: Visibility,
  meta?: LibraryMeta & { description?: string },
): Promise<GameRecord> {
  const { data, error } = await table()
    .update({
      visibility,
      ...metaPayload(meta),
      ...(meta?.description !== undefined ? { description: meta.description.trim() } : {}),
    })
    .eq("id", id)
    .select(LIBRARY_COLUMNS)
    .single();
  if (error) fail(error);
  return toRecord(data);
}
