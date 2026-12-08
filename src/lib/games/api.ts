/**
 * Data access for interactive games. Teachers use their own session client under RLS
 * (`interactive_games`, teacher_id = auth.uid()); shared links only call the two public RPCs.
 * A missing migration surfaces as GameApiError("unavailable") so the UI never fakes persistence.
 */
import { supabase } from "@/lib/supabase";
import { newShareToken } from "./random";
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
  "unavailable" | "not_authenticated" | "not_found" | "subscription" | "failed";
export class GameApiError extends Error {
  constructor(public code: GameApiErrorCode) {
    super(`interactive-games:${code}`);
    this.name = "GameApiError";
  }
}

type PgError = { code?: string; message?: string } | null;
export function classifyError(error: PgError): GameApiErrorCode {
  const code = error?.code ?? "";
  if (["42P01", "PGRST205", "PGRST202", "42883"].includes(code)) return "unavailable";
  if (/ACCESS_SUBSCRIPTION_REQUIRED/.test(error?.message ?? "")) return "subscription";
  if (code === "PGRST116") return "not_found";
  return "failed";
}
const fail = (error: PgError): never => {
  throw new GameApiError(classifyError(error));
};

const COLUMNS =
  "id, kind, title, description, content, settings, status, shared, share_token, created_at, updated_at";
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
  return {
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

export async function listGames(): Promise<GameRecord[]> {
  const { data, error } = await table().select(COLUMNS).order("updated_at", { ascending: false });
  if (error) fail(error);
  return ((data ?? []) as Record<string, unknown>[]).map(toRecord);
}

export async function getGame(id: string): Promise<GameRecord> {
  const { data, error } = await table().select(COLUMNS).eq("id", id).maybeSingle();
  if (error) fail(error);
  if (!data) throw new GameApiError("not_found");
  return toRecord(data);
}

/** Inserts or updates; returns the row the database confirmed. A ready game keeps its sharing. */
export async function saveGame(
  draft: GameDraft,
  status: GameStatus,
  untitled: string,
): Promise<GameRecord> {
  const payload = {
    kind: draft.kind,
    title: draft.title.trim() || untitled,
    description: draft.description.trim(),
    content: draft.content,
    settings: draft.settings,
    status,
    ...(status === "draft" ? { shared: false } : {}),
  };
  const query = draft.id ? table().update(payload).eq("id", draft.id) : table().insert(payload);
  const { data, error } = await query.select(COLUMNS).single();
  if (error) fail(error);
  return toRecord(data);
}

export async function duplicateGame(game: GameRecord, suffix: string): Promise<GameRecord> {
  const { data, error } = await table()
    .insert({
      kind: game.kind,
      title: `${game.title} ${suffix}`.slice(0, 120),
      description: game.description,
      content: game.content,
      settings: game.settings,
      status: "draft",
    })
    .select(COLUMNS)
    .single();
  if (error) fail(error);
  return toRecord(data);
}

export async function deleteGame(id: string): Promise<void> {
  const { error } = await table().delete().eq("id", id);
  if (error) fail(error);
}

/** Turns the link on/off; `rotate` issues a new token so old links stop working. */
export async function setSharing(id: string, shared: boolean, rotate = false): Promise<GameRecord> {
  const { data, error } = await table()
    .update({ shared, ...(rotate ? { share_token: newShareToken() } : {}) })
    .eq("id", id)
    .select(COLUMNS)
    .single();
  if (error) fail(error);
  return toRecord(data);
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

export async function checkPublicAnswer(
  token: string,
  request: CheckRequest,
): Promise<CheckResult> {
  const { data, error } = await rpc("interactive_game_check", {
    p_token: token,
    p_answer: request,
  });
  if (error) fail(error);
  if (!data || typeof (data as CheckResult).correct !== "boolean")
    throw new GameApiError("not_found");
  return data as CheckResult;
}
