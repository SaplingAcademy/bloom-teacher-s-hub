import { describe, expect, it } from "vitest";
import {
  buildDataExport,
  EXPORT_TABLES,
  renderExportReadme,
  safeZipPath,
  sanitizeValue,
  type ExportClient,
} from "../src/lib/account/data-export";
import { crc32 } from "../src/lib/account/zip-writer";
import { t } from "../src/lib/i18n";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

type Row = Record<string, unknown>;
interface FakeOptions {
  tables: Record<string, Row[]>;
  files?: Record<string, Record<string, Uint8Array>>; // bucket -> full path -> bytes
  missing?: string[];
  denied?: string[];
}

/** Simulated Supabase: RLS-like reads (only the signed-in teacher's rows are visible) + query log. */
function fakeClient(viewer: string, opts: FakeOptions) {
  const log: { table: string; filters: string[]; columns: string }[] = [];
  const downloads: string[] = [];
  const client: ExportClient = {
    from(table: string) {
      return {
        select(columns: string) {
          const filters: string[] = [];
          let rows = (opts.tables[table] ?? []).slice();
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
            then(
              resolve: (v: {
                data: Row[] | null;
                error: { code: string; message: string } | null;
              }) => unknown,
            ) {
              log.push({ table, filters, columns });
              if (opts.missing?.includes(table))
                return Promise.resolve(
                  resolve({
                    data: null,
                    error: { code: "PGRST205", message: "Could not find the table" },
                  }),
                );
              if (opts.denied?.includes(table))
                return Promise.resolve(
                  resolve({ data: null, error: { code: "42501", message: "permission denied" } }),
                );
              // RLS: rows of other teachers are never visible to the viewer
              const visible = rows.filter((r) =>
                ["teacher_id", "user_id"].some((c) => c in r)
                  ? r.teacher_id === viewer || r.user_id === viewer
                  : table !== "profiles" || r.id === viewer,
              );
              return Promise.resolve(
                resolve({ data: visible.slice(range[0], range[1] + 1), error: null }),
              );
            },
          };
          return q;
        },
      };
    },
    storage: {
      from(bucket: string) {
        const all = opts.files?.[bucket] ?? {};
        return {
          list(prefix: string) {
            if (!prefix.startsWith(viewer))
              return Promise.resolve({
                data: null,
                error: { code: "42501", message: "permission denied" },
              });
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
          download(path: string) {
            downloads.push(`${bucket}/${path}`);
            if (!path.startsWith(viewer))
              return Promise.resolve({ data: null, error: { message: "denied" } });
            return Promise.resolve({ data: new Blob([all[path] as BlobPart]), error: null });
          },
        };
      },
    },
  };
  return { client, log, downloads };
}

/** Reads entries back from the stored ZIP (validates headers, sizes and CRCs). */
function unzip(parts: Uint8Array[]): Record<string, Uint8Array> {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const buf = new Uint8Array(total);
  let o = 0;
  for (const p of parts) (buf.set(p, o), (o += p.length));
  const view = new DataView(buf.buffer);
  const end = total - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const out: Record<string, Uint8Array> = {};
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 20, true);
    const nameLen = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(buf.slice(at + 46, at + 46 + nameLen));
    const localNameLen = view.getUint16(local + 26, true);
    const data = buf.slice(local + 30 + localNameLen, local + 30 + localNameLen + size);
    expect(crc32(data)).toBe(crc);
    out[name] = data;
    at += 46 + nameLen;
  }
  return out;
}
const json = (files: Record<string, Uint8Array>, path: string) =>
  JSON.parse(new TextDecoder().decode(files[path]));
const readme = (m: Parameters<typeof renderExportReadme>[0]) =>
  renderExportReadme(m, (k) => t(k, "pt"));

const dataset = (): FakeOptions => ({
  tables: {
    profiles: [
      { id: A, full_name: "Ana" },
      { id: B, full_name: "Bruno" },
    ],
    students: [
      { id: "s-a", teacher_id: A, name: "Aluno A", created_at: "2026-01-01T10:00:00Z" },
      { id: "s-b", teacher_id: B, name: "Aluno B" },
    ],
    lesson_plans: [
      {
        id: "lp-a",
        teacher_id: A,
        student_id: "s-a",
        attachments: [
          {
            type: "file",
            file_path: `${A}/s-a_L1/a.pdf`,
            file_url:
              "https://x.supabase.co/storage/v1/object/sign/resources/a.pdf?token=SECRET123",
          },
        ],
      },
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
  },
  files: {
    contracts: {
      [`${A}/c1/contrato.pdf`]: new Uint8Array([1, 2, 3]),
      [`${B}/c9/outro.pdf`]: new Uint8Array([9]),
    },
    avatars: { [`${A}/avatar.png`]: new Uint8Array([7, 7]) },
  },
});

describe("data export", () => {
  it("exports only the signed-in teacher's rows and files, with owner filters on every query", async () => {
    const fake = fakeClient(A, dataset());
    const result = await buildDataExport(
      fake.client,
      A,
      readme,
      undefined,
      new Date("2026-12-08T12:00:00Z"),
    );
    const files = unzip(result.parts);

    expect(json(files, "dados/alunos/students.json")).toEqual([
      { id: "s-a", teacher_id: A, name: "Aluno A", created_at: "2026-01-01T10:00:00Z" },
    ]);
    expect(json(files, "dados/perfil/profiles.json")).toEqual([{ id: A, full_name: "Ana" }]);
    // system and other teachers' templates stay out; children only of own templates
    expect(json(files, "dados/conteudo-pedagogico/placement_templates.json")).toEqual([
      { id: "tpl-a", teacher_id: A },
    ]);
    expect(json(files, "dados/conteudo-pedagogico/placement_sections.json")).toEqual([
      { id: "sec-a", template_id: "tpl-a" },
    ]);
    expect(
      Object.keys(files)
        .filter((p) => p.startsWith("arquivos/"))
        .sort(),
    ).toEqual(["arquivos/avatars/avatar.png", "arquivos/contracts/c1/contrato.pdf"]);
    expect([...files["arquivos/contracts/c1/contrato.pdf"]]).toEqual([1, 2, 3]);
    expect(fake.downloads.every((d) => d.includes(`/${A}/`))).toBe(true);
    expect(JSON.stringify(Object.keys(files))).not.toContain(B);
    for (const [path, data] of Object.entries(files))
      if (path.endsWith(".json"))
        expect(new TextDecoder().decode(data)).not.toMatch(/Bruno|Aluno B|tpl-b|sec-b/);

    // every read is scoped by owner or by ids the teacher owns
    for (const q of fake.log) {
      const spec = EXPORT_TABLES.find((s) => s.table === q.table)!;
      if (spec.owner) expect(q.filters).toContain(`eq:${spec.owner}=${A}`);
      else expect(q.filters).toContain(`in:${spec.parent!.column}`);
    }
    expect(result.manifest.account_id).toBe(A);
    expect(files["LEIA-ME.txt"]).toBeDefined();
    expect(json(files, "manifest.json").tables.students).toMatchObject({ rows: 1, status: "ok" });
  });

  it("strips secrets: credential-like keys, access code hashes and signed-URL tokens", async () => {
    const fake = fakeClient(A, dataset());
    const files = unzip((await buildDataExport(fake.client, A, readme)).parts);
    const all = Object.entries(files)
      .filter(([p]) => p.endsWith(".json"))
      .map(([, d]) => new TextDecoder().decode(d))
      .join("\n");
    expect(all).not.toContain("code_hash");
    expect(all).not.toContain("SECRET123");
    expect(all).not.toContain("api_key");
    expect(all).toContain("/storage/v1/object/sign/resources/a.pdf");
    expect(json(files, "dados/perfil/settings.json")[0].receipt_preferences.issuer).toEqual({
      name: "Ana",
    });
    expect(fake.log.find((q) => q.table === "student_portal_accounts")?.columns).not.toContain(
      "code_hash",
    );
    expect(fake.log.find((q) => q.table === "student_game_attempts")?.columns).not.toContain(
      "state",
    );
  });

  it("reports missing tables, denied reads and oversized files instead of claiming completeness", async () => {
    const opts = dataset();
    opts.missing = ["tasks"];
    opts.denied = ["invoices"];
    opts.files!.resources = { [`${A}/big.bin`]: new Uint8Array(26 * 1024 * 1024) };
    const result = await buildDataExport(fakeClient(A, opts).client, A, readme);
    expect(result.partial).toBe(true);
    expect(result.manifest.tables.tasks.status).toBe("unavailable");
    expect(result.manifest.tables.invoices).toMatchObject({ status: "not_permitted", file: null });
    expect(result.manifest.files.find((f) => f.path === "big.bin")?.status).toBe("too_large");
    expect(result.manifest.complete).toBe(false);
    expect(result.manifest.incomplete_items).toBe(result.incompleteItems);
    expect(result.incompleteItems).toBe(2);
    const text = readme(result.manifest);
    expect(text).toContain("Situação: exportação PARCIAL — 2 item(ns)");
    expect(text).toContain("invoices: sem permissão de leitura");
    expect(text).toContain("big.bin: arquivo maior que 25 MB");
  });

  it("refuses to run without an authenticated teacher id", async () => {
    await expect(buildDataExport(fakeClient(A, dataset()).client, "", readme)).rejects.toThrow(
      "DATA_EXPORT_AUTH_REQUIRED",
    );
  });

  it("sanitizes helpers", () => {
    expect(safeZipPath("../../etc/passwd")).toBe("etc/passwd");
    expect(safeZipPath("/./")).toBeNull();
    expect(sanitizeValue({ access_token: "x", nested: [{ refresh_token: "y", ok: 1 }] })).toEqual({
      nested: [{ ok: 1 }],
    });
  });

  it("children of a parent that could not be read are reported, not silently empty", async () => {
    const opts = dataset();
    opts.denied = ["placement_templates"];
    const result = await buildDataExport(fakeClient(A, opts).client, A, readme);
    expect(result.manifest.tables.placement_templates.status).toBe("not_permitted");
    expect(result.manifest.tables.placement_sections).toMatchObject({
      status: "not_permitted",
      file: null,
    });
    expect(result.partial).toBe(true);
  });

  it("a complete export is marked complete in the manifest and the README", async () => {
    const result = await buildDataExport(fakeClient(A, dataset()).client, A, readme);
    expect(result.partial).toBe(false);
    expect(result.manifest).toMatchObject({ complete: true, incomplete_items: 0 });
    expect(readme(result.manifest)).toContain("Situação: exportação completa");
  });

  it("a wrong owner column is a failed read, never a silently skipped table", async () => {
    const opts = dataset();
    const fake = fakeClient(A, opts);
    const original = fake.client.from.bind(fake.client);
    fake.client.from = (table: string) =>
      table === "tasks"
        ? ({
            select: () => {
              const q = {
                eq: () => q,
                in: () => q,
                order: () => q,
                range: () => q,
                then: (resolve: (v: unknown) => unknown) =>
                  Promise.resolve(
                    resolve({
                      data: null,
                      error: { code: "42703", message: "column tasks.teacher_id does not exist" },
                    }),
                  ),
              };
              return q;
            },
          } as never)
        : original(table);
    const result = await buildDataExport(fake.client, A, readme);
    expect(result.manifest.tables.tasks.status).toBe("failed");
    expect(result.partial).toBe(true);
  });
});
