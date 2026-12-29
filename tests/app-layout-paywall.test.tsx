// @vitest-environment happy-dom
import { act, createElement, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Router stub: the layout reads the pathname through useLocation({ select }).
const nav = { pathname: "/assinatura" };
const navigations: string[] = [];
vi.mock("@tanstack/react-router", async (orig) => ({
  ...(await orig<object>()),
  createFileRoute: () => (opts: object) => ({ options: opts }),
  Outlet: () => createElement("div", { "data-testid": "outlet" }, `page:${nav.pathname}`),
  Navigate: ({ to }: { to: string }) => { navigations.push(to); return createElement("div", { "data-testid": "navigate" }, to); },
  Link: ({ to, children, ...rest }: { to: string; children: unknown }) => createElement("a", { href: to, ...rest }, children as never),
  useLocation: ({ select }: { select: (l: { pathname: string }) => unknown }) => select({ pathname: nav.pathname }),
  useNavigate: () => () => {},
}));
// Every internal surface is a marker, so "not rendered" means "not in the DOM" (not hidden by CSS).
vi.mock("@/components/layout/AppTopNav", () => ({
  APP_CONTAINER: "container",
  AppTopNav: () => createElement("header", { "data-testid": "app-top-nav" }, "nav Gestão Negócio Recursos perfil notificações"),
}));
vi.mock("@/components/bloom/PlanUpgradeCelebration", () => ({ PlanUpgradeCelebration: () => null }));
vi.mock("@/components/bloom/billing/TrialWelcomeModal", () => ({ TrialWelcomeModal: () => null }));
vi.mock("@/hooks/use-scheduled-contract-activation", () => ({ useScheduledContractActivation: () => {} }));
vi.mock("@/components/legal/LegalAcceptanceGate", () => ({ useLegalAcceptanceGate: () => ({ state: "ok" }), LegalAcceptanceScreen: () => null }));
vi.mock("@/hooks/use-language", () => ({ useLanguage: () => ({ t: (k: string) => k, lang: "pt" }) }));
const signOut = vi.fn();
let profile: { onboarding_completed?: boolean; onboarding_status?: string } = { onboarding_completed: true };
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: { id: "t1" }, loading: false, error: null, profile, retryProfileSync: vi.fn(), signOut }),
}));
type Gate = { isPending: boolean; isError: boolean; data?: { gate: string; trialEndsAt: string | null }; refetch: () => void };
let gate: Gate;
vi.mock("@/hooks/use-access-gate", () => ({ useAccessGate: () => gate }));
// Role for the Community/Academy guard (super_admin keeps access; everyone else goes to the Overview).
let planState: { isSuperAdmin: boolean; isLoading: boolean; error: unknown } = { isSuperAdmin: false, isLoading: false, error: null };
vi.mock("@/hooks/use-plan", () => ({ usePlan: () => planState }));
import { Route } from "../src/routes/_app";

let root: Root | undefined;
beforeEach(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); document.body.innerHTML = ""; navigations.length = 0; signOut.mockReset(); profile = { onboarding_completed: true };
  planState = { isSuperAdmin: false, isLoading: false, error: null }; });
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = undefined; });

async function open(pathname: string, g: string | "pending" | "error") {
  nav.pathname = pathname;
  gate = g === "pending" ? { isPending: true, isError: false, refetch: vi.fn() }
    : g === "error" ? { isPending: false, isError: true, refetch: vi.fn() }
    : { isPending: false, isError: false, data: { gate: g, trialEndsAt: g === "trial" ? "2099-01-01T00:00:00Z" : null }, refetch: vi.fn() };
  const Layout = (Route as unknown as { options: { component: () => JSX.Element } }).options.component;
  if (root) await act(async () => root!.unmount());
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(createElement(Suspense, { fallback: null }, createElement(Layout))));
  for (let i = 0; i < 100 && !document.body.textContent; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  return document.body;
}
const has = (id: string) => document.querySelector(`[data-testid=${id}]`) !== null;

// What the database's my_access_gate returns for each account situation (it decides; the app only reads it).
const BLOCKED = {
  "conta nova sem assinatura": "subscription_required",
  "checkout aberto sem confirmação": "subscription_required",
  "trial vencido": "subscription_required",
  "assinatura cancelada sem acesso vigente": "subscription_required",
};
const ALLOWED = {
  "trial confirmado": "trial",
  "assinatura paga": "ok",
  "Pro manual": "ok",
  "conta antiga isenta": "ok",
};

describe("_app layout — accounts without paid access", () => {
  for (const [label, g] of Object.entries(BLOCKED)) {
    it(`${label}: /assinatura uses the standalone shell, header and menu are not mounted`, async () => {
      const b = await open("/assinatura", g);
      expect(has("subscription-only-shell")).toBe(true);
      expect(has("app-top-nav")).toBe(false);
      expect(b.textContent).not.toMatch(/Gestão|Negócio|Recursos|notificações/);
      expect(has("outlet")).toBe(true);
      // only the logo, manage account and sign-out are reachable (no hidden internal links)
      const hrefs = [...b.querySelectorAll("a")].map((a) => a.getAttribute("href"));
      expect(hrefs.sort()).toEqual(["/assinatura", "/assinatura/conta"]);
    });

    it(`${label}: direct links to modules and /profile redirect, also after a reload`, async () => {
      for (const path of ["/", "/students", "/calendar", "/finance", "/workspace", "/library", "/jogos", "/community", "/profile/public"]) {
        await open(path, g);
        expect(has("app-top-nav")).toBe(false);
        expect(has("outlet")).toBe(false);
      }
      await open("/profile", g);
      expect(navigations.at(-1)).toBe("/assinatura/conta");
      await open("/profile", g); // reload: same decision from the database gate
      expect(navigations.at(-1)).toBe("/assinatura/conta");
      await open("/students", g);
      expect(navigations.at(-1)).toBe("/assinatura");
    });
  }

  it("the restricted account area stays isolated (password, export, deletion) and sign-out works", async () => {
    const b = await open("/assinatura/conta", "subscription_required");
    expect(has("subscription-only-shell")).toBe(true);
    expect(has("app-top-nav")).toBe(false);
    expect(b.textContent).toContain("page:/assinatura/conta");
    const out = [...b.querySelectorAll("button")].find((x) => x.textContent === "billingAccount.signOut")!;
    await act(async () => out.click());
    expect(signOut).toHaveBeenCalled();
  });

  it("checkout return stays reachable, isolated", async () => {
    await open("/assinatura/retorno", "subscription_required");
    expect(has("subscription-only-shell")).toBe(true);
    expect(has("outlet")).toBe(true);
    expect(has("app-top-nav")).toBe(false);
  });

  it("never shows internal UI while the gate loads, and fails closed on read errors", async () => {
    await open("/assinatura", "pending");
    expect(has("app-top-nav")).toBe(false);
    expect(has("outlet")).toBe(false);
    await open("/assinatura", "error");
    expect(has("subscription-only-shell")).toBe(true);
    expect(has("app-top-nav")).toBe(false);
    await open("/students", "error");
    expect(has("app-top-nav")).toBe(false);
    expect(has("outlet")).toBe(false);
  });

  it("confirmed trial: no extra banner below the header (only the header pill shows the trial)", async () => {
    const b = await open("/", "trial");
    expect(has("app-top-nav")).toBe(true);
    expect(b.textContent).not.toMatch(/trialBanner|dia\(s\) restante/);
    expect([...b.querySelectorAll("a")].map((x) => x.getAttribute("href"))).not.toContain("/assinatura");
  });

  for (const [label, g] of Object.entries(ALLOWED)) {
    it(`${label}: full platform with header, profile and modules`, async () => {
      for (const path of ["/", "/profile", "/students", "/assinatura"]) {
        await open(path, g);
        expect(has("app-top-nav")).toBe(true);
        expect(has("subscription-only-shell")).toBe(false);
        expect(document.body.textContent).toContain(`page:${path}`);
      }
    });
  }
});

describe("_app layout — pending onboarding questionnaire", () => {
  for (const [label, g] of Object.entries(BLOCKED)) {
    it(`${label}: subscribes first (no questionnaire before the trial), also after a reload`, async () => {
      profile = { onboarding_completed: false, onboarding_status: "in_progress" };
      await open("/assinatura/retorno", g);
      expect(has("subscription-only-shell")).toBe(true);
      expect(document.body.textContent).toContain("page:/assinatura/retorno");
      expect(navigations).not.toContain("/onboarding");
      await open("/", g);
      expect(navigations.at(-1)).toBe("/assinatura");
      expect(navigations).not.toContain("/onboarding");
    });
  }

  for (const [label, g] of Object.entries(ALLOWED)) {
    it(`${label}: goes to the questionnaire (resumes where it stopped)`, async () => {
      profile = { onboarding_completed: false };
      await open("/assinatura/retorno", g);
      expect(navigations.at(-1)).toBe("/onboarding");
      expect(has("app-top-nav")).toBe(false);
    });
  }

  it("waits for the gate, and a gate read error keeps the previous route (questionnaire)", async () => {
    profile = { onboarding_completed: false };
    await open("/", "pending");
    expect(navigations).toEqual([]);
    expect(has("outlet")).toBe(false);
    await open("/", "error");
    expect(navigations.at(-1)).toBe("/onboarding");
  });

  it("completed or skipped questionnaires are never asked again", async () => {
    for (const p of [{ onboarding_completed: true }, { onboarding_completed: false, onboarding_status: "skipped" }]) {
      profile = p;
      navigations.length = 0;
      await open("/", "trial");
      expect(navigations).not.toContain("/onboarding");
      expect(has("app-top-nav")).toBe(true);
    }
  });
});

describe("_app layout — immersive game tab (/jogos/$gameId/jogar)", () => {
  it("allowed accounts see only the game page: no header, menu or modals", async () => {
    for (const g of ["ok", "trial"]) {
      await open("/jogos/abc/jogar", g);
      expect(has("outlet")).toBe(true);
      expect(has("app-top-nav")).toBe(false);
    }
  });
  it("still runs the subscription gate: blocked accounts are redirected, nothing renders while loading", async () => {
    await open("/jogos/abc/jogar", "subscription_required");
    expect(navigations).toContain("/assinatura");
    expect(has("outlet")).toBe(false);
    await open("/jogos/abc/jogar", "pending");
    expect(has("outlet")).toBe(false);
  });
  it("other game pages keep the platform shell", async () => {
    await open("/jogos/abc/editar", "ok");
    expect(has("app-top-nav")).toBe(true);
  });
});

describe("_app layout — free access invite opened before signing in", () => {
  afterEach(() => localStorage.clear());
  it("a pending invite goes to /convite before onboarding or the subscription page (no checkout)", async () => {
    localStorage.setItem("bloomInvite.pending", JSON.stringify({ token: "b".repeat(64), at: Date.now() }));
    profile = { onboarding_completed: false };
    await open("/", "subscription_required");
    expect(navigations).toEqual(["/convite"]);
    expect(has("app-top-nav")).toBe(false);
  });
  it("without a pending invite nothing changes", async () => {
    await open("/", "subscription_required");
    expect(navigations).not.toContain("/convite");
  });
});

describe("_app layout — Community and Bloom Academy temporarily closed", () => {
  const CLOSED = ["/community", "/community/contacts", "/academy", "/academy/course/c1", "/academy/lesson/l1", "/academy/video/v1"];
  it.each(CLOSED)("regular teacher opening %s by URL goes to the Overview, without rendering the page", async (path) => {
    await open(path, "ok");
    expect(navigations).toEqual(["/"]);
    expect(has("outlet")).toBe(false);
    expect(has("app-top-nav")).toBe(true); // the shell stays; only the page is replaced
  });
  it("trial teacher is redirected too", async () => {
    await open("/community", "trial");
    expect(navigations).toEqual(["/"]);
  });
  it.each(CLOSED)("super_admin keeps access to %s", async (path) => {
    planState = { isSuperAdmin: true, isLoading: false, error: null };
    await open(path, "ok");
    expect(navigations).toEqual([]);
    expect(document.querySelector("[data-testid=outlet]")!.textContent).toBe(`page:${path}`);
  });
  it("while the role loads nothing of the module renders; an unreadable role never opens it", async () => {
    planState = { isSuperAdmin: false, isLoading: true, error: null };
    await open("/academy", "ok");
    expect(has("outlet")).toBe(false);
    expect(navigations).toEqual([]);
    planState = { isSuperAdmin: false, isLoading: false, error: new Error("role read failed") };
    await open("/academy", "ok");
    expect(navigations).toEqual(["/"]);
    expect(has("outlet")).toBe(false);
  });
  it("other pages are untouched", async () => {
    for (const path of ["/", "/students", "/resources", "/jogos", "/finance", "/communityx"]) {
      await open(path, "ok");
      expect(navigations).toEqual([]);
      expect(has("outlet")).toBe(true);
    }
  });
});
