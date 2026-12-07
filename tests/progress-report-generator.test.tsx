// @vitest-environment happy-dom
/* eslint-disable @typescript-eslint/no-explicit-any -- loose test doubles */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchRecords: vi.fn(),
  fetchReports: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  pdf: vi.fn(),
  pdfSave: vi.fn(),
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ to, search, children, ...rest }: any) =>
    createElement("a", { href: `${to}?${new URLSearchParams(search ?? {})}`, ...rest }, children),
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "t1" }, loading: false }) }));
vi.mock("@/hooks/use-language", () => ({
  useLanguage: () => ({ lang: "pt", t: (key: string) => key }),
}));
vi.mock("@/hooks/use-students-query", () => ({
  useStudentsQuery: () => ({
    students: [{ id: "s1", name: "Ana Souza", status: "Active" }],
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
}));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/lib/progress-records", async (original) => ({
  ...(await original<object>()),
  fetchProgressForStudent: mocks.fetchRecords,
  fetchStudentEvaluableLessons: async () => [],
}));
vi.mock("@/lib/progress-report", async (original) => ({
  ...(await original<object>()),
  fetchProgressReports: mocks.fetchReports,
  createProgressReport: mocks.create,
  updateProgressReport: mocks.update,
}));
vi.mock("@/lib/progress-report-pdf", () => ({ renderProgressReportPdf: mocks.pdf }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

import { StudentProgressSection } from "../src/components/bloom/StudentProgressSection";
import { ProgressReportDialog } from "../src/components/resources/ProgressReportDialog";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.scrollIntoView ??= () => {};

let root: Root | undefined;
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const flush = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
const render = async (node: any) => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(createElement(QueryClientProvider, { client: new QueryClient() }, node)),
  );
  await flush();
};
const click = async (el: HTMLElement) => {
  await act(async () => el.click());
  await flush();
};
const setValue = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await flush();
};

const rec = (
  n: number,
  date: string,
  ratings: Record<string, number> = {},
  extra: Record<string, string> = {},
) => ({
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
  rec(5, "2026-11-30", { pronunciation: 5 }, { content_covered: "Phrasal verbs" }),
  rec(4, "2026-11-23", { effort: 4 }),
  rec(3, "2026-11-16", { pronunciation: 4, listening: 2 }),
  rec(2, "2026-11-09", { pronunciation: 4 }, { notes: "Mais confiante" }),
  rec(1, "2026-11-02", { pronunciation: 3, effort: 5 }, { content_covered: "Past simple" }),
];
const summary = {
  criteria: {
    pronunciation: { count: 4, average: 4 },
    listening: { count: 1, average: 2 },
    content_mastery: { count: 0, average: null },
    english_communication: { count: 0, average: null },
    task_completion: { count: 0, average: null },
    effort: { count: 2, average: 4.5 },
  },
  first_lesson: "2026-11-02",
  last_lesson: "2026-11-30",
  record_ids: ["r1", "r2", "r3", "r4", "r5"],
};
const savedReport = (over: Record<string, unknown> = {}) => ({
  id: "P1",
  student_id: "s1",
  period_start: "2026-11-01",
  period_end: "2026-11-30",
  title: "Relatório de novembro",
  body: "Texto revisado",
  evaluated_lessons: 5,
  summary,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
  ...over,
});

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = "";
  mocks.fetchRecords.mockReset().mockResolvedValue(five);
  mocks.fetchReports.mockReset().mockResolvedValue([]);
  mocks.create
    .mockReset()
    .mockImplementation(async (_t: string, input: any) =>
      savedReport({
        id: "P2",
        period_start: input.periodStart,
        period_end: input.periodEnd,
        title: input.title,
        body: input.body,
      }),
    );
  mocks.update
    .mockReset()
    .mockImplementation(async (_t: string, id: string, input: any) =>
      savedReport({ id, ...input }),
    );
  mocks.pdfSave.mockReset();
  mocks.pdf.mockReset().mockResolvedValue({ save: mocks.pdfSave });
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
});

describe("Gerador de relatório no perfil do aluno (aba Progresso)", () => {
  it("abre com o aluno selecionado, consolida o período e salva sem alterar avaliações", async () => {
    await render(
      createElement(StudentProgressSection, { studentId: "s1", studentName: "Ana Souza" }),
    );
    expect(mocks.fetchReports).toHaveBeenCalledWith("t1", "s1");
    expect(q("[data-testid=progress-reports-previous]")).toBeNull(); // sem documentos, sem seção
    await click(q("[data-testid=progress-report-generate]")!);
    const dialog = q("[data-testid=progress-report-generator]")!;
    expect(dialog.textContent).toContain("progressReport.dialogSubtitle");
    expect(q<HTMLInputElement>("[data-testid=progress-report-start]")!.value).toBe("2026-11-02");
    expect(q("[data-testid=progress-report-threshold]")).toBeNull();
    // Critérios: só o que foi avaliado tem média.
    expect(q("[data-testid=progress-report-criterion-content_mastery]")!.textContent).toContain(
      "progressReport.notEvaluated",
    );
    expect(q("[data-testid=progress-report-criterion-pronunciation]")!.textContent).not.toContain(
      "progressReport.notEvaluated",
    );
    expect(dialog.textContent).toContain("Past simple");
    expect(dialog.textContent).toContain("Mais confiante");

    const body = q<HTMLTextAreaElement>("[data-testid=progress-report-body]")!;
    expect(body.value).toContain("progressReport.draft.intro");
    await setValue(body, "Ana evoluiu na pronúncia. Próximos passos: listening.");
    await setValue(
      q<HTMLInputElement>("[data-testid=progress-report-title]")!,
      "Relatório de novembro",
    );
    await click(q("[data-testid=progress-report-save]")!);
    expect(mocks.create).toHaveBeenCalledWith("t1", {
      studentId: "s1",
      periodStart: "2026-11-02",
      periodEnd: expect.any(String),
      title: "Relatório de novembro",
      body: "Ana evoluiu na pronúncia. Próximos passos: listening.",
    });
    // Após salvar: período travado, relatório aparece nos anteriores.
    expect(q<HTMLInputElement>("[data-testid=progress-report-start]")!.disabled).toBe(true);
    expect(document.querySelectorAll("[data-testid=progress-report-item]")).toHaveLength(1);
    // As avaliações continuam as mesmas (nenhuma escrita em lesson_progress_records).
    expect(document.querySelectorAll("[data-testid=progress-record]")).toHaveLength(5);
  });

  it("com menos de cinco aulas avaliadas no período informa e não libera salvar nem PDF", async () => {
    await render(
      createElement(StudentProgressSection, { studentId: "s1", studentName: "Ana Souza" }),
    );
    await click(q("[data-testid=progress-report-generate]")!);
    await setValue(q<HTMLInputElement>("[data-testid=progress-report-start]")!, "2026-11-10");
    const alert = q("[data-testid=progress-report-threshold]")!;
    expect(alert.textContent).toContain("progressReport.thresholdTitle");
    expect(q("[data-testid=progress-report-count]")!.textContent).toContain(
      "progressReport.evaluatedCount",
    );
    expect(q<HTMLButtonElement>("[data-testid=progress-report-save]")!.disabled).toBe(true);
    expect(q<HTMLButtonElement>("[data-testid=progress-report-pdf]")!.disabled).toBe(true);
    expect(q("[data-testid=progress-report-body]")).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("lista relatórios anteriores, abre um salvo para revisar só título/texto e gera o PDF", async () => {
    mocks.fetchReports.mockResolvedValue([savedReport()]);
    await render(
      createElement(StudentProgressSection, { studentId: "s1", studentName: "Ana Souza" }),
    );
    const item = q("[data-testid=progress-report-item]")!;
    expect(item.textContent).toContain("Relatório de novembro");
    await click(
      [...item.querySelectorAll("button")].find((b) => b.textContent === "progressReport.open")!,
    );

    expect(q<HTMLInputElement>("[data-testid=progress-report-start]")!.disabled).toBe(true);
    expect(q<HTMLInputElement>("[data-testid=progress-report-start]")!.value).toBe("2026-11-01");
    expect(q("[data-testid=progress-report-regenerate]")).toBeNull();
    expect(q<HTMLTextAreaElement>("[data-testid=progress-report-body]")!.value).toBe(
      "Texto revisado",
    );

    await setValue(
      q<HTMLTextAreaElement>("[data-testid=progress-report-body]")!,
      "Texto revisado de novo",
    );
    await click(q("[data-testid=progress-report-save]")!);
    expect(mocks.update).toHaveBeenCalledWith("t1", "P1", {
      title: "Relatório de novembro",
      body: "Texto revisado de novo",
    });
    expect(mocks.create).not.toHaveBeenCalled();

    await click(q("[data-testid=progress-report-pdf]")!);
    const model = mocks.pdf.mock.calls[0][0];
    expect(model.studentName).toBe("Ana Souza");
    expect(model.body).toBe("Texto revisado de novo");
    expect(model.lessonsText).toBe("5");
    // Médias vêm do resumo salvo; critério sem avaliação segue sem média.
    expect(model.criteria.find((c: any) => c.label === "progress.criteria.effort").value).toBe(4.5);
    expect(
      model.criteria.find((c: any) => c.label === "progress.criteria.content_mastery").value,
    ).toBeNull();
    expect(mocks.pdfSave).toHaveBeenCalledWith("relatorio-progresso-ana-souza-2026-11-30.pdf");
  });

  it("mostra o erro do banco ao salvar (ex.: regra das cinco aulas) sem fechar o gerador", async () => {
    mocks.create.mockRejectedValue({ code: "22023", message: "PROGRESS_REPORT_THRESHOLD (há 4)" });
    await render(
      createElement(StudentProgressSection, { studentId: "s1", studentName: "Ana Souza" }),
    );
    await click(q("[data-testid=progress-report-generate]")!);
    await click(q("[data-testid=progress-report-save]")!);
    expect(q("[data-testid=progress-report-error]")!.textContent).toBe(
      "progressReport.errors.threshold",
    );
    expect(q("[data-testid=progress-report-generator]")).not.toBeNull();
  });
});

describe("Mesmo gerador pelo card de Recursos e Modelos", () => {
  it("após escolher o aluno abre o mesmo gerador, escopado ao professor e ao aluno", async () => {
    await render(createElement(ProgressReportDialog, { open: true, onOpenChange: () => {} }));
    const trigger = q("[data-testid=progress-report-student]")!;
    await act(async () =>
      trigger.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }),
      ),
    );
    const option = [...document.querySelectorAll<HTMLElement>("[role=option]")].find((o) =>
      o.textContent?.startsWith("Ana Souza"),
    )!;
    await act(async () => {
      option.dispatchEvent(
        new PointerEvent("pointerup", { bubbles: true, button: 0, pointerType: "mouse" }),
      );
      option.click();
    });
    await flush();
    expect(mocks.fetchRecords).toHaveBeenCalledWith("t1", "s1");
    expect(mocks.fetchReports).toHaveBeenCalledWith("t1", "s1");
    await click(q("[data-testid=progress-report-generate]")!);
    expect(q("[data-testid=progress-report-generator]")).not.toBeNull();
    await click(q("[data-testid=progress-report-save]")!);
    expect(mocks.create).toHaveBeenCalledWith("t1", expect.objectContaining({ studentId: "s1" }));
  });
});
