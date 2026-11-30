// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("@/hooks/use-language", () => ({ useLanguage: () => ({ t: (key: string) => key, lang: "pt" }) }));
vi.mock("@/lib/progress-records", async (original) => ({ ...(await original<object>()), saveProgressRecord: mocks.save }));
import { ProgressRecordDialog } from "../src/components/bloom/ProgressRecordDialog";

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as any;
let root: Root;
let host: HTMLDivElement;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const row = (criterion: string) => document.querySelector(`[data-testid="progress-row-${criterion}"]`)!;
const stars = (criterion: string) => Array.from(row(criterion).querySelectorAll<HTMLButtonElement>("button[aria-pressed]"));
const saveButton = () => Array.from(document.querySelectorAll("button")).find((b) => b.textContent === "progress.save")!;
const click = (el: HTMLElement) => act(() => { el.click(); });

function render(existing: any = null, onSaved = vi.fn()) {
  act(() => root.render(createElement(ProgressRecordDialog, {
    open: true, onOpenChange: () => {}, teacherId: "T1", eventId: "E1", studentId: "S1", studentName: "Ana", lessonDate: "2026-11-02", existing, onSaved,
  })));
  return onSaved;
}

beforeEach(() => { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); mocks.save.mockReset(); });
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ""; });

describe("ProgressRecordDialog", () => {
  it("abre sem nada preenchido, com legenda, e só permite salvar com ao menos um critério", async () => {
    render();
    expect(document.querySelector('[data-testid="progress-legend"]')).not.toBeNull();
    for (const c of ["pronunciation", "listening", "content_mastery", "english_communication", "task_completion", "effort"]) {
      expect(stars(c).some((b) => b.getAttribute("aria-pressed") === "true")).toBe(false);
    }
    expect(saveButton().disabled).toBe(true);
    await click(stars("effort")[3]);
    expect(stars("effort")[3].getAttribute("aria-pressed")).toBe("true");
    expect(saveButton().disabled).toBe(false);
  });

  it("clicar na mesma estrela desmarca; o botão de limpar também", async () => {
    render();
    await click(stars("listening")[2]);
    await click(stars("listening")[2]);
    expect(stars("listening").every((b) => b.getAttribute("aria-pressed") === "false")).toBe(true);
    expect(saveButton().disabled).toBe(true);
    await click(stars("listening")[4]);
    const clear = row("listening").querySelector<HTMLButtonElement>('button[aria-label^="progress.clearLabel"], button[title="progress.clear"]')!;
    await click(clear);
    expect(saveButton().disabled).toBe(true);
  });

  it("salva só os critérios marcados (demais null) e devolve o registro", async () => {
    mocks.save.mockImplementation(async (_t, _e, _s, draft) => ({ id: "R1", ...draft.ratings }));
    const onSaved = render();
    await click(stars("pronunciation")[4]);
    await click(saveButton());
    await settle();
    const [teacherId, eventId, studentId, draft] = mocks.save.mock.calls[0];
    expect([teacherId, eventId, studentId]).toEqual(["T1", "E1", "S1"]);
    expect(draft.ratings).toEqual({ pronunciation: 5, listening: null, content_mastery: null, english_communication: null, task_completion: null, effort: null });
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: "R1" }), true);
  });

  it("ao editar, mostra o que foi salvo e informa a edição", async () => {
    mocks.save.mockImplementation(async () => ({ id: "R9" }));
    const onSaved = render({ id: "R9", event_id: "E1", student_id: "S1", lesson_date: "2026-11-02", updated_at: "", pronunciation: 2, listening: null, content_mastery: null, english_communication: null, task_completion: null, effort: null, content_covered: "Past", notes: null });
    expect(stars("pronunciation")[1].getAttribute("aria-pressed")).toBe("true");
    expect((document.getElementById("progress-content") as HTMLTextAreaElement).value).toBe("Past");
    await click(saveButton());
    await settle();
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: "R9" }), false);
  });

  it("mostra a mensagem do erro do banco sem fechar", async () => {
    mocks.save.mockRejectedValue({ code: "22023", message: "PROGRESS_EVENT_CANCELLED" });
    render();
    await click(stars("effort")[0]);
    await click(saveButton());
    await settle();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("progress.errors.cancelled");
  });
});
