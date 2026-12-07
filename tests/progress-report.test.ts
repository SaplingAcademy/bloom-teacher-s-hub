import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({
  log: [] as Array<[string, ...unknown[]]>,
  result: { data: null as unknown, error: null as unknown },
}));
vi.mock("@/lib/supabase", () => {
  const builder: Record<string, unknown> = {};
  for (const m of ["select", "insert", "update", "eq", "order", "single"]) {
    builder[m] = (...args: unknown[]) => {
      calls.log.push([m, ...args]);
      return builder;
    };
  }
  builder.then = (resolve: (v: unknown) => unknown) => resolve(calls.result);
  return {
    supabase: {
      from: (table: string) => {
        calls.log.push(["from", table]);
        return builder;
      },
    },
  };
});

import {
  buildReportDraft,
  canSaveReport,
  consolidateProgress,
  createProgressReport,
  defaultReportPeriod,
  fetchProgressReports,
  normalizeSummary,
  progressReportErrorKind,
  recordsInPeriod,
  reportFileName,
  updateProgressReport,
  type ReportTextOptions,
} from "../src/lib/progress-report";
import type { ProgressRecord } from "../src/lib/progress-records";

const rec = (
  n: number,
  date: string,
  ratings: Partial<ProgressRecord> = {},
  extra: Partial<ProgressRecord> = {},
): ProgressRecord => ({
  id: `r${n}`,
  event_id: `e${n}`,
  student_id: "s1",
  lesson_date: date,
  updated_at: "",
  pronunciation: null,
  listening: null,
  content_mastery: null,
  english_communication: null,
  task_completion: null,
  effort: null,
  content_covered: null,
  notes: null,
  ...ratings,
  ...extra,
});
const five = [
  rec(1, "2026-11-02", { pronunciation: 3, effort: 5 }, { content_covered: "Past simple" }),
  rec(2, "2026-11-09", { pronunciation: 4 }, { notes: "Mais confiante" }),
  rec(3, "2026-11-16", { pronunciation: 4, listening: 2 }),
  rec(4, "2026-11-23", { effort: 4 }, { content_covered: "  " }),
  rec(5, "2026-11-30", { pronunciation: 5 }, { content_covered: "Phrasal verbs" }),
];
const opts: ReportTextOptions = {
  t: (k) => k,
  fmt: (tpl, ...a) => `${tpl}(${a.join("|")})`,
  formatDate: (d) => d,
  formatAverage: (n) => n.toFixed(1),
  studentName: "Ana",
};

describe("consolidação do período (só dados registrados)", () => {
  it("filtra pelo período inclusive e ordena da aula mais antiga para a mais recente", () => {
    expect(
      recordsInPeriod([...five].reverse(), "2026-11-09", "2026-11-23").map((r) => r.id),
    ).toEqual(["r2", "r3", "r4"]);
    expect(recordsInPeriod(five, "2026-12-01", "2026-11-01")).toEqual([]);
  });

  it("calcula médias só dos critérios avaliados e deixa os demais sem média, sem inventar valores", () => {
    const c = consolidateProgress(five, "2026-11-01", "2026-11-30");
    expect(c.evaluatedLessons).toBe(5);
    expect(c.ready).toBe(true);
    expect(c.criteria.pronunciation).toEqual({ count: 4, average: 4 });
    expect(c.criteria.effort).toEqual({ count: 2, average: 4.5 });
    expect(c.criteria.listening).toEqual({ count: 1, average: 2 });
    expect(c.criteria.content_mastery).toEqual({ count: 0, average: null });
    expect(c.contents).toEqual([
      { date: "2026-11-02", text: "Past simple" },
      { date: "2026-11-30", text: "Phrasal verbs" },
    ]);
    expect(c.notes).toEqual([{ date: "2026-11-09", text: "Mais confiante" }]);
    expect(c.firstLesson).toBe("2026-11-02");
    expect(c.lastLesson).toBe("2026-11-30");
  });

  it("com menos de cinco aulas avaliadas no período o relatório não é liberado", () => {
    const c = consolidateProgress(five, "2026-11-03", "2026-11-30");
    expect(c.evaluatedLessons).toBe(4);
    expect(c.ready).toBe(false);
    expect(c.remaining).toBe(1);
    expect(canSaveReport(c, "Título", "Texto")).toBe(false);
    expect(
      canSaveReport(consolidateProgress(five, "2026-11-01", "2026-11-30"), "Título", "Texto"),
    ).toBe(true);
    expect(
      canSaveReport(consolidateProgress(five, "2026-11-01", "2026-11-30"), "Título", "   "),
    ).toBe(false);
  });

  it("o texto inicial traz só fatos registrados e marca critérios não avaliados", () => {
    const draft = buildReportDraft(consolidateProgress(five, "2026-11-01", "2026-11-30"), opts);
    expect(draft).toContain("progressReport.draft.intro(Ana|2026-11-01|2026-11-30|5)");
    expect(draft).toContain(
      "progressReport.draft.criterion(progress.criteria.pronunciation|4.0|4)",
    );
    expect(draft).toContain("progressReport.draft.criterionOne(progress.criteria.listening|2.0|1)");
    expect(draft).toContain(
      "progressReport.draft.criterionNone(progress.criteria.content_mastery)",
    );
    expect(draft).toContain("• 2026-11-30: Phrasal verbs");
    expect(draft).toContain("• 2026-11-09: Mais confiante");
    expect(draft).not.toMatch(/\b(A1|A2|B1|B2|C1|C2)\b/);
  });

  it("período padrão vai da primeira avaliação até hoje", () => {
    expect(defaultReportPeriod(five, "2026-12-07")).toEqual({
      start: "2026-11-02",
      end: "2026-12-07",
    });
    expect(defaultReportPeriod([], "2026-12-07")).toEqual({
      start: "2026-12-07",
      end: "2026-12-07",
    });
  });

  it("resumo salvo pelo banco é lido sem confiar no formato", () => {
    const s = normalizeSummary({
      criteria: {
        pronunciation: { count: 4, average: 4 },
        listening: { count: 0, average: 3 },
        effort: { count: 2, average: 9 },
      },
      first_lesson: "2026-11-02",
      record_ids: ["a", 1],
    });
    expect(s.criteria.pronunciation).toEqual({ count: 4, average: 4 });
    expect(s.criteria.listening).toEqual({ count: 0, average: null });
    expect(s.criteria.effort.average).toBeNull();
    expect(s.criteria.content_mastery).toEqual({ count: 0, average: null });
    expect(s.record_ids).toEqual(["a"]);
    expect(normalizeSummary(null).first_lesson).toBeNull();
  });

  it("traduz os erros do banco", () => {
    expect(
      progressReportErrorKind({ code: "22023", message: "PROGRESS_REPORT_THRESHOLD: (há 3)" }),
    ).toBe("threshold");
    expect(progressReportErrorKind({ code: "42501", message: "PROGRESS_REPORT_STUDENT" })).toBe(
      "student",
    );
    expect(progressReportErrorKind({ code: "42501", message: "PROGRESS_REPORT_IMMUTABLE" })).toBe(
      "immutable",
    );
    expect(
      progressReportErrorKind({ code: "42501", message: "new row violates row-level security" }),
    ).toBe("not_allowed");
    expect(progressReportErrorKind({ code: "PGRST205", message: "progress_reports" })).toBe(
      "not_deployed",
    );
    expect(progressReportErrorKind(new Error("boom"))).toBe("generic");
    expect(reportFileName("Ána Souza", "2026-11-30")).toBe(
      "relatorio-progresso-ana-souza-2026-11-30.pdf",
    );
  });
});

describe("acesso a dados escopado ao professor", () => {
  beforeEach(() => {
    calls.log = [];
    calls.result = { data: [], error: null };
  });

  it("lista só os relatórios do professor e do aluno, mais recentes primeiro", async () => {
    await fetchProgressReports("t1", "s1");
    expect(calls.log).toContainEqual(["from", "progress_reports"]);
    expect(calls.log).toContainEqual(["eq", "teacher_id", "t1"]);
    expect(calls.log).toContainEqual(["eq", "student_id", "s1"]);
    expect(calls.log).toContainEqual(["order", "created_at", { ascending: false }]);
  });

  it("ao salvar envia só aluno, período, título e texto (banco define professor, contagem e resumo)", async () => {
    calls.result = { data: { id: "p1", evaluated_lessons: 5, summary: {} }, error: null };
    const saved = await createProgressReport("t1", {
      studentId: "s1",
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      title: " Título ",
      body: " Texto ",
    });
    const insert = calls.log.find((c) => c[0] === "insert")![1] as Record<string, unknown>;
    expect(insert).toEqual({
      student_id: "s1",
      period_start: "2026-11-01",
      period_end: "2026-11-30",
      title: "Título",
      body: "Texto",
      evaluated_lessons: 0,
    });
    expect(insert).not.toHaveProperty("teacher_id");
    expect(insert).not.toHaveProperty("summary");
    expect(saved.evaluated_lessons).toBe(5);
    await expect(
      createProgressReport("t1", {
        studentId: "s1",
        periodStart: "2026-12-01",
        periodEnd: "2026-11-01",
        title: "x",
        body: "y",
      }),
    ).rejects.toThrow("PROGRESS_REPORT_PERIOD");
  });

  it("ao editar altera só título e texto, filtrando pelo professor", async () => {
    calls.result = { data: { id: "p1", evaluated_lessons: 5, summary: {} }, error: null };
    await updateProgressReport("t1", "p1", { title: "Novo", body: "Revisado" });
    expect(calls.log.find((c) => c[0] === "update")![1]).toEqual({
      title: "Novo",
      body: "Revisado",
    });
    expect(calls.log).toContainEqual(["eq", "id", "p1"]);
    expect(calls.log).toContainEqual(["eq", "teacher_id", "t1"]);
  });

  it("propaga erros do banco", async () => {
    calls.result = { data: null, error: { code: "22023", message: "PROGRESS_REPORT_THRESHOLD" } };
    await expect(
      createProgressReport("t1", {
        studentId: "s1",
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        title: "x",
        body: "y",
      }),
    ).rejects.toMatchObject({ code: "22023" });
  });
});

describe("PDF do relatório", () => {
  it("gera A4 com identidade Bloom e quebra páginas em textos longos", async () => {
    const { renderProgressReportPdf } = await import("../src/lib/progress-report-pdf");
    const base = {
      brand: "Bloom",
      heading: "Relatório de progresso",
      title: "Relatório · nov",
      studentLabel: "Aluno",
      studentName: "Ana",
      periodLabel: "Período",
      periodText: "01/11 a 30/11",
      lessonsLabel: "Aulas avaliadas",
      lessonsText: "5",
      criteriaTitle: "Critérios",
      criteriaHeaders: { criterion: "Critério", average: "Média", lessons: "Aulas" },
      criteria: [
        { label: "Pronúncia", average: "4,0 de 5", lessons: "4", value: 4 },
        { label: "Escuta", average: "Não avaliado", lessons: "0", value: null },
      ],
      bodyTitle: "Avaliação",
      footer: "Gerado na Bloom",
    };
    const short = await renderProgressReportPdf({ ...base, body: "Texto curto." });
    expect(short.getNumberOfPages()).toBe(1);
    const long = await renderProgressReportPdf({
      ...base,
      body: Array.from({ length: 120 }, (_, i) => `Linha ${i} do relatório.`).join("\n"),
    });
    expect(long.getNumberOfPages()).toBeGreaterThan(1);
    expect(long.output("arraybuffer").byteLength).toBeGreaterThan(1000);
  });
});
