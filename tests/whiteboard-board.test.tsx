// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardElement, ElementChange } from "../src/lib/whiteboard/types";
import { applyChanges } from "../src/lib/whiteboard/geometry";

const m = vi.hoisted(() => ({ elements: [] as BoardElement[], applied: [] as ElementChange[][], rerender: () => {} }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "teacher" }, session: { user: { id: "teacher" } }, loading: false }) }));
vi.mock("@/hooks/use-language", () => ({ useLanguage: () => ({ t: (key: string) => key, lang: "pt" }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), dismiss: vi.fn() } }));
// Real students are read through the existing teacher-scoped query.
vi.mock("@/hooks/use-students-query", () => ({ useStudentsQuery: () => ({
  students: [{ name: "Ana", status: "Active", type: "Private" }, { name: "Bruno", status: "Active", type: "Private" }, { name: "Turma", status: "Active", type: "Group" }, { name: "Saiu", status: "Inactive", type: "Private" }],
  isLoading: false,
}) }));
vi.mock("@/hooks/use-board-elements", () => ({ useBoardElements: () => ({
  elements: m.elements, mode: "remote", isLoading: false, error: null, saveState: "saved", refetch: vi.fn(),
  apply: (changes: ElementChange[]) => { m.applied.push(changes); m.elements = applyChanges(m.elements, changes); m.rerender(); },
}) }));
// Popovers render inline so their options can be clicked directly.
vi.mock("@/components/ui/popover", () => ({
  Popover: ({ children }: { children: ReactNode }) => createElement("div", null, children),
  PopoverTrigger: ({ children }: { children: ReactNode }) => createElement("div", null, children),
  PopoverContent: ({ children }: { children: ReactNode }) => createElement("div", null, children),
}));
import { Whiteboard } from "../src/components/bloom/whiteboard/Whiteboard";

let root: Root;
let props: Record<string, unknown> = {};
const render = (next: Record<string, unknown> = props) => { props = next; return act(async () => root.render(createElement(Whiteboard, { title: "Meu Mural", ...props } as never))); };
const click = (el: Element | null) => act(async () => (el as HTMLElement).click());
const byLabel = (label: string) => document.querySelector(`[aria-label="${label}"]`) as HTMLElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  m.elements = []; m.applied = [];
  m.rerender = () => { void render(); };
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => { await act(async () => root.unmount()); document.body.innerHTML = ""; props = {}; });

describe("Whiteboard", () => {
  it("shows the reference layout: tools, top actions, zoom controls", async () => {
    await render();
    for (const tool of ["select", "hand", "pen", "highlighter", "eraser", "shape", "arrow", "line", "connector", "text", "image", "laser"])
      expect(byLabel(`whiteboard.tools.${tool}`), tool).not.toBeNull();
    expect(document.body.textContent).toContain("whiteboard.templates");
    expect(document.body.textContent).toContain("whiteboard.dynamics");
    expect(document.body.textContent).toContain("whiteboard.present");
    expect(document.querySelector('[data-testid="board-zoom"]')!.textContent).toBe("100%");
  });

  it("compact (phone in landscape) keeps every tool and action, icon-only with labels", async () => {
    await render({ compact: true });
    expect(document.querySelector("[data-compact]")).not.toBeNull();
    for (const tool of ["select", "hand", "pen", "highlighter", "eraser", "shape", "arrow", "line", "connector", "text", "image", "laser"])
      expect(byLabel(`whiteboard.tools.${tool}`), tool).not.toBeNull();
    for (const label of ["whiteboard.templates", "whiteboard.dynamics", "whiteboard.present", "whiteboard.zoomIn", "whiteboard.undo"])
      expect(document.querySelector(`[aria-label="${label}"]`), label).not.toBeNull();
    expect(document.querySelector('[data-testid="whiteboard-toolbar"]')!.className).toContain("overflow-y-auto");
    // Widgets and templates still insert from the compact menus.
    await click(document.querySelector('[data-widget-option="timer"]'));
    await click(document.querySelector('[data-template="mindmap"]'));
    expect(m.elements.some((el) => el.kind === "widget")).toBe(true);
    expect(m.elements.length).toBeGreaterThan(1);
  });

  it("zooms in, out and back to 100%", async () => {
    await render();
    const zoom = () => document.querySelector('[data-testid="board-zoom"]')!.textContent;
    await click(byLabel("whiteboard.zoomIn"));
    expect(zoom()).toBe("125%");
    await click(byLabel("whiteboard.zoomOut"));
    await click(byLabel("whiteboard.zoomOut"));
    expect(zoom()).toBe("90%");
    await click(document.querySelector('[data-testid="board-zoom"]'));
    expect(zoom()).toBe("100%");
  });

  it("inserts every lesson widget and they work", async () => {
    await render();
    for (const kind of ["timer", "dice", "picker", "score"]) await click(document.querySelector(`[data-widget-option="${kind}"]`));
    expect(m.elements.filter((el) => el.kind === "widget")).toHaveLength(4);
    expect(document.querySelectorAll('[data-kind="widget"]')).toHaveLength(4);

    // Dice: rolling stores values from 1 to 6.
    vi.useFakeTimers();
    await click([...document.querySelectorAll("button")].find((b) => b.textContent === "whiteboard.widgets.roll")!);
    await act(async () => { vi.advanceTimersByTime(1500); });
    vi.useRealTimers();
    const dice = m.elements.find((el) => el.kind === "widget" && el.data.widget === "dice")!;
    const values = (dice.data as { state: { values: number[] } }).state.values;
    expect(values.every((v) => v >= 1 && v <= 6)).toBe(true);

    // Scoreboard: +1 point.
    await click(document.querySelector('[aria-label^="whiteboard.widgets.plusPoint"]'));
    const score = m.elements.find((el) => el.kind === "widget" && el.data.widget === "score")!;
    expect((score.data as { state: { teams: { score: number }[] } }).state.teams[0].score).toBe(1);

    // Timer starts.
    await click([...document.querySelectorAll("button")].find((b) => b.textContent?.includes("whiteboard.widgets.start"))!);
    const timer = m.elements.find((el) => el.kind === "widget" && el.data.widget === "timer")!;
    expect((timer.data as { state: { startedAt: number | null } }).state.startedAt).not.toBeNull();

    // Widget state changes never enter the undo history (only the 4 inserts do).
    expect((byLabel("whiteboard.undo") as HTMLButtonElement).disabled).toBe(false);
  });

  it("the student picker draws only active individual students", async () => {
    await render();
    await click(document.querySelector('[data-widget-option="picker"]'));
    vi.useFakeTimers();
    await click([...document.querySelectorAll("button")].find((b) => b.textContent === "whiteboard.widgets.pick")!);
    await act(async () => { vi.advanceTimersByTime(2000); });
    vi.useRealTimers();
    const picker = m.elements.find((el) => el.kind === "widget")!;
    const current = (picker.data as { state: { current: string } }).state.current;
    expect(["Ana", "Bruno"]).toContain(current);
  });

  it("inserts templates and undoes them in one step", async () => {
    await render();
    await click(document.querySelector('[data-template="mindmap"]'));
    const count = m.elements.length;
    expect(count).toBeGreaterThan(3);
    await click(byLabel("whiteboard.undo"));
    expect(m.elements).toHaveLength(0);
    await click(byLabel("whiteboard.redo"));
    expect(m.elements).toHaveLength(count);
  });

  it("draws a freehand stroke with the pen", async () => {
    await render();
    await click(byLabel("whiteboard.tools.pen"));
    const view = document.querySelector('[data-testid="whiteboard-viewport"]')!;
    const fire = (type: string, x: number, y: number) => view.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0, pointerId: 1 }));
    await act(async () => { fire("pointerdown", 100, 100); fire("pointermove", 150, 120); fire("pointermove", 200, 160); fire("pointerup", 200, 160); });
    expect(m.elements).toHaveLength(1);
    expect(m.elements[0].kind).toBe("stroke");
  });

  it("read-only boards hide editing tools but keep navigation", async () => {
    await render({ readOnly: true });
    expect(byLabel("whiteboard.tools.pen")).toBeNull();
    expect(byLabel("whiteboard.undo")).toBeNull();
    expect(byLabel("whiteboard.zoomIn")).not.toBeNull();
  });
});
