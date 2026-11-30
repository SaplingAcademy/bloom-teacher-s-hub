// @vitest-environment happy-dom
import { act, createElement, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", async (importOriginal) => ({ ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ to, children, ...rest }: { to: string; children?: React.ReactNode }) => createElement("a", { href: to, ...rest }, children) }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "t1" }, session: { user: { id: "t1" } }, loading: false }) }));
vi.mock("@/hooks/use-language", () => ({ useLanguage: () => ({ lang: "pt", t: (key: string) => key }) }));
vi.mock("@/hooks/use-library-access", () => ({ useLibraryAccess: () => ({ data: undefined, isLoading: false, isPending: false, isError: false, error: null, refetch: vi.fn(),
  fullAccess: false, isAdmin: false, level: () => "free", availability: () => "available", soonLocked: () => false }) }));
vi.mock("@/lib/library-content.functions", () => ({ accessLibraryResource: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }));
vi.mock("@/components/resources/ReceiptGenerator", () => ({ ReceiptGenerator: () => null }));
vi.mock("@/components/bloom/PremiumGate", () => ({ PremiumBenefitsDialog: () => null }));
import { Route } from "../src/routes/_app.resources";

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
let root: Root | undefined;
beforeEach(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); document.body.innerHTML = ""; });
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = undefined; });

describe("Recursos e Modelos page", () => {
  it("no longer shows Recursos Pedagógicos, Favoritos or Usados Recentemente; the other sections stay", async () => {
    const Page = Route.options.component as () => JSX.Element;
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root!.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Suspense, { fallback: null }, createElement(Page)))));
    for (let i = 0; i < 20 && !document.body.textContent; i++) await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    const text = document.body.textContent ?? "";
    expect(text).not.toContain("Recursos Pedagógicos");
    expect(text).not.toContain("Nivelamento, objetivos dos alunos, cronogramas e relatórios.");
    // Galeria de capas: one illustration per card (4 quick actions + 4 administrative resources).
    const arts = [...document.querySelectorAll("[data-resource-art]")].map((el) => el.getAttribute("data-resource-art"));
    expect(arts).toEqual(["contract", "placement", "report", "certificate", "contracts", "receipts", "communication", "policies"]);
    expect([...document.querySelectorAll("[data-quick-action]")].map((el) => el.querySelector("svg") !== null)).toEqual([true, true, true, true]);
    expect(text).toContain("Criar contrato →");
    expect(text).toContain("Abrir Nivelamento →");
    // Quick actions show only the title and the shortcut (no description line).
    for (const line of ["Criar contrato de prestação de aulas", "Iniciar teste de nivelamento", "Criar relatório de desempenho", "Emitir certificado de conclusão"]) {
      expect(text).not.toContain(line);
    }
    expect(text).toContain("Recursos Administrativos");
    expect(text).toContain("Ações Rápidas");
    expect(text).not.toContain("Favoritos");
    expect(text).not.toContain("Usados Recentemente");
    expect(text).not.toContain("Marque modelos como favoritos");
    expect(document.querySelector('[title="Favoritar"], [title="Desfavoritar"]')).toBeNull();
  });
});
