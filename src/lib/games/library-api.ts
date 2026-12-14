/**
 * Games library data access (docs/migrations/20261228120000_games_library_manual.sql). Cards come
 * from `game_library_list` (metadata only, paginated, never the content); the full blueprint is read
 * only to play or reuse (`game_library_get`). Own games keep using the table under RLS (api.ts).
 * Favorites are references (one row per teacher and game); "Use as template" copies the blueprint
 * on the server (`game_library_copy`). A missing migration surfaces as GameApiError("unavailable").
 */
import { supabase } from "@/lib/supabase";
import { classifyError, GameApiError, getGame } from "./api";
import {
  LIBRARY_PAGE_SIZE,
  normalizeMeta,
  sectionScope,
  type LibraryMeta,
  type LibrarySearch,
  type Visibility,
} from "./blueprint";
import {
  isGameKind,
  type GameContent,
  type GameDraft,
  type GameKind,
  type GameSettings,
  type GameStatus,
} from "./types";

type PgError = { code?: string; message?: string; details?: string | null } | null;
const client = supabase as unknown as {
  rpc: (f: string, a?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: PgError }>;
  from: (t: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
};
const fail = (error: PgError): never => {
  throw new GameApiError(classifyError(error), error?.details ?? undefined);
};

export interface LibraryCard {
  id: string;
  kind: GameKind;
  title: string;
  description: string;
  meta: LibraryMeta;
  status: GameStatus;
  visibility: Visibility;
  publishedAt: string | null;
  updatedAt: string;
  isOwner: boolean;
  isFavorite: boolean;
  authorName: string | null;
  itemCount: number;
  preview: string[];
  removed: boolean;
}

export interface LibraryPage {
  items: LibraryCard[];
  total: number;
  nextOffset: number | null;
}

export const LIBRARY_QUERY_KEY = (teacherId: string | undefined) => ["games-library", teacherId] as const;

function toCard(row: Record<string, unknown>): LibraryCard | null {
  if (!isGameKind(row.kind)) return null; // unknown engine (newer app version): not listed
  return {
    id: String(row.id),
    kind: row.kind,
    title: String(row.title ?? ""),
    description: String(row.description ?? ""),
    meta: normalizeMeta(row as Partial<Record<keyof LibraryMeta, unknown>>),
    status: row.status === "ready" ? "ready" : "draft",
    visibility: row.visibility === "published" ? "published" : "private",
    publishedAt: typeof row.published_at === "string" ? row.published_at : null,
    updatedAt: String(row.updated_at ?? ""),
    isOwner: row.is_owner === true,
    isFavorite: row.is_favorite === true,
    authorName: typeof row.author_name === "string" ? row.author_name : null,
    itemCount: Number(row.item_count ?? 0),
    preview: Array.isArray(row.preview) ? row.preview.filter((x): x is string => typeof x === "string") : [],
    removed: row.removed === true,
  };
}

export async function listLibrary(search: LibrarySearch, offset = 0): Promise<LibraryPage> {
  const { data, error } = await client.rpc("game_library_list", {
    p_scope: sectionScope(search.secao),
    p_language: search.idioma ?? null,
    p_kind: search.tipo ?? null,
    p_level: search.nivel ?? null,
    p_query: search.q ?? null,
    p_limit: LIBRARY_PAGE_SIZE,
    p_offset: offset,
  });
  if (error) fail(error);
  const rows = (data ?? []) as Record<string, unknown>[];
  const items = rows.map(toCard).filter((c): c is LibraryCard => c !== null);
  const total = rows.length ? Number(rows[0].total ?? rows.length) : 0;
  const next = offset + rows.length;
  return { items, total, nextOffset: rows.length === LIBRARY_PAGE_SIZE && next < total ? next : null };
}

export interface LibraryGame {
  id: string;
  kind: GameKind;
  title: string;
  description: string;
  content: GameContent;
  settings: GameSettings;
  status: GameStatus;
  visibility: Visibility;
  meta: LibraryMeta;
  schemaVersion: number;
  engineVersion: number;
  isOwner: boolean;
  isFavorite: boolean;
  authorName: string | null;
  sourceTitle: string | null;
  publishedAt: string | null;
  removed: boolean;
}

/** Full blueprint of an own or published game (null when not visible to this teacher). */
export async function getLibraryGame(id: string): Promise<LibraryGame | null> {
  const { data, error } = await client.rpc("game_library_get", { p_id: id });
  if (error) fail(error);
  const r = data as Record<string, unknown> | null;
  if (!r || !isGameKind(r.kind)) return null;
  return {
    id: String(r.id),
    kind: r.kind,
    title: String(r.title ?? ""),
    description: String(r.description ?? ""),
    content: (r.content ?? {}) as GameContent,
    settings: (r.settings ?? {}) as GameSettings,
    status: r.status === "ready" ? "ready" : "draft",
    visibility: r.visibility === "published" ? "published" : "private",
    meta: normalizeMeta(r as Partial<Record<keyof LibraryMeta, unknown>>),
    schemaVersion: Number(r.schema_version ?? 1),
    engineVersion: Number(r.engine_version ?? 1),
    isOwner: r.is_owner === true,
    isFavorite: r.is_favorite === true,
    authorName: typeof r.author_name === "string" ? r.author_name : null,
    sourceTitle: typeof r.source_title === "string" ? r.source_title : null,
    publishedAt: typeof r.published_at === "string" ? r.published_at : null,
    removed: r.removed === true,
  };
}

/** "Use as template": the server copies the blueprint (never the engine) into a private own game. */
export async function copyFromLibrary(id: string, title?: string): Promise<string> {
  const { data, error } = await client.rpc("game_library_copy", { p_id: id, p_title: title ?? null });
  if (error) fail(error);
  if (typeof data !== "string") throw new GameApiError("failed");
  return data;
}

/** Favorite = a reference only; removing it never touches the game. Idempotent both ways. */
export async function setFavorite(gameId: string, on: boolean): Promise<void> {
  const favorites = client.from("game_library_favorites");
  const { error } = on
    ? await favorites.upsert({ game_id: gameId }, { onConflict: "teacher_id,game_id", ignoreDuplicates: true })
    : await favorites.delete().eq("game_id", gameId);
  if (error) fail(error);
}

export const REPORT_REASONS = ["inappropriate", "personal_data", "copyright", "spam", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/** Reports a published game of another teacher (one report per teacher and game). */
export async function reportGame(gameId: string, reason: ReportReason, details: string): Promise<"sent" | "already"> {
  const { error } = await client
    .from("game_library_reports")
    .insert({ game_id: gameId, reason, details: details.trim().slice(0, 500) });
  if (error?.code === "23505") return "already";
  if (error) fail(error);
  return "sent";
}

export interface ReportedGame {
  gameId: string;
  title: string;
  kind: GameKind | null;
  language: string | null;
  published: boolean;
  removed: boolean;
  reports: number;
  reasons: string[];
  details: string[];
  lastReportAt: string;
}

/** super_admin only (checked in the database). */
export async function listReportedGames(): Promise<ReportedGame[]> {
  const { data, error } = await client.rpc("game_library_admin_reports");
  if (error) fail(error);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    gameId: String(r.game_id),
    title: String(r.title ?? ""),
    kind: isGameKind(r.kind) ? r.kind : null,
    language: typeof r.language === "string" ? r.language : null,
    published: r.published === true,
    removed: r.removed === true,
    reports: Number(r.reports ?? 0),
    reasons: Array.isArray(r.reasons) ? (r.reasons as string[]) : [],
    details: Array.isArray(r.details) ? (r.details as string[]) : [],
    lastReportAt: String(r.last_report_at ?? ""),
  }));
}

export async function moderateGame(gameId: string, action: "remove" | "dismiss", reason?: string): Promise<void> {
  const { error } = await client.rpc("game_library_admin_moderate", {
    p_game: gameId,
    p_action: action,
    p_reason: reason ?? null,
  });
  if (error) fail(error);
}

/** A game ready to be rebuilt by the engines (play tab and printing). */
export type LoadedGame =
  | { source: "library"; game: LibraryGame }
  | { source: "legacy"; game: GameDraft & { id: string; status: GameStatus } };

/**
 * Reads the blueprint of an own or community game through `game_library_get` (RLS/visibility and
 * the read gate are enforced by the database; a private game of another teacher is null). Without
 * the library migration, own games are read from the table under RLS as before. Read-only.
 */
export async function loadGameBlueprint(id: string): Promise<LoadedGame | null> {
  try {
    const game = await getLibraryGame(id);
    return game ? { source: "library", game } : null;
  } catch (e) {
    if (!(e instanceof GameApiError && e.code === "unavailable")) throw e;
    try {
      return { source: "legacy", game: await getGame(id) };
    } catch (inner) {
      if (inner instanceof GameApiError && inner.code === "not_found") return null;
      throw inner;
    }
  }
}
