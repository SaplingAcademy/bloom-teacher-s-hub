// @vitest-environment happy-dom
/* eslint-disable @typescript-eslint/no-explicit-any -- loose test doubles */
import { act, createElement, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchRecords: vi.fn(),
  fetchLessons: vi.fn(),
  save: vi.fn(),
  soon: true,
  realText: false,
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ to, search, children, ...rest }: any) =>
    createElement("a", { href: `${to}?${new URLSearchParams(search ?? {})}`, ...rest }, children),
}));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: { id: "t1" }, session: { user: { id: "t1" } }, loading: false }),
}));
vi.mock("@/hooks/use-language", async () => {
  const i18n = await vi.importActual<typeof import("@/lib/i18n")>("@/lib/i18n");
  return {
    useLanguage: () => ({
      lang: "pt",
      t: (key: string) => (mocks.realText ? i18n.t(key, "pt") : key),
    }),
  };
});
vi.mock("@/hooks/use-students-query", () => ({
  useStudentsQuery: () => ({
    students: [
      { id: "s2", name: "Zeca Lima", status: "Inactive" },
      { id: "s1", name: "Ana Souza", status: "Active" },
    ],
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
}));
vi.mock("@/lib/progress-records", async (original) => ({
  ...(await original<object>()),
  fetchProgressForStudent: mocks.fetchRecords,
  fetchStudentEvaluableLessons: mocks.fetchLessons,
  saveProgressRecord: mocks.save,
}));
vi.mock("@/lib/progress-report", async (original) => ({
  ...(await original<object>()),
  fetchProgressReports: async () => [],
}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
// Resources page dependencies (the dialog itself is real in the first suite).
vi.mock("@/hooks/use-library-access", () => ({
  useLibraryAccess: () => ({
    data: undefined,
    isLoading: false,
    isPending: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
    fullAccess: false,
    isAdmin: false,
    level: () => "free",
    availability: () => (mocks.soon ? "soon" : "available"),
    soonLocked: () => mocks.soon,
  }),
}));
vi.mock("@/lib/library-content.functions", () => ({ accessLibraryResource: vi.fn() }));
vi.mock("@/lib/supabase", () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: null } }) } },
}));
vi.mock("@/components/resources/ReceiptGenerator", () => ({ ReceiptGenerator: () => null }));
vi.mock("@/components/bloom/PremiumGate", () => ({ PremiumBenefitsDialog: () => null }));

import { ProgressReportDialog } from "../src/components/resources/ProgressReportDialog";
import { Route } from "../src/routes/_app.resources";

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
const buttonByText = (text: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text)!;
async function chooseOption(trigger: HTMLElement, label: string) {
  await act(async () => {
    trigger.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }),
    );
  });
  const option = [...document.querySelectorAll<HTMLElement>("[role=option]")].find((o) =>
    o.textContent?.startsWith(label),
  )!;
  await act(async () => {
    option.dispatchEvent(
      new PointerEvent("pointerup", { bubbles: true, button: 0, pointerType: "mouse" }),
    );
    option.click();
  });
  await flush();
}
const render = async (node: any) => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root!.render(
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(Suspense, { fallback: null }, node),
      ),
    ),
  );
  await flush();
};

const existing = {
  id: "R1",
  event_id: "E1",
  student_id: "s1",
  lesson_date: "2026-11-02",
  updated_at: "",
  pronunciation: 4,
  listening: null,
  content_mastery: null,
  english_communication: null,
  task_completion: null,
  effort: null,
  content_covered: "Past simple",
  notes: null,
};

const olderRecords = [1, 2, 3, 4].map((n) => ({
  ...existing,
  id: `RO${n}`,
  event_id: `EO${n}`,
  lesson_date: `2026-10-0${n}`,
  content_covered: null,
}));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = "";
  mocks.soon = true;
  mocks.realText = false;
  // Já com o mínimo de 5 lições avaliadas: o módulo completo aparece no modal.
  mocks.fetchRecords.mockReset().mockResolvedValue([existing, ...olderRecords]);
  mocks.fetchLessons.mockReset().mockResolvedValue([
    { event_id: "E2", date: "2026-11-09", class_id: null },
    { event_id: "E1", date: "2026-11-02", class_id: null },
  ]);
  mocks.save
    .mockReset()
    .mockImplementation(async (_t: string, eventId: string, studentId: string, draft: any) => ({
      ...existing,
      id: eventId === "E1" ? "R1" : "R2",
      event_id: eventId,
      student_id: studentId,
      lesson_date: eventId === "E1" ? "2026-11-02" : "2026-11-09",
      ...draft.ratings,
    }));
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
});

describe("Novo Relatório de Progresso: reaproveita o módulo de Progresso", () => {
  it("lista os alunos do professor, abre o módulo existente e consulta só os registros dele", async () => {
    await render(createElement(ProgressReportDialog, { open: true, onOpenChange: () => {} }));
    expect(q("[data-testid=student-progress]")).toBeNull();
    await chooseOption(q("[data-testid=progress-report-student]")!, "Ana Souza");
    expect(q("[data-testid=student-progress]")).not.toBeNull();
    expect(mocks.fetchRecords).toHaveBeenCalledWith("t1", "s1");
    expect(document.querySelectorAll("[data-testid=progress-record]")).toHaveLength(5);
    expect(document.body.textContent).toContain("Past simple");
    expect(
      q<HTMLAnchorElement>("[data-testid=progress-report-open-profile]")!.getAttribute("href"),
    ).toBe("/students?studentId=s1&tab=Progress");
  });

  it("cria uma avaliação para uma aula realizada e edita a existente pelo mesmo fluxo", async () => {
    await render(createElement(ProgressReportDialog, { open: true, onOpenChange: () => {} }));
    await chooseOption(q("[data-testid=progress-report-student]")!, "Ana Souza");

    await chooseOption(q("[data-testid=progress-lesson-picker]")!, "progress.lessonOption");
    const effort = [
      ...q("[data-testid=progress-row-effort]")!.querySelectorAll<HTMLButtonElement>(
        "button[aria-pressed]",
      ),
    ];
    await act(async () => effort[3].click());
    await act(async () => buttonByText("progress.save").click());
    await flush();
    expect(mocks.save).toHaveBeenCalledWith(
      "t1",
      "E2",
      "s1",
      expect.objectContaining({ ratings: expect.objectContaining({ effort: 4 }) }),
    );
    expect(document.querySelectorAll("[data-testid=progress-record]")).toHaveLength(6);

    await act(async () =>
      [...document.querySelectorAll("button")]
        .filter((b) => b.textContent?.includes("progress.edit"))[1]
        .click(),
    );
    await flush();
    const pron = [
      ...q("[data-testid=progress-row-pronunciation]")!.querySelectorAll<HTMLButtonElement>(
        "button[aria-pressed]",
      ),
    ];
    expect(pron[3].getAttribute("aria-pressed")).toBe("true"); // shows what was saved
    await act(async () => pron[1].click());
    await act(async () => buttonByText("progress.save").click());
    await flush();
    expect(mocks.save).toHaveBeenLastCalledWith(
      "t1",
      "E1",
      "s1",
      expect.objectContaining({ ratings: expect.objectContaining({ pronunciation: 2 }) }),
    );
    expect(document.querySelectorAll("[data-testid=progress-record]")).toHaveLength(6);
  });
});

const rated = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    ...existing,
    id: `R${i}`,
    event_id: `E${i}`,
    lesson_date: `2026-11-0${i + 1}`,
  }));
async function openFor(name = "Ana Souza") {
  await render(createElement(ProgressReportDialog, { open: true, onOpenChange: () => {} }));
  await chooseOption(q("[data-testid=progress-report-student]")!, name);
}

describe("Orientação quando o aluno ainda não tem 5 avaliações", () => {
  it("o topo mostra só o título, sem o texto descritivo", async () => {
    await render(createElement(ProgressReportDialog, { open: true, onOpenChange: () => {} }));
    const dialog = q("[role=dialog]")!;
    expect(dialog.textContent).toContain("progressLauncher.title");
    expect(dialog.textContent).not.toContain("progressLauncher.description");
    expect(dialog.getAttribute("aria-describedby")).toBeNull();
  });

  it("com menos de 5 lições avaliadas mostra só o seletor, o card guiado e o CTA do perfil", async () => {
    mocks.realText = true;
    mocks.fetchRecords.mockResolvedValue([]);
    await openFor("Ana Souza");
    const box = q("[data-testid=progress-report-needs-evaluations]")!;
    expect(box).not.toBeNull();
    expect(box.querySelector("h3")!.textContent).toBe(
      "Ana ainda não tem 5 lições avaliadas para gerar o relatório de progresso.",
    );
    expect(q("[data-testid=progress-report-needs-count]")!.textContent).toBe("0 de 5 concluídas");
    expect(box.textContent).toContain("Vamos resolver isso:");
    const links = document.querySelectorAll("[data-testid=progress-report-open-profile]");
    expect(links).toHaveLength(1); // CTA único dentro do card
    expect(box.contains(links[0])).toBe(true);
    expect(links[0].getAttribute("href")).toBe("/students?studentId=s1&tab=Progress");
    expect(links[0].textContent).toContain("Abrir no perfil do aluno");
    // Seletor e voltar continuam; o módulo de Progresso e textos extras somem.
    expect(q("[data-testid=progress-report-student]")).not.toBeNull();
    expect(buttonByText("Voltar para Recursos e Modelos")).toBeTruthy();
    expect(q("[data-testid=student-progress]")).toBeNull();
    expect(q("[data-testid=progress-report-generate]")).toBeNull();
    expect(q("[data-testid=progress-lesson-picker]")).toBeNull();
    expect(document.querySelectorAll("[data-testid=progress-record]")).toHaveLength(0);
    expect(document.body.textContent).not.toContain("Os registros ficam no perfil do aluno");
  });

  it("conta as lições já avaliadas no card", async () => {
    mocks.realText = true;
    mocks.fetchRecords.mockResolvedValue(rated(4));
    await openFor();
    expect(q("[data-testid=progress-report-needs-count]")!.textContent).toBe("4 de 5 concluídas");
    expect(q("[data-testid=student-progress]")).toBeNull();
  });

  it("aluno com 5 ou mais avaliações segue o fluxo normal, sem o aviso", async () => {
    mocks.fetchRecords.mockResolvedValue(rated(5));
    await openFor();
    expect(q("[data-testid=progress-report-needs-evaluations]")).toBeNull();
    const link = q("[data-testid=progress-report-open-profile]")!;
    expect(link.getAttribute("href")).toBe("/students?studentId=s1&tab=Progress");
    expect(q("[data-testid=progress-report-generate]")).not.toBeNull();
    expect(q("[data-testid=student-progress]")).not.toBeNull();
  });
});

describe("Card em Recursos e Modelos", () => {
  it("abre o relatório sem o SOON do modelo de texto; os demais cards mantêm o comportamento", async () => {
    const Page = Route.options.component as () => JSX.Element;
    await render(createElement(Page));
    for (let i = 0; i < 20 && !q("[data-testid=resources-progress-report]"); i++) await flush();
    const card = q<HTMLButtonElement>("[data-testid=resources-progress-report]")!;
    expect(card.textContent).toContain("Novo Relatório de Progresso");
    expect(card.querySelector("[data-testid=library-soon-badge]")).toBeNull();
    // The certificate quick action is still governed by the library classification.
    expect(document.querySelectorAll("[data-testid=library-soon-badge]").length).toBeGreaterThan(0);

    await act(async () => card.click());
    await flush();
    expect(q("[role=dialog]")!.textContent).toContain("progressLauncher.title");
    await act(async () => buttonByText("progressLauncher.back").click());
    await flush();
    expect(q("[role=dialog]")).toBeNull();
  });
});
