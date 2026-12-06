// @vitest-environment happy-dom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { User, Users, UserX } from "lucide-react";

vi.mock("@/hooks/use-language", async () => {
  const { t } = await import("../src/lib/i18n");
  return { useLanguage: () => ({ lang: "pt", t: (k: string, f?: string) => t(k, "pt", f) }) };
});

import { StudentsToolbar } from "../src/components/students/StudentsToolbar";

type Cat = "all_students" | "individual_students" | "classes" | "inactive";
const log = vi.hoisted(() => ({ search: [] as string[] }));

function Harness() {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<Cat>("all_students");
  const [level, setLevel] = useState("ALL");
  const [sort, setSort] = useState("active");
  return createElement(
    "div",
    null,
    createElement(StudentsToolbar<Cat>, {
      search,
      onSearchChange: (v: string) => {
        log.search.push(v);
        setSearch(v);
      },
      searchPlaceholder: "Buscar alunos ou grupos...",
      activeCategory: category,
      onCategoryChange: setCategory,
      categories: [
        { id: "all_students", label: "Todos os alunos", count: 5, icon: Users },
        { id: "individual_students", label: "Alunos individuais", count: 3, icon: User },
        { id: "classes", label: "Turmas & Duplas", count: 2, icon: Users },
        { id: "inactive", label: "Inativos", count: 1, icon: UserX },
      ],
      activeFilterCount: [level !== "ALL", sort !== "active"].filter(Boolean).length,
      onClearFilters: () => {
        setLevel("ALL");
        setSort("active");
      },
      filterFields: [
        {
          id: "level",
          label: "Nível",
          control: createElement(
            "button",
            { type: "button", "data-testid": "set-level", onClick: () => setLevel("B1") },
            level,
          ),
        },
        {
          id: "sort",
          label: "Ordenação",
          control: createElement(
            "button",
            { type: "button", "data-testid": "set-sort", onClick: () => setSort("alpha") },
            sort,
          ),
        },
      ],
    }),
    createElement("p", { "data-testid": "state" }, `${category}|${level}|${sort}`),
  );
}

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  log.search = [];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(createElement(Harness)));
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const q = <T extends Element>(sel: string) => document.querySelector<T>(sel);
const state = () => q("[data-testid=state]")!.textContent;
const filtersButton = () =>
  [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Filtros"))!;
const click = (el: Element) => act(() => (el as HTMLElement).click());
const isPopoverOpen = () => filtersButton().getAttribute("aria-expanded") === "true";

describe("StudentsToolbar", () => {
  it("renders search, the four categories and a single Filtros button in one bar, in this order", () => {
    const bar = container.firstElementChild!.firstElementChild!;
    const input = bar.querySelector("input")!;
    const tabs = [...bar.querySelectorAll('[role="tab"]')];
    expect(input.getAttribute("placeholder")).toBe("Buscar alunos ou grupos...");
    expect(tabs.map((t) => t.textContent)).toEqual([
      "Todos os alunos5",
      "Alunos individuais3",
      "Turmas & Duplas2",
      "Inativos1",
    ]);
    expect(input.compareDocumentPosition(tabs[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      tabs[3].compareDocumentPosition(filtersButton()) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // No old filter selects outside the popover.
    expect(container.querySelector("[data-testid=set-level]")).toBeNull();
  });

  it("selects a category and marks it", () => {
    const inactive = [...container.querySelectorAll('[role="tab"]')][3];
    click(inactive);
    expect(state()).toBe("inactive|ALL|active");
    expect(inactive.getAttribute("aria-selected")).toBe("true");
  });

  it("forwards search typing to the page state", () => {
    const input = container.querySelector("input")!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "ana");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(log.search.at(-1)).toBe("ana");
  });

  it("opens the popover with the fields, shows the indicator, keeps selections when reopened and clears all", () => {
    expect(q("[data-testid=students-filters-indicator]")).toBeNull();
    click(filtersButton());
    expect(isPopoverOpen()).toBe(true);
    const labels = [...document.querySelectorAll("[role=dialog] p")].map((p) => p.textContent);
    expect(labels).toEqual(["Nível", "Ordenação"]);
    const clear = [...document.querySelectorAll("[role=dialog] button")].find(
      (b) => b.textContent === "Limpar filtros",
    )!;
    expect((clear as HTMLButtonElement).disabled).toBe(true);
    click(q("[data-testid=set-level]")!);
    click(q("[data-testid=set-sort]")!);
    expect(state()).toBe("all_students|B1|alpha");
    expect(q("[data-testid=students-filters-indicator]")!.textContent).toBe("2");

    act(() =>
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );
    expect(isPopoverOpen()).toBe(false);
    click(filtersButton());
    expect(q("[data-testid=set-level]")!.textContent).toBe("B1");

    click(
      [...document.querySelectorAll("[role=dialog] button")].find(
        (b) => b.textContent === "Limpar filtros",
      )!,
    );
    expect(state()).toBe("all_students|ALL|active");
    expect(q("[data-testid=students-filters-indicator]")).toBeNull();
  });
});
