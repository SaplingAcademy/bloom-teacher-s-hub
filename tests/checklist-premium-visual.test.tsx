// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const now = new Date().toISOString();
const items = [
  { id: "1", title: "Revisar plano de aula da Ana", completed: false, deadline_type: "none", due_date: null },
  { id: "2", title: "Corrigir redações", completed: true, deadline_type: "none", due_date: null },
].map((i) => ({ ...i, teacher_id: "t", created_at: now, updated_at: now }));
vi.mock("@/hooks/use-teacher-checklist", () => ({ useTeacherChecklist: () => ({ items, isLoading: false, error: null, isFetching: false, pending: false, isItemPending: () => false, execute: vi.fn(), refetch: vi.fn() }) }));
vi.mock("embla-carousel-react", () => ({ default: () => [() => {}, undefined] }));
vi.mock("@/hooks/use-language", async () => {
  const { t } = await import("@/lib/i18n");
  return { useLanguage: () => ({ lang: "pt", t: (k: string) => t(k, "pt") }) };
});
import { ChecklistCard } from "@/components/bloom/ChecklistCard";

let root: Root; let host: HTMLDivElement;
const render = async (props: Parameters<typeof ChecklistCard>[0]) => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  await act(async () => root.render(createElement(ChecklistCard, props)));
  if (process.env.CHECKLIST_DUMP) (await import("node:fs")).writeFileSync(process.env.CHECKLIST_DUMP, host.innerHTML);
  return host.querySelector("section")!;
};
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it("compact Today card uses the Premium look with the same content and controls", async () => {
  const card = await render({ onExpand: () => {} });
  expect(card.classList).toContain("checklist-premium");
  expect(card.querySelector("header")!.classList).toContain("checklist-premium-header");
  expect(card.querySelector("header h2")!.className).toContain("text-white");
  expect(card.querySelector(".checklist-premium-pill")!.textContent).toBe("1 pendente");
  expect(card.querySelector(".checklist-premium-body input")).toBeTruthy();
  expect(card.querySelector('[data-testid="expand-panel"]')).toBeTruthy();
  expect(card.textContent).toContain("Revisar plano de aula da Ana");
});

it("expanded modal keeps its previous look", async () => {
  const card = await render({ expanded: true });
  expect(card.className).not.toContain("checklist-premium");
  expect(card.querySelector(".checklist-premium-header, .checklist-premium-body, .checklist-premium-pill")).toBeNull();
  expect(card.querySelector("header h2")!.className).toContain("text-primary");
});
