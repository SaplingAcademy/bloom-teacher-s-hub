import { supabase } from "@/lib/supabase";
import { getUserItem, setUserItem } from "@/lib/user-storage";
import { ELEMENT_KINDS, type BoardElement, type ElementChange } from "./types";

/**
 * Board elements I/O through the session client (RLS decides; every call re-checks Auth and filters
 * by board). Personal board = the author's rows with project_id NULL; project board = every row of
 * that project. Ids are client UUIDs, so optimistic elements and saved rows are the same element.
 * Updates never send user_id/project_id (the database keeps author and board immutable).
 */
export const boardElementsKey = (userId: string | undefined, projectId: string | null = null) =>
  ["workspace-board-elements", userId, projectId ?? "personal"] as const;

export const BOARD_ELEMENTS_UNAVAILABLE = "board_elements_unavailable";
export function isBoardTableMissing(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "42P01" || error.code === "PGRST205"
    || (/workspace_board_elements/.test(error.message ?? "") && /does not exist|could not find/i.test(error.message ?? ""));
}

const IMAGE_SRC = /^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/;
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);

/** Accepts only well-formed rows (unknown or malformed rows are skipped, never rewritten). */
export function parseElement(row: { id?: unknown; kind?: unknown; data?: unknown; z?: unknown }): BoardElement | null {
  if (typeof row.id !== "string" || !ELEMENT_KINDS.includes(row.kind as BoardElement["kind"])) return null;
  const data = row.data as Record<string, unknown> | null;
  if (!data || typeof data !== "object") return null;
  const z = num(row.z) ? (row.z as number) : 0;
  const kind = row.kind as BoardElement["kind"];
  if (kind === "stroke") {
    if (!Array.isArray(data.points) || !data.points.every(num) || data.points.length < 2) return null;
  } else if (kind === "line") {
    if (![data.x1, data.y1, data.x2, data.y2].every(num)) return null;
  } else {
    if (![data.x, data.y, data.w].every(num)) return null;
    if (kind !== "text" && !num(data.h)) return null;
    if (kind === "text" && typeof data.text !== "string") return null;
    if (kind === "image" && (typeof data.src !== "string" || !IMAGE_SRC.test(data.src))) return null;
    if (kind === "widget" && (!["timer", "dice", "picker", "score"].includes(data.widget as string) || typeof data.state !== "object" || !data.state)) return null;
  }
  return { id: row.id, kind, z, data } as unknown as BoardElement;
}

async function authenticatedOwner(expectedId: string): Promise<string> {
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  if (!expectedId || data.user?.id !== expectedId) throw new Error("authentication_changed");
  return data.user.id;
}

const table = () => supabase.from("workspace_board_elements" as never) as unknown as ReturnType<typeof supabase.from>;

export async function fetchBoardElements(expectedId: string, projectId: string | null, signal?: AbortSignal): Promise<BoardElement[]> {
  const owner = await authenticatedOwner(expectedId);
  const base = table().select("id,kind,data,z");
  let query = (projectId ? base.eq("project_id", projectId) : base.eq("user_id", owner).is("project_id", null)).order("z").order("id");
  if (signal) query = query.abortSignal(signal);
  const { data, error } = await query;
  if (error) throw isBoardTableMissing(error) ? new Error(BOARD_ELEMENTS_UNAVAILABLE) : error;
  return ((data ?? []) as Record<string, unknown>[]).map(parseElement).filter((el): el is BoardElement => el !== null);
}

/** Saves one batch of changes in order: inserts, then updates, then deletes. */
export async function saveBoardChanges(expectedId: string, projectId: string | null, changes: readonly ElementChange[]): Promise<void> {
  const owner = await authenticatedOwner(expectedId);
  const latest = new Map<string, ElementChange>();
  for (const change of changes) {
    const prev = latest.get(change.id);
    latest.set(change.id, prev ? { id: change.id, before: prev.before, after: change.after } : change);
  }
  const inserts = [...latest.values()].filter((c) => !c.before && c.after);
  const updates = [...latest.values()].filter((c) => c.before && c.after);
  const deletes = [...latest.values()].filter((c) => c.before && !c.after);
  if (inserts.length) {
    const { error } = await table().insert(inserts.map((c) => ({ id: c.id, user_id: owner, project_id: projectId, kind: c.after!.kind, data: c.after!.data, z: c.after!.z })) as never);
    if (error) throw error;
  }
  for (const c of updates) {
    const base = table().update({ data: c.after!.data, z: c.after!.z } as never).eq("id", c.id);
    const { error } = await (projectId ? base.eq("project_id", projectId) : base.eq("user_id", owner).is("project_id", null));
    if (error) throw error;
  }
  if (deletes.length) {
    const base = table().delete().in("id", deletes.map((c) => c.id));
    const { error } = await (projectId ? base.eq("project_id", projectId) : base.eq("user_id", owner).is("project_id", null));
    if (error) throw error;
  }
}

/**
 * Fallback while the manual migration is not applied: elements are kept only in this browser, under
 * a per-account key (src/lib/user-storage.ts, purged on logout/account switch). They are never sent
 * to Supabase later; the board says so.
 */
const localKey = (projectId: string | null) => `bloom.whiteboard.${projectId ?? "personal"}`;
export function readLocalElements(userId: string, projectId: string | null): BoardElement[] {
  try {
    const raw = getUserItem(localKey(projectId), userId);
    const rows = raw ? (JSON.parse(raw) as unknown[]) : [];
    return Array.isArray(rows) ? rows.map((row) => parseElement(row as Record<string, unknown>)).filter((el): el is BoardElement => el !== null) : [];
  } catch { return []; }
}
export function writeLocalElements(userId: string, projectId: string | null, elements: readonly BoardElement[]): boolean {
  try { setUserItem(localKey(projectId), JSON.stringify(elements), userId); return true; } catch { return false; }
}

/** Board images: re-encoded in the browser (WebP, max side 1400px, no EXIF) and size-capped. */
export const MAX_IMAGE_SIDE = 1400;
export const MAX_IMAGE_BYTES = 1_000_000;
export async function imageFileToDataUrl(file: File): Promise<{ src: string; w: number; h: number }> {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error("image_type");
  const bitmap = await createImageBitmap(file);
  let scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
  for (let attempt = 0; attempt < 5; attempt++) {
    const w = Math.max(1, Math.round(bitmap.width * scale)), h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, w, h);
    let src = canvas.toDataURL("image/webp", 0.82);
    if (!src.startsWith("data:image/webp")) src = canvas.toDataURL("image/jpeg", 0.82);
    if (src.length <= MAX_IMAGE_BYTES) { bitmap.close?.(); return { src, w, h }; }
    scale *= 0.7;
  }
  bitmap.close?.();
  throw new Error("image_too_large");
}
