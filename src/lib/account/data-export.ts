/**
 * "Exportar meus dados" (Meu Perfil): a ZIP with the signed-in teacher's own records (JSON) and files.
 *
 * Security model: everything is read with the teacher's own session client, so the database (RLS) and
 * Storage policies authorize every row and file server-side — the export never uses elevated
 * privileges and can never reach more than the teacher can already read. On top of that, every query
 * filters by the teacher's id (owner column, or parent ids that were themselves read by owner), so
 * rows the teacher may see but does not own (system templates, shared catalogs) stay out. Secrets are
 * stripped (credential-like columns at any depth, Storage signed-URL tokens). The ZIP is assembled in
 * memory and handed to the browser; nothing is stored.
 */
import { buildZip, type ZipEntry } from "./zip-writer";

export type ExportCategory =
  | "perfil"
  | "alunos"
  | "turmas"
  | "agenda-e-aulas"
  | "financeiro"
  | "crm"
  | "conteudo-pedagogico"
  | "workspace"
  | "portal-do-aluno";

export interface ExportTable {
  table: string;
  category: ExportCategory;
  /** Column that must equal the teacher's id. */
  owner?: string;
  /** Or: rows whose `column` is one of the exported ids of `table` (read by owner first). */
  parent?: { table: string; column: string };
  /** Explicit column list for tables whose teacher grant is column-level (never `*`). */
  columns?: string;
}

const T = (category: ExportCategory, table: string, owner = "teacher_id"): ExportTable => ({
  table,
  category,
  owner,
});

/** Tables and owner columns as they exist in the project (migrations and current queries). */
export const EXPORT_TABLES: ExportTable[] = [
  T("perfil", "profiles", "id"),
  T("perfil", "settings"),
  T("perfil", "onboarding"),
  T("perfil", "teacher_subscriptions"),
  T("perfil", "billing_subscriptions"),
  T("perfil", "teacher_time_off"),
  T("perfil", "business_goals"),
  T("perfil", "legal_acceptances", "user_id"),
  T("perfil", "notifications", "user_id"),
  T("alunos", "students"),
  T("alunos", "student_packages"),
  T("alunos", "student_schedules"),
  T("alunos", "student_lessons"),
  T("alunos", "student_contracts"),
  T("alunos", "student_contract_documents"),
  T("alunos", "lesson_progress_records"),
  T("alunos", "progress_reports"),
  T("alunos", "placement_applications"),
  T("alunos", "placement_application_responses"),
  T("alunos", "placement_response_errors"),
  T("turmas", "classes"),
  T("turmas", "class_members"),
  T("turmas", "class_schedules"),
  T("turmas", "class_sessions"),
  T("agenda-e-aulas", "calendar_events"),
  T("agenda-e-aulas", "attendance_records"),
  T("agenda-e-aulas", "lesson_plans"),
  T("agenda-e-aulas", "lesson_plan_documents"),
  T("agenda-e-aulas", "tasks"),
  T("financeiro", "packages"),
  T("financeiro", "invoices"),
  T("financeiro", "payments"),
  T("financeiro", "expenses"),
  T("financeiro", "expense_categories"),
  T("crm", "leads"),
  T("crm", "lead_interactions"),
  T("crm", "automation_settings"),
  T("crm", "automation_events"),
  T("crm", "automation_activity"),
  T("conteudo-pedagogico", "placement_templates"),
  {
    table: "placement_sections",
    category: "conteudo-pedagogico",
    parent: { table: "placement_templates", column: "template_id" },
  },
  {
    table: "placement_items",
    category: "conteudo-pedagogico",
    parent: { table: "placement_templates", column: "template_id" },
  },
  T("conteudo-pedagogico", "placement_bank_items"),
  T("conteudo-pedagogico", "cultivated_items"),
  T("conteudo-pedagogico", "idea_waterings"),
  T("conteudo-pedagogico", "teacher_gardens"),
  T("workspace", "workspace_projects", "user_id"),
  {
    table: "workspace_project_phases",
    category: "workspace",
    parent: { table: "workspace_projects", column: "project_id" },
  },
  {
    table: "workspace_project_items",
    category: "workspace",
    parent: { table: "workspace_projects", column: "project_id" },
  },
  T("workspace", "workspace_notes", "user_id"),
  T("workspace", "workspace_note_connections", "user_id"),
  T("workspace", "workspace_note_images", "user_id"),
  {
    ...T("portal-do-aluno", "student_portal_accounts"),
    columns:
      "id,teacher_id,student_id,email,user_id,status,code_purpose,code_expires_at,last_code_issued_at,activated_at,created_at,updated_at",
  },
  T("portal-do-aluno", "student_library_items"),
  T("portal-do-aluno", "student_library_assignments"),
  T("portal-do-aluno", "student_activities"),
  T("portal-do-aluno", "student_activity_questions"),
  T("portal-do-aluno", "student_activity_assignments"),
  T("portal-do-aluno", "student_activity_submissions"),
  T("portal-do-aluno", "student_game_sets"),
  T("portal-do-aluno", "student_games"),
  T("portal-do-aluno", "student_game_assignments"),
  {
    ...T("portal-do-aluno", "student_game_attempts"),
    columns:
      "id,game_id,teacher_id,student_id,attempt_no,status,responses,total_items,correct_count,error_count,score,answers_known,answers_revealed,started_at,finished_at,updated_at",
  },
  T("portal-do-aluno", "student_learning_plans"),
  T("portal-do-aluno", "student_lesson_publications"),
  T("portal-do-aluno", "student_lesson_links"),
];

/** Private buckets whose objects live under `<teacher id>/…` (contracts, lesson files, notes, avatar). */
export const EXPORT_BUCKETS = ["contracts", "resources", "workspace-media", "avatars"] as const;

export const EXPORT_LIMITS = {
  pageSize: 1000,
  maxRowsPerTable: 50_000,
  maxFileBytes: 25 * 1024 * 1024,
  maxTotalFileBytes: 300 * 1024 * 1024,
  maxFiles: 3000,
  maxDepth: 6,
};

// ── Sanitizing ───────────────────────────────────────────────────────────────────────────────────

const SECRET_KEY = /(^|_)(hash|token|secret|password|passwd|nonce|api_?key|private_key)(_|$)/i;
const SIGNED_URL = /(\/storage\/v1\/object\/sign\/[^\s"?]*)\?[^\s"]*/g;

/** Drops credential-like keys at any depth and removes signed-URL tokens from strings. */
export function sanitizeValue(value: unknown): unknown {
  if (typeof value === "string") return value.replace(SIGNED_URL, "$1");
  if (Array.isArray(value)) return value.map(sanitizeValue);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) {
      if (SECRET_KEY.test(key)) continue;
      out[key] = sanitizeValue(inner);
    }
    return out;
  }
  return value;
}

// ── Minimal client surface (the Supabase session client satisfies it) ──────────────────────────────

type DbError = { code?: string; message?: string } | null;
interface DbQuery extends PromiseLike<{ data: unknown[] | null; error: DbError }> {
  eq(column: string, value: string): DbQuery;
  in(column: string, values: string[]): DbQuery;
  order(column: string, options?: { ascending?: boolean }): DbQuery;
  range(from: number, to: number): DbQuery;
}
interface StorageObject {
  name: string;
  id: string | null;
  metadata?: { size?: number; mimetype?: string } | null;
}
export interface ExportClient {
  from(table: string): { select(columns: string): DbQuery };
  storage: {
    from(bucket: string): {
      list(
        prefix: string,
        options?: { limit?: number; offset?: number },
      ): PromiseLike<{ data: StorageObject[] | null; error: DbError }>;
      download(path: string): PromiseLike<{ data: Blob | null; error: DbError }>;
    };
  };
}

// ── Manifest ─────────────────────────────────────────────────────────────────────────────────────

export type TableStatus = "ok" | "truncated" | "unavailable" | "not_permitted" | "failed";
export type FileStatus = "ok" | "too_large" | "limit" | "failed";

export interface ExportManifest {
  format: "bloom-data-export";
  version: 1;
  generated_at: string;
  account_id: string;
  tables: Record<
    string,
    { category: ExportCategory; file: string | null; rows: number; status: TableStatus }
  >;
  files: {
    bucket: string;
    path: string;
    file: string | null;
    bytes: number | null;
    status: FileStatus;
  }[];
  storage_listing: Record<string, ListingStatus>;
  /** False when any table, folder or file could not be included (see `incomplete_items`). */
  complete: boolean;
  incomplete_items: number;
}

export type ListingStatus = "ok" | "not_permitted" | "failed" | "limit";

export interface ExportResult {
  parts: Uint8Array[];
  manifest: ExportManifest;
  /** True when some table or file could not be included (details in the README/manifest). */
  partial: boolean;
  /** How many tables, folders and files were left out (0 when complete). */
  incompleteItems: number;
}

/** Everything that was left out, as [label, status] pairs (tables that do not exist are not issues). */
export function exportIssues(manifest: Omit<ExportManifest, "complete" | "incomplete_items">) {
  const issues: [string, string][] = [];
  for (const [table, info] of Object.entries(manifest.tables))
    if (info.status === "not_permitted" || info.status === "failed" || info.status === "truncated")
      issues.push([table, info.status]);
  for (const [bucket, status] of Object.entries(manifest.storage_listing))
    if (status !== "ok") issues.push([`arquivos/${bucket}`, status]);
  for (const file of manifest.files)
    if (file.status !== "ok") issues.push([`arquivos/${file.bucket}/${file.path}`, file.status]);
  return issues;
}

/** Only a missing TABLE means "nothing to export"; a missing column is a failed read (counted). */
const TABLE_MISSING = new Set(["PGRST205", "42P01"]);
const COLUMN_MISSING = new Set(["PGRST204", "42703"]);
function isColumnMissing(error: DbError): boolean {
  return (
    Boolean(error?.code && COLUMN_MISSING.has(error.code)) ||
    /column .* does not exist/i.test(error?.message ?? "")
  );
}
function classify(error: DbError): TableStatus {
  if (!error) return "ok";
  if (isColumnMissing(error)) return "failed";
  if (error.code && TABLE_MISSING.has(error.code)) return "unavailable";
  if (/could not find the table|relation .* does not exist/i.test(error.message ?? ""))
    return "unavailable";
  if (error.code === "42501" || /permission denied/i.test(error.message ?? ""))
    return "not_permitted";
  return "failed";
}

async function readAll(
  client: ExportClient,
  table: string,
  filter: (q: DbQuery) => DbQuery,
  columns = "*",
): Promise<{ rows: unknown[]; status: TableStatus }> {
  const rows: unknown[] = [];
  let ordered = true;
  for (let from = 0; ; from += EXPORT_LIMITS.pageSize) {
    let q = filter(client.from(table).select(columns));
    if (ordered) q = q.order("id", { ascending: true });
    const { data, error } = await q.range(from, from + EXPORT_LIMITS.pageSize - 1);
    if (error) {
      // tables without an `id` column: read again unordered (only possible on the first page)
      if (ordered && from === 0 && isColumnMissing(error) && /\bid\b/.test(error.message ?? "")) {
        ordered = false;
        from -= EXPORT_LIMITS.pageSize;
        continue;
      }
      return { rows: [], status: classify(error) };
    }
    const page = data ?? [];
    rows.push(...page);
    if (rows.length >= EXPORT_LIMITS.maxRowsPerTable)
      return { rows: rows.slice(0, EXPORT_LIMITS.maxRowsPerTable), status: "truncated" };
    if (page.length < EXPORT_LIMITS.pageSize) return { rows, status: "ok" };
  }
}

function ids(rows: unknown[]): string[] {
  return rows
    .map((row) => (row as { id?: unknown }).id)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
}

/** Zip-safe relative path: no traversal, no empty or dot segments. */
export function safeZipPath(path: string): string | null {
  const parts = path.split("/").filter((p) => p && p !== "." && p !== "..");
  return parts.length ? parts.join("/") : null;
}

async function listFiles(
  client: ExportClient,
  bucket: string,
  prefix: string,
  depth: number,
  out: { path: string; size: number | null }[],
): Promise<ListingStatus> {
  if (depth > EXPORT_LIMITS.maxDepth) return "limit";
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await client.storage.from(bucket).list(prefix, { limit: 100, offset });
    if (error) return classify(error) === "not_permitted" ? "not_permitted" : "failed";
    const page = data ?? [];
    for (const item of page) {
      const path = `${prefix}/${item.name}`;
      if (item.id === null) {
        const status = await listFiles(client, bucket, path, depth + 1, out);
        if (status !== "ok") return status;
      } else out.push({ path, size: item.metadata?.size ?? null });
      if (out.length > EXPORT_LIMITS.maxFiles) return "limit";
    }
    if (page.length < 100) return "ok";
  }
}

/**
 * Builds the export for `teacherId` (the authenticated user's id). `readme` renders the README from
 * the manifest so the text stays translatable.
 */
export async function buildDataExport(
  client: ExportClient,
  teacherId: string,
  readme: (manifest: ExportManifest) => string,
  onProgress?: (done: number, total: number) => void,
  now: Date = new Date(),
): Promise<ExportResult> {
  if (!teacherId) throw new Error("DATA_EXPORT_AUTH_REQUIRED");
  const encoder = new TextEncoder();
  const entries: ZipEntry[] = [];
  const manifest: ExportManifest = {
    format: "bloom-data-export",
    version: 1,
    generated_at: now.toISOString(),
    account_id: teacherId,
    tables: {},
    files: [],
    storage_listing: {},
    complete: true,
    incomplete_items: 0,
  };
  const total = EXPORT_TABLES.length + EXPORT_BUCKETS.length;
  let done = 0;
  const exported = new Map<string, unknown[]>();

  for (const spec of EXPORT_TABLES) {
    let result: { rows: unknown[]; status: TableStatus };
    if (spec.owner) {
      const owner = spec.owner;
      result = await readAll(client, spec.table, (q) => q.eq(owner, teacherId), spec.columns);
    } else if (spec.parent) {
      const parentIds = ids(exported.get(spec.parent.table) ?? []);
      const rows: unknown[] = [];
      // children of a parent that was not (fully) read cannot be complete either
      const parentStatus = manifest.tables[spec.parent.table]?.status ?? "failed";
      let status: TableStatus = parentStatus;
      for (
        let i = 0;
        i < parentIds.length && (status === "ok" || status === "truncated");
        i += 100
      ) {
        const chunk = parentIds.slice(i, i + 100);
        const column = spec.parent.column;
        const part = await readAll(client, spec.table, (q) => q.in(column, chunk), spec.columns);
        rows.push(...part.rows);
        if (part.status !== "ok") status = part.status;
      }
      result = { rows, status };
    } else {
      result = { rows: [], status: "failed" };
    }
    exported.set(spec.table, result.rows);
    const ok = result.status === "ok" || result.status === "truncated";
    const file = ok ? `dados/${spec.category}/${spec.table}.json` : null;
    if (file) {
      const rows = result.rows.map(sanitizeValue);
      entries.push({ path: file, data: encoder.encode(JSON.stringify(rows, null, 2)) });
    }
    manifest.tables[spec.table] = {
      category: spec.category,
      file,
      rows: result.rows.length,
      status: result.status,
    };
    onProgress?.(++done, total);
  }

  let totalBytes = 0;
  for (const bucket of EXPORT_BUCKETS) {
    const found: { path: string; size: number | null }[] = [];
    manifest.storage_listing[bucket] = await listFiles(client, bucket, teacherId, 0, found);
    for (const object of found) {
      const relative = safeZipPath(object.path.slice(teacherId.length + 1));
      const record = {
        bucket,
        path: relative ?? "",
        file: null as string | null,
        bytes: object.size,
        status: "ok" as FileStatus,
      };
      if (!relative) continue;
      if (manifest.files.length >= EXPORT_LIMITS.maxFiles) record.status = "limit";
      else if ((object.size ?? 0) > EXPORT_LIMITS.maxFileBytes) record.status = "too_large";
      else if (totalBytes + (object.size ?? 0) > EXPORT_LIMITS.maxTotalFileBytes)
        record.status = "limit";
      else {
        const { data, error } = await client.storage.from(bucket).download(object.path);
        if (error || !data) record.status = "failed";
        else {
          const bytes = new Uint8Array(await data.arrayBuffer());
          if (bytes.length > EXPORT_LIMITS.maxFileBytes) record.status = "too_large";
          else if (totalBytes + bytes.length > EXPORT_LIMITS.maxTotalFileBytes)
            record.status = "limit";
          else {
            totalBytes += bytes.length;
            record.bytes = bytes.length;
            record.file = `arquivos/${bucket}/${relative}`;
            entries.push({ path: record.file, data: bytes });
          }
        }
      }
      manifest.files.push(record);
    }
    onProgress?.(++done, total);
  }

  const incompleteItems = exportIssues(manifest).length;
  manifest.complete = incompleteItems === 0;
  manifest.incomplete_items = incompleteItems;
  entries.unshift(
    { path: "LEIA-ME.txt", data: encoder.encode(readme(manifest)) },
    { path: "manifest.json", data: encoder.encode(JSON.stringify(manifest, null, 2)) },
  );
  return { parts: buildZip(entries, now), manifest, partial: !manifest.complete, incompleteItems };
}

/** README text from the manifest (strings come from i18n through `t`). */
export function renderExportReadme(manifest: ExportManifest, t: (key: string) => string): string {
  const K = "dataExport.readme";
  const lines: string[] = [
    t(`${K}.title`),
    "",
    `${t(`${K}.generatedAt`)}: ${manifest.generated_at}`,
    `${t(`${K}.account`)}: ${manifest.account_id}`,
    manifest.complete
      ? t(`${K}.statusComplete`)
      : t(`${K}.statusPartial`).replace("{count}", String(manifest.incomplete_items)),
    "",
    t(`${K}.intro`),
    "",
    t(`${K}.structureTitle`),
    `- LEIA-ME.txt — ${t(`${K}.readmeFile`)}`,
    `- manifest.json — ${t(`${K}.manifestFile`)}`,
    `- dados/ — ${t(`${K}.dataFolder`)}`,
  ];
  const categories = [...new Set(EXPORT_TABLES.map((s) => s.category))];
  for (const category of categories)
    lines.push(`    - dados/${category}/ — ${t(`${K}.categories.${category}`)}`);
  lines.push(
    `- arquivos/ — ${t(`${K}.filesFolder`)}`,
    "",
    t(`${K}.relations`),
    "",
    t(`${K}.excluded`),
    "",
  );

  const unavailable = Object.entries(manifest.tables).filter(([, v]) => v.status === "unavailable");
  const issues = exportIssues(manifest).map(
    ([label, status]) => `- ${label}: ${t(`${K}.status.${status}`)}`,
  );
  lines.push(t(`${K}.issuesTitle`));
  lines.push(...(issues.length ? issues : [t(`${K}.noIssues`)]));
  if (unavailable.length) {
    lines.push("", t(`${K}.unavailableTitle`));
    lines.push(unavailable.map(([table]) => table).join(", "));
  }
  lines.push("", t(`${K}.notIncluded`), "");
  return lines.join("\n");
}
