import { describe, expect, it } from "vitest";
import {
  buildDataExportFrom,
  EXPORT_TABLES,
  remoteExportSource,
  type RemoteExportApi,
} from "../src/lib/account/data-export";
import {
  DataExportError,
  EXPORT_PAGE_ROWS,
  exportFileList,
  exportFileUrls,
  exportTablePage,
  parseExportCursor,
  type DataExportDeps,
  type DataExportServerClient,
} from "../src/lib/account/data-export.server";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const STUDENT = "33333333-3333-4333-8333-333333333333";
type Row = Record<string, unknown>;

/**
 * Simulated SERVICE ROLE client: NO row-level security at all (like the real service role), so
 * the only thing keeping other teachers' rows out is the server's own owner filter.
 */
function serviceClient(
  tables: Record<string, Row[]>,
  files: Record<string, Record<string, Uint8Array>>,
) {
  const log: { table: string; filters: string[]; columns: string }[] = [];
  const signed: string[] = [];
  const listed: string[] = [];
  const client: DataExportServerClient = {
    from(table: string) {
      return {
        select(columns: string) {
          const filters: string[] = [];
          let rows = (tables[table] ?? []).slice();
          let range: [number, number] = [0, 1e9];
          const q = {
            eq(col: string, value: string) {
              filters.push(`eq:${col}=${value}`);
              rows = rows.filter((r) => r[col] === value);
              return q;
            },
            in(col: string, values: string[]) {
              filters.push(`in:${col}`);
              rows = rows.filter((r) => values.includes(r[col] as string));
              return q;
            },
            order() {
              return q;
            },
            range(from: number, to: number) {
              range = [from, to];
              return q;
            },
            then(resolve: (v: { data: Row[] | null; error: null }) => unknown) {
              log.push({ table, filters, columns });
              const picked =
                columns === "*"
                  ? rows
                  : rows.map((r) => Object.fromEntries(columns.split(",").map((c) => [c, r[c]])));
              return Promise.resolve(
                resolve({ data: picked.slice(range[0], range[1] + 1), error: null }),
              );
            },
          };
          return q;
        },
      };
    },
    storage: {
      from(bucket: string) {
        const all = files[bucket] ?? {};
        return {
          list(prefix: string) {
            listed.push(`${bucket}:${prefix}`);
            const children = new Map<
              string,
              { name: string; id: string | null; metadata: { size: number } | null }
            >();
            for (const [path, bytes] of Object.entries(all)) {
              if (!path.startsWith(`${prefix}/`)) continue;
              const rest = path.slice(prefix.length + 1).split("/");
              children.set(
                rest[0],
                rest.length > 1
                  ? { name: rest[0], id: null, metadata: null }
                  : { name: rest[0], id: path, metadata: { size: bytes.length } },
              );
            }
            return Promise.resolve({ data: [...children.values()], error: null });
          },
          download() {
            throw new Error("the server never downloads; the browser uses signed URLs");
          },
          createSignedUrls(paths: string[]) {
            signed.push(...paths.map((p) => `${bucket}/${p}`));
            return Promise.resolve({
              data: paths.map((p) => ({
                path: p,
                signedUrl: all[p]
                  ? `https://x.supabase.co/storage/v1/object/sign/${bucket}/${p}?token=t`
                  : null,
                error: all[p] ? null : "not found",
              })),
              error: null,
            });
          },
        };
      },
    },
  };
  return { client, log, signed, listed };
}

const sessions: Record<string, { userId: string; student: boolean }> = {
  "token-a": { userId: A, student: false },
  "token-student": { userId: STUDENT, student: true },
};

function deps(svc: ReturnType<typeof serviceClient>): DataExportDeps {
  return { identify: async (bearer) => sessions[bearer] ?? null, client: () => svc.client };
}

const tables = (): Record<string, Row[]> => ({
  profiles: [
    { id: A, full_name: "Ana" },
    { id: B, full_name: "Bruno" },
  ],
  students: [
    { id: "s-a", teacher_id: A, name: "Aluno A" },
    { id: "s-b", teacher_id: B, name: "Aluno B" },
  ],
  placement_templates: [
    { id: "tpl-a", teacher_id: A },
    { id: "tpl-sys", teacher_id: null },
    { id: "tpl-b", teacher_id: B },
  ],
  placement_sections: [
    { id: "sec-a", template_id: "tpl-a" },
    { id: "sec-sys", template_id: "tpl-sys" },
    { id: "sec-b", template_id: "tpl-b" },
  ],
  student_portal_accounts: [
    { id: "pa", teacher_id: A, student_id: "s-a", code_hash: "abc", email: "a@x" },
  ],
  settings: [{ teacher_id: A, receipt_preferences: { api_key: "k", issuer: { name: "Ana" } } }],
  lesson_plans: [
    {
      id: "lp-a",
      teacher_id: A,
      url: "https://x.supabase.co/storage/v1/object/sign/resources/a.pdf?token=SECRET123",
    },
  ],
});
const files = (): Record<string, Record<string, Uint8Array>> => ({
  contracts: {
    [`${A}/c1/contrato.pdf`]: new Uint8Array([1, 2, 3]),
    [`${B}/c9/outro.pdf`]: new Uint8Array([9]),
  },
  avatars: { [`${A}/avatar.png`]: new Uint8Array([7]) },
});

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "ok";
  } catch (error) {
    return error instanceof DataExportError ? error.code : String(error);
  }
}

describe("data export endpoint (server, service role)", () => {
  it("identifies the teacher only from a valid bearer and refuses students", async () => {
    const svc = serviceClient(tables(), files());
    const d = deps(svc);
    expect(await code(exportTablePage(undefined, { table: "students", cursor: null }, d))).toBe(
      "DATA_EXPORT_AUTH_REQUIRED",
    );
    expect(await code(exportTablePage("Bearer nope", { table: "students", cursor: null }, d))).toBe(
      "DATA_EXPORT_AUTH_REQUIRED",
    );
    expect(
      await code(exportTablePage("Bearer token-student", { table: "students", cursor: null }, d)),
    ).toBe("DATA_EXPORT_AUTH_REQUIRED");
    expect(await code(exportFileList("Bearer token-student", { bucket: "contracts" }, d))).toBe(
      "DATA_EXPORT_AUTH_REQUIRED",
    );
    expect(svc.log).toEqual([]);
  });

  it("accepts only listed tables, buckets, well-formed cursors and relative paths (no arbitrary queries)", async () => {
    const d = deps(serviceClient(tables(), files()));
    const auth = "Bearer token-a";
    expect(await code(exportTablePage(auth, { table: "auth.users", cursor: null }, d))).toBe(
      "DATA_EXPORT_INVALID_REQUEST",
    );
    expect(await code(exportTablePage(auth, { table: "billing_events", cursor: null }, d))).toBe(
      "DATA_EXPORT_INVALID_REQUEST",
    );
    expect(await code(exportTablePage(auth, { table: "students", cursor: "0;drop" }, d))).toBe(
      "DATA_EXPORT_INVALID_REQUEST",
    );
    expect(await code(exportFileList(auth, { bucket: "academy-covers" }, d))).toBe(
      "DATA_EXPORT_INVALID_REQUEST",
    );
    for (const paths of [
      ["../" + B + "/c9/outro.pdf"],
      ["/etc/passwd"],
      ["a//b"],
      [],
      Array(26).fill("a"),
    ])
      expect(await code(exportFileUrls(auth, { bucket: "contracts", paths }, d))).toBe(
        "DATA_EXPORT_INVALID_REQUEST",
      );
    expect(() => parseExportCursor("1.2.x.3")).toThrow();
    expect(parseExportCursor(null)).toEqual({ chunk: 0, offset: 0, ordered: true, sent: 0 });
  });

  it("filters every read by the teacher (owner or owned parents), even without RLS, and strips secrets", async () => {
    const svc = serviceClient(tables(), files());
    const d = deps(svc);
    const auth = "Bearer token-a";
    const students = await exportTablePage(auth, { table: "students", cursor: null }, d);
    expect(students).toEqual({
      rows: [{ id: "s-a", teacher_id: A, name: "Aluno A" }],
      status: "ok",
      next: null,
    });
    const sections = await exportTablePage(auth, { table: "placement_sections", cursor: null }, d);
    expect(sections.rows).toEqual([{ id: "sec-a", template_id: "tpl-a" }]);
    const portal = await exportTablePage(
      auth,
      { table: "student_portal_accounts", cursor: null },
      d,
    );
    expect(JSON.stringify(portal.rows)).not.toContain("abc");
    expect(svc.log.find((q) => q.table === "student_portal_accounts")?.columns).not.toContain(
      "code_hash",
    );
    const settings = await exportTablePage(auth, { table: "settings", cursor: null }, d);
    expect(settings.rows).toEqual([
      { teacher_id: A, receipt_preferences: { issuer: { name: "Ana" } } },
    ]);
    const plans = await exportTablePage(auth, { table: "lesson_plans", cursor: null }, d);
    expect(JSON.stringify(plans.rows)).not.toContain("SECRET123");
    for (const q of svc.log) {
      const spec = EXPORT_TABLES.find((s) => s.table === q.table)!;
      if (spec.owner) expect(q.filters).toContain(`eq:${spec.owner}=${A}`);
      else expect(q.filters).toContain(`in:${spec.parent!.column}`);
    }
  });

  it("pages large tables with an opaque cursor", async () => {
    const many = Array.from({ length: EXPORT_PAGE_ROWS + 7 }, (_, i) => ({
      id: `s-${String(i).padStart(4, "0")}`,
      teacher_id: A,
    }));
    const d = deps(serviceClient({ students: [...many, { id: "zz", teacher_id: B }] }, {}));
    const first = await exportTablePage("Bearer token-a", { table: "students", cursor: null }, d);
    expect(first.rows).toHaveLength(EXPORT_PAGE_ROWS);
    expect(first.next).toBe(`0.${EXPORT_PAGE_ROWS}.o.${EXPORT_PAGE_ROWS}`);
    const second = await exportTablePage(
      "Bearer token-a",
      { table: "students", cursor: first.next },
      d,
    );
    expect(second).toMatchObject({ status: "ok", next: null });
    expect(second.rows).toHaveLength(7);
  });

  it("lists only the teacher's folder and signs only their own files", async () => {
    const svc = serviceClient(tables(), files());
    const d = deps(svc);
    const list = await exportFileList("Bearer token-a", { bucket: "contracts" }, d);
    expect(list).toEqual({ status: "ok", files: [{ path: "c1/contrato.pdf", size: 3 }] });
    expect(svc.listed.every((l) => l.startsWith(`contracts:${A}`))).toBe(true);
    const urls = await exportFileUrls(
      "Bearer token-a",
      { bucket: "contracts", paths: ["c1/contrato.pdf", "c9/outro.pdf"] },
      d,
    );
    expect(urls.urls[0]).toContain(`/contracts/${A}/c1/contrato.pdf`);
    expect(urls.urls[1]).toBeNull(); // B's file name under A's folder does not exist
    expect(svc.signed).toEqual([`contracts/${A}/c1/contrato.pdf`, `contracts/${A}/c9/outro.pdf`]);
  });

  it("builds the same ZIP format in the browser from the endpoint, without other teachers' data", async () => {
    const svc = serviceClient(tables(), files());
    const d = deps(svc);
    const auth = "Bearer token-a";
    const fetched: string[] = [];
    const api: RemoteExportApi = {
      page: (table, cursor) => exportTablePage(auth, { table, cursor }, d),
      files: (bucket) => exportFileList(auth, { bucket }, d),
      urls: async (bucket, paths) => (await exportFileUrls(auth, { bucket, paths }, d)).urls,
      async fetchFile(url) {
        fetched.push(url);
        const path = decodeURIComponent(new URL(url).pathname.split("/object/sign/")[1]);
        const [bucket, ...rest] = path.split("/");
        return files()[bucket]?.[rest.join("/")] ?? null;
      },
    };
    const result = await buildDataExportFrom(remoteExportSource(api), A, () => "LEIA-ME");
    expect(result.manifest.tables.students).toMatchObject({ rows: 1, status: "ok" });
    expect(result.manifest.files.map((f) => `${f.bucket}/${f.path}:${f.status}`).sort()).toEqual([
      "avatars/avatar.png:ok",
      "contracts/c1/contrato.pdf:ok",
    ]);
    expect(fetched.every((u) => u.includes(`/${A}/`))).toBe(true);
    expect(JSON.stringify(result.manifest)).not.toContain(B);
    expect(result.partial).toBe(false);
  });
});
