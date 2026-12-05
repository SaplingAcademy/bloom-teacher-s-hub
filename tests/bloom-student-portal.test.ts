import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

import {
  buildActivationLink,
  isStudentUser,
  normalizeStudentCode,
  readCodeFromHash,
  toActivationErrorCode,
  validateStudentPassword,
} from "../src/lib/student-portal/activation";
import { hashStudentCode } from "../src/lib/student-portal/activation.server";
import { portalErrorKey } from "../src/lib/student-portal/api";
import {
  buildQuestionPayload,
  emptyQuestionDraft,
  formatMaterials,
  isOverdue,
  isSafeUrl,
  parseMaterials,
  publicationPrefill,
} from "../src/lib/student-portal/forms";
import { uiTranslations } from "../src/lib/i18n-ui";
import { unclassifiedTables } from "../src/lib/write-gate-classification";
import {
  securityDefinerFunctions,
  STUDENT_PORTAL_MIGRATION_VERSION,
  unlockedDefinerFunctions,
} from "../src/lib/student-isolation-classification";

const ROOT = join(__dirname, "..");
const CODE = "a".repeat(32) + "0123456789abcdef0123456789abcdef";

describe("Bloom Student: código de ativação", () => {
  it("aceita só 64 hex e normaliza", () => {
    expect(normalizeStudentCode(` ${CODE.toUpperCase()} `)).toBe(CODE);
    expect(normalizeStudentCode("123")).toBeNull();
    expect(normalizeStudentCode(`${CODE}x`)).toBeNull();
    expect(normalizeStudentCode(null)).toBeNull();
  });
  it("lê o código do fragmento e monta o link sem query string", () => {
    expect(readCodeFromHash(`#codigo=${CODE}`)).toBe(CODE);
    expect(readCodeFromHash(`#code=${CODE}`)).toBe(CODE);
    expect(readCodeFromHash("#codigo=curto")).toBeNull();
    expect(buildActivationLink("https://app.test/", CODE)).toBe(
      `https://app.test/aluno/ativar#codigo=${CODE}`,
    );
  });
  it("hash do servidor é o sha256 hex que o banco compara", () => {
    // mesmo valor de encode(sha256(convert_to(code,'UTF8')),'hex') no Postgres
    expect(hashStudentCode("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(hashStudentCode(CODE)).toMatch(/^[0-9a-f]{64}$/);
  });
  it("senha: 8–72, letras e números", () => {
    expect(validateStudentPassword("abc12345")).toBe(true);
    expect(validateStudentPassword("abcdefgh")).toBe(false);
    expect(validateStudentPassword("12345678")).toBe(false);
    expect(validateStudentPassword("a1")).toBe(false);
    expect(validateStudentPassword(`a1${"x".repeat(80)}`)).toBe(false);
  });
  it("aluno por app_metadata ou papel bloom_student (user_metadata não conta)", () => {
    expect(isStudentUser({ app_metadata: { bloom_account: "student" } })).toBe(true);
    expect(isStudentUser({ app_metadata: {}, role: "bloom_student" })).toBe(true);
    expect(isStudentUser({ app_metadata: {}, role: "authenticated" })).toBe(false);
    expect(
      isStudentUser({ app_metadata: {}, user_metadata: { bloom_account: "student" } } as never),
    ).toBe(false);
    expect(isStudentUser(null)).toBe(false);
  });
  it("erros viram códigos estáveis", () => {
    expect(toActivationErrorCode(new Error("INVALID_CODE"))).toBe("INVALID_CODE");
    expect(toActivationErrorCode(new Error("duplicate key value violates…"))).toBe(
      "ACTIVATION_FAILED",
    );
    expect(portalErrorKey(new Error("P0001: activity_locked"))).toBe("activity_locked");
    expect(portalErrorKey(new Error("qualquer coisa"))).toBe("generic");
  });
});

describe("Bloom Student: formulários do professor", () => {
  it("monta questões válidas por tipo", () => {
    const mc = buildQuestionPayload({
      ...emptyQuestionDraft("multiple_choice"),
      prompt: "Past of go?",
      options: ["goed", "went"],
      correctIndex: 1,
    });
    expect(mc).toEqual({
      ok: true,
      value: expect.objectContaining({
        options: ["goed", "went"],
        answer_key: { index: 1 },
        points: 1,
      }),
    });
    const short = buildQuestionPayload({
      ...emptyQuestionDraft("short_text"),
      prompt: "x",
      accepted: "went\n gone ;",
    });
    expect(short.ok && short.value.answer_key).toEqual({ accepted: ["went", "gone"] });
    const open = buildQuestionPayload({ ...emptyQuestionDraft("open"), prompt: "x" });
    expect(open.ok && open.value.answer_key).toBeNull();
  });
  it("recusa questões inválidas", () => {
    expect(buildQuestionPayload({ ...emptyQuestionDraft(), prompt: " " })).toEqual({
      ok: false,
      error: "promptRequired",
    });
    expect(
      buildQuestionPayload({ ...emptyQuestionDraft(), prompt: "x", options: ["a", ""] }),
    ).toEqual({ ok: false, error: "optionsInvalid" });
    expect(buildQuestionPayload({ ...emptyQuestionDraft("short_text"), prompt: "x" })).toEqual({
      ok: false,
      error: "acceptedRequired",
    });
    expect(
      buildQuestionPayload({
        ...emptyQuestionDraft("external_link"),
        prompt: "x",
        url: "javascript:alert(1)",
      }),
    ).toEqual({ ok: false, error: "urlInvalid" });
    expect(
      buildQuestionPayload({ ...emptyQuestionDraft("open"), prompt: "x", points: "-1" }),
    ).toEqual({ ok: false, error: "pointsInvalid" });
  });
  it("links: só http(s)", () => {
    expect(isSafeUrl("https://a.test/x")).toBe(true);
    expect(isSafeUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeUrl("data:text/html,x")).toBe(false);
    expect(parseMaterials("Ficha | https://a.test/f\nhttps://b.test")).toEqual({
      ok: true,
      value: [
        { title: "Ficha", url: "https://a.test/f" },
        { title: "https://b.test", url: "https://b.test" },
      ],
    });
    expect(parseMaterials("x | ftp://a")).toEqual({ ok: false, error: "urlInvalid" });
    expect(formatMaterials([{ title: "Ficha", url: "https://a.test/f" }])).toBe(
      "Ficha | https://a.test/f",
    );
  });
  it("pré-preenchimento usa conteúdo e tarefa do plano, nunca notas privadas", () => {
    const plan = { content: " Past simple ", homework: "Ex. 3", notes: "NOTA PRIVADA" } as never;
    const prefill = publicationPrefill({ plan, eventTitle: null, fallbackTitle: "Aula" });
    expect(prefill).toEqual({
      title: "Aula",
      summary: "",
      objectives: "",
      content_covered: "Past simple",
      homework: "Ex. 3",
      origin: "lesson_plan",
    });
    expect(JSON.stringify(prefill)).not.toContain("NOTA PRIVADA");
  });
  it("prazo vencido só para não enviadas", () => {
    const now = new Date("2026-12-04T12:00:00Z");
    expect(isOverdue("2026-12-01T00:00:00Z", "in_progress", now)).toBe(true);
    expect(isOverdue("2026-12-01T00:00:00Z", "submitted", now)).toBe(false);
    expect(isOverdue(null, "not_started", now)).toBe(false);
  });
});

describe("Bloom Student: textos e migration", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) =>
      statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)],
    );

  it("toda chave studentPortal usada nos componentes existe em pt e en", () => {
    const sources = [
      ...files(join(ROOT, "src/components/student-portal")),
      join(ROOT, "src/routes/aluno._portal.tsx"),
    ]
      .map((f) => readFileSync(f, "utf8"))
      .join("\n");
    const literal = [...sources.matchAll(/"(studentPortal\.[A-Za-z_.]+[A-Za-z_])"/g)].map(
      (m) => m[1],
    );
    const get = (dict: unknown, key: string) =>
      key
        .split(".")
        .reduce<unknown>(
          (node, part) => (node as Record<string, unknown> | undefined)?.[part],
          dict,
        );
    for (const lang of ["pt", "en"] as const) {
      const missing = literal.filter((key) => typeof get(uiTranslations[lang], key) !== "string");
      expect(missing, lang).toEqual([]);
    }
  });

  it("a migration classifica todas as tabelas novas no bloqueio por assinatura", () => {
    const sql = readFileSync(
      join(ROOT, "docs/migrations/20261208120000_bloom_student_portal_manual.sql"),
      "utf8",
    );
    expect(unclassifiedTables(sql)).toEqual([]);
  });

  it("nenhuma RPC do aluno expõe gabarito antes da liberação", () => {
    const sql = readFileSync(
      join(ROOT, "docs/migrations/20261208120000_bloom_student_portal_manual.sql"),
      "utf8",
    );
    const detail =
      /function public\.student_portal_activity\(p_activity uuid\)[\s\S]*?end \$\$;/.exec(sql)![0];
    expect(detail).toContain("'answer_key', case when v_released then q.answer_key end");
    for (const name of [
      "student_portal_activities",
      "student_portal_lessons",
      "student_portal_library",
      "student_portal_progress",
      "student_portal_me",
    ]) {
      const body = new RegExp(`function public\\.${name}\\(\\)[\\s\\S]*?end \\$\\$;`).exec(sql)![0];
      expect(body, name).not.toMatch(/answer_key|\.notes\b|code_hash/);
    }
  });

  it("chave de service role só aparece em código de servidor", () => {
    const client = files(join(ROOT, "src/components/student-portal"))
      .concat(files(join(ROOT, "src/lib/student-portal")).filter((f) => !f.endsWith(".server.ts")))
      .map((f) => readFileSync(f, "utf8"));
    expect(client.some((src) => src.includes("SUPABASE_SERVICE_ROLE_KEY"))).toBe(false);
  });
});

describe("Bloom Student: isolamento por papel próprio", () => {
  const migration = readFileSync(
    join(ROOT, "docs/migrations/20261208120000_bloom_student_portal_manual.sql"),
    "utf8",
  );
  const server = readFileSync(join(ROOT, "src/lib/student-portal/activation.server.ts"), "utf8");

  it("o backend cria a conta com o papel bloom_student e confere o papel antes de concluir", () => {
    expect(server).toMatch(/createUser\(\{[\s\S]*role: STUDENT_DB_ROLE/);
    expect(server).toContain("created.user.role !== STUDENT_DB_ROLE");
    expect(server).toContain("existing.user?.role !== STUDENT_DB_ROLE");
    expect(migration).toContain("coalesce(u.role, '') <> 'bloom_student'");
  });

  it("RPCs do aluno só para bloom_student; conferência final de exposição presente", () => {
    expect(migration).toContain(
      "execute format('grant execute on function %s to bloom_student', f)",
    );
    expect(migration).not.toMatch(
      /grant execute on function public\.student_portal_me\(\) to authenticated/,
    );
    expect(migration).toContain("from public.bloom_student_exposure()");
    expect(migration).toContain("create role bloom_student nologin noinherit");
    // Supabase hospedado: pré-checagem do supautils/CREATEROLE antes de qualquer alteração
    expect(migration).toContain("current_setting('supautils.privileged_role', true)");
    expect(migration).toContain("precisa de CREATEROLE");
  });

  it("detecta função SECURITY DEFINER nova sem revogar PUBLIC", () => {
    const sql =
      "create or replace function public.x(p uuid) returns int language sql security definer as $$ select 1 $$;";
    expect(securityDefinerFunctions(sql)).toEqual(["x"]);
    expect(unlockedDefinerFunctions(sql)).toEqual(["x"]);
    expect(
      unlockedDefinerFunctions(sql + "\nrevoke all on function public.x(uuid) from public, anon;"),
    ).toEqual([]);
    expect(
      unlockedDefinerFunctions(sql + "\nselect public.bloom_student_lock_functions();"),
    ).toEqual([]);
    expect(
      securityDefinerFunctions(
        "create function public.g() returns trigger language plpgsql security definer as $$ begin return new; end $$;",
      ),
    ).toEqual([]);
    expect(
      securityDefinerFunctions(
        "create function public.i() returns int language sql as $$ select 1 $$;",
      ),
    ).toEqual([]);
  });

  it("migrations posteriores ao portal não deixam SECURITY DEFINER executável pelo aluno", () => {
    const problems = ["docs/migrations", "supabase/migrations"].flatMap((dir) =>
      readdirSync(join(ROOT, dir))
        .filter((f) => f.endsWith(".sql") && !/_(rollback|verify)\.sql$/.test(f))
        .filter((f) => (/^(\d{14})_/.exec(f)?.[1] ?? "") > STUDENT_PORTAL_MIGRATION_VERSION)
        .map((f) => ({
          f,
          fns: unlockedDefinerFunctions(readFileSync(join(ROOT, dir, f), "utf8")),
        }))
        .filter((e) => e.fns.length > 0)
        .map((e) => `${dir}/${e.f}: ${e.fns.join(", ")}`),
    );
    expect(
      problems,
      "Revogue o EXECUTE de PUBLIC ou chame select public.bloom_student_lock_functions();",
    ).toEqual([]);
  });

  it("a própria migration do portal revoga PUBLIC de todas as suas SECURITY DEFINER (ou chama o bloqueio)", () => {
    expect(unlockedDefinerFunctions(migration)).toEqual([]);
  });
});
