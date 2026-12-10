/**
 * "Exportar meus dados" — server side (service role), so the export keeps working for a teacher
 * whose subscription lapsed: the read paywall (20261223120000) hides platform data from that
 * teacher's browser session, but never their right to take their own data with them.
 *
 * Strict authorization, by construction:
 *   - the teacher is identified ONLY from the validated session bearer (Supabase Auth getUser);
 *     student portal accounts are refused; no account id is ever accepted from the browser;
 *   - only tables in the fixed `EXPORT_TABLES` list, each read with its fixed owner filter
 *     (`owner = teacher id`) or by parent ids that were themselves read by owner — the browser only
 *     chooses WHICH listed table and an opaque page cursor, never filters, columns or SQL;
 *   - explicit column lists where the teacher's own grant is column-level; credential-like keys
 *     and signed-URL tokens are stripped here, before anything leaves the server;
 *   - files only under `<teacher id>/` in the fixed `EXPORT_BUCKETS`, as single-file signed URLs
 *     that expire in minutes (no listing or reading of anything else is granted);
 *   - the service role key never reaches the browser and nothing generic is opened: this endpoint
 *     does not change what the session itself can read.
 * Logs carry no payloads, ids or names.
 */
import { createClient } from "@supabase/supabase-js";
import { normalizeSupabaseUrl, readPublicSupabaseEnv } from "../supabase-public-env";
import {
  classify,
  EXPORT_BUCKETS,
  EXPORT_LIMITS,
  EXPORT_TABLES,
  ids,
  listFiles,
  safeZipPath,
  sanitizeValue,
  type DbQuery,
  type ExportClient,
  type ExportTable,
  type ExportTablePage,
  type StorageListStatus,
} from "./data-export";

export type DataExportErrorCode =
  | "DATA_EXPORT_AUTH_REQUIRED"
  | "DATA_EXPORT_INVALID_REQUEST"
  | "DATA_EXPORT_UNAVAILABLE"
  | "DATA_EXPORT_FAILED";

export class DataExportError extends Error {
  constructor(readonly code: DataExportErrorCode) {
    super(code);
  }
}

/** Rows per page and serialized size cap per response (well under serverless body limits). */
export const EXPORT_PAGE_ROWS = 500;
export const EXPORT_PAGE_MAX_BYTES = 2_500_000;
/** Lifetime of each file's signed URL and how many can be requested at once. */
export const EXPORT_SIGNED_URL_TTL_S = 900;
export const EXPORT_URL_BATCH_MAX = 25;
const PARENT_CHUNK = 100;

type BucketApi = ReturnType<ExportClient["storage"]["from"]> & {
  createSignedUrls(
    paths: string[],
    expiresIn: number,
  ): PromiseLike<{
    data: { path: string | null; signedUrl: string | null; error: string | null }[] | null;
    error: { message?: string } | null;
  }>;
};
export interface DataExportServerClient {
  from: ExportClient["from"];
  storage: { from(bucket: string): BucketApi };
}

export interface DataExportDeps {
  /** Validates the bearer with Supabase Auth; null = invalid/expired session. */
  identify: (bearer: string) => Promise<{ userId: string; student: boolean } | null>;
  /** Service role client (server only). */
  client: () => DataExportServerClient;
}

function bearerOf(authorization: string | undefined): string {
  const bearer = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!bearer) throw new DataExportError("DATA_EXPORT_AUTH_REQUIRED");
  return bearer;
}

function defaultDeps(): DataExportDeps {
  const env = process.env;
  const publicEnv = readPublicSupabaseEnv(env);
  const url = normalizeSupabaseUrl(publicEnv.url);
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publishableKey = publicEnv.publishableKey;
  if (!url || !publishableKey || !serviceRoleKey)
    throw new DataExportError("DATA_EXPORT_UNAVAILABLE");
  const options = {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  };
  return {
    async identify(bearer) {
      const client = createClient(url, publishableKey, options);
      const { data, error } = await client.auth.getUser(bearer);
      if (error || !data.user) return null;
      const meta = (data.user.app_metadata ?? {}) as Record<string, unknown>;
      return { userId: data.user.id, student: meta.bloom_account === "student" };
    },
    client: () => createClient(url, serviceRoleKey, options) as unknown as DataExportServerClient,
  };
}

function resolve(overrides?: Partial<DataExportDeps>): DataExportDeps {
  if (overrides?.identify && overrides.client) return overrides as DataExportDeps;
  return { ...defaultDeps(), ...overrides };
}

async function identifyTeacher(authorization: string | undefined, deps: DataExportDeps) {
  const identity = await deps.identify(bearerOf(authorization));
  if (!identity || identity.student) throw new DataExportError("DATA_EXPORT_AUTH_REQUIRED");
  return identity.userId;
}

function specOf(table: unknown): ExportTable {
  const spec = EXPORT_TABLES.find((s) => s.table === table);
  if (!spec) throw new DataExportError("DATA_EXPORT_INVALID_REQUEST");
  return spec;
}

function bucketOf(bucket: unknown): string {
  if (typeof bucket !== "string" || !(EXPORT_BUCKETS as readonly string[]).includes(bucket))
    throw new DataExportError("DATA_EXPORT_INVALID_REQUEST");
  return bucket;
}

/** Cursor: `<parent chunk>.<offset>.<o|u (ordered by id or not)>.<rows sent so far>`. */
interface Cursor {
  chunk: number;
  offset: number;
  ordered: boolean;
  sent: number;
}
const CURSOR = /^(\d{1,6})\.(\d{1,7})\.([ou])\.(\d{1,7})$/;
export function parseExportCursor(cursor: unknown): Cursor {
  if (cursor === null || cursor === undefined || cursor === "")
    return { chunk: 0, offset: 0, ordered: true, sent: 0 };
  const match = typeof cursor === "string" ? CURSOR.exec(cursor) : null;
  if (!match) throw new DataExportError("DATA_EXPORT_INVALID_REQUEST");
  return {
    chunk: Number(match[1]),
    offset: Number(match[2]),
    ordered: match[3] === "o",
    sent: Number(match[4]),
  };
}
function formatCursor(c: Cursor): string {
  return `${c.chunk}.${c.offset}.${c.ordered ? "o" : "u"}.${c.sent}`;
}

/** Ids of the teacher's own parent rows (read by owner), for child tables. */
async function ownedParentIds(
  client: ExportClient,
  teacherId: string,
  spec: ExportTable,
): Promise<{ ids: string[]; error: ReturnType<typeof classify> | null }> {
  const parent = EXPORT_TABLES.find((s) => s.table === spec.parent?.table);
  if (!parent?.owner) return { ids: [], error: "failed" };
  const owner = parent.owner;
  const all: string[] = [];
  for (let from = 0; from < EXPORT_LIMITS.maxRowsPerTable; from += EXPORT_LIMITS.pageSize) {
    const { data, error } = await client
      .from(parent.table)
      .select("id")
      .eq(owner, teacherId)
      .order("id", { ascending: true })
      .range(from, from + EXPORT_LIMITS.pageSize - 1);
    if (error) return { ids: [], error: classify(error) };
    const page = data ?? [];
    all.push(...ids(page));
    if (page.length < EXPORT_LIMITS.pageSize) break;
  }
  return { ids: all, error: null };
}

/** Keeps as many rows as fit in the response size cap (at least one). */
function fitRows(rows: unknown[]): { rows: unknown[]; tooLarge: boolean } {
  const out: unknown[] = [];
  let bytes = 2;
  for (const row of rows) {
    const size = JSON.stringify(row).length + 1;
    if (out.length > 0 && bytes + size > EXPORT_PAGE_MAX_BYTES) break;
    if (out.length === 0 && size > EXPORT_PAGE_MAX_BYTES * 1.6) return { rows: [], tooLarge: true };
    out.push(row);
    bytes += size;
  }
  return { rows: out, tooLarge: false };
}

/** One page of one listed table, filtered by the teacher (owner or owned parent ids). */
export async function exportTablePage(
  authorization: string | undefined,
  input: { table: unknown; cursor: unknown },
  overrides?: Partial<DataExportDeps>,
): Promise<ExportTablePage> {
  const spec = specOf(input.table);
  const cursor = parseExportCursor(input.cursor);
  const deps = resolve(overrides);
  const teacherId = await identifyTeacher(authorization, deps);
  const client = deps.client();
  const remaining = EXPORT_LIMITS.maxRowsPerTable - cursor.sent;
  if (remaining <= 0) return { rows: [], status: "truncated", next: null };

  let filter: (q: DbQuery) => DbQuery;
  let lastChunk = true;
  if (spec.owner) {
    const owner = spec.owner;
    filter = (q) => q.eq(owner, teacherId);
  } else if (spec.parent) {
    const parents = await ownedParentIds(client, teacherId, spec);
    if (parents.error) return { rows: [], status: parents.error, next: null };
    const chunk = parents.ids.slice(cursor.chunk * PARENT_CHUNK, (cursor.chunk + 1) * PARENT_CHUNK);
    if (chunk.length === 0) return { rows: [], status: "ok", next: null };
    lastChunk = (cursor.chunk + 1) * PARENT_CHUNK >= parents.ids.length;
    const column = spec.parent.column;
    filter = (q) => q.in(column, chunk);
  } else {
    return { rows: [], status: "failed", next: null };
  }

  const size = Math.min(EXPORT_PAGE_ROWS, remaining);
  let ordered = cursor.ordered;
  let query = filter(client.from(spec.table).select(spec.columns ?? "*"));
  if (ordered) query = query.order("id", { ascending: true });
  let { data, error } = await query.range(cursor.offset, cursor.offset + size - 1);
  if (
    error &&
    ordered &&
    cursor.offset === 0 &&
    classify(error) === "unavailable" &&
    /id/.test(error.message ?? "")
  ) {
    // tables without an `id` column: read unordered (same rule as the client reader)
    ordered = false;
    ({ data, error } = await filter(client.from(spec.table).select(spec.columns ?? "*")).range(
      0,
      size - 1,
    ));
  }
  if (error) return { rows: [], status: classify(error), next: null };

  const page = (data ?? []).map(sanitizeValue);
  const fitted = fitRows(page);
  if (fitted.tooLarge) return { rows: [], status: "failed", next: null };
  const sent = cursor.sent + fitted.rows.length;
  const pageDone = fitted.rows.length === page.length && page.length < size;
  let next: string | null;
  if (!pageDone)
    next = formatCursor({
      chunk: cursor.chunk,
      offset: cursor.offset + fitted.rows.length,
      ordered,
      sent,
    });
  else if (!lastChunk)
    next = formatCursor({ chunk: cursor.chunk + 1, offset: 0, ordered: true, sent });
  else next = null;
  if (next && sent >= EXPORT_LIMITS.maxRowsPerTable)
    return { rows: fitted.rows, status: "truncated", next: null };
  return { rows: fitted.rows, status: "ok", next };
}

/** The teacher's files in one listed bucket (paths relative to `<teacher id>/`). */
export async function exportFileList(
  authorization: string | undefined,
  input: { bucket: unknown },
  overrides?: Partial<DataExportDeps>,
): Promise<{ status: StorageListStatus; files: { path: string; size: number | null }[] }> {
  const bucket = bucketOf(input.bucket);
  const deps = resolve(overrides);
  const teacherId = await identifyTeacher(authorization, deps);
  const found: { path: string; size: number | null }[] = [];
  const status = await listFiles(deps.client(), bucket, teacherId, 0, found);
  const files: { path: string; size: number | null }[] = [];
  for (const object of found.slice(0, EXPORT_LIMITS.maxFiles + 1)) {
    if (!object.path.startsWith(`${teacherId}/`)) continue;
    const relative = safeZipPath(object.path.slice(teacherId.length + 1));
    if (relative) files.push({ path: relative, size: object.size });
  }
  return { status, files };
}

/** Short-lived signed URLs for the teacher's own files (one URL per file, nothing else). */
export async function exportFileUrls(
  authorization: string | undefined,
  input: { bucket: unknown; paths: unknown },
  overrides?: Partial<DataExportDeps>,
): Promise<{ urls: (string | null)[] }> {
  const bucket = bucketOf(input.bucket);
  const paths = input.paths;
  if (
    !Array.isArray(paths) ||
    paths.length === 0 ||
    paths.length > EXPORT_URL_BATCH_MAX ||
    !paths.every((p) => typeof p === "string" && p.length <= 1024 && safeZipPath(p) === p)
  )
    throw new DataExportError("DATA_EXPORT_INVALID_REQUEST");
  const deps = resolve(overrides);
  const teacherId = await identifyTeacher(authorization, deps);
  const full = (paths as string[]).map((p) => `${teacherId}/${p}`);
  const { data, error } = await deps
    .client()
    .storage.from(bucket)
    .createSignedUrls(full, EXPORT_SIGNED_URL_TTL_S);
  if (error || !data) return { urls: full.map(() => null) };
  const byPath = new Map<string | null, string | null>(
    data.map((d) => [d.path, d.error ? null : d.signedUrl]),
  );
  return { urls: full.map((p) => byPath.get(p) ?? null) };
}
