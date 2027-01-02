// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  rpc: vi.fn(),
  navigate: vi.fn(),
  signOut: vi.fn(),
  user: null as null | Record<string, unknown>,
  admin: true,
  gate: "subscription_required" as string,
}));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: m.rpc } }));
vi.mock("@/hooks/use-language", () => ({ useLanguage: () => ({ t: (key: string) => key, lang: "pt" }) }));
vi.mock("@/hooks/use-plan", () => ({ usePlan: () => ({ isSuperAdmin: m.admin }), PLAN_QUERY_KEY: (id: string) => ["plan", id] }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: m.user, loading: false, signOut: m.signOut }) }));
vi.mock("@/hooks/use-access-gate", () => ({ useAccessGate: () => ({ data: { gate: m.gate, trialEndsAt: null } }) }));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => m.navigate,
  Link: ({ children, to, search, ...rest }: { children: ReactNode; to: string; search?: Record<string, string> }) =>
    createElement("a", { ...rest, href: to + (search?.mode ? `?mode=${search.mode}` : "") }, children),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import {
  canSetInviteDuration,
  clearPendingInvite,
  inviteEndsAtForDuration,
  inviteErrorMarker,
  inviteLink,
  inviteTokenFromHash,
  keepsPendingInvite,
  parseActivationResult,
  parseMyTeacherInvite,
  peekPendingInvite,
  PENDING_INVITE_STORAGE_KEY,
  PENDING_INVITE_TTL_MS,
  rememberPendingInvite,
  showInviteEndedScreen,
} from "../src/lib/teacher-invites";
import { purgeBloomLocalData } from "../src/lib/user-storage";
import { inviteTranslations } from "../src/lib/i18n-invites";
import { TeacherInviteActivate } from "../src/components/bloom/TeacherInviteActivate";
import { InviteAccessGate } from "../src/components/bloom/billing/InviteAccessGate";
import { AdminTeacherInvites } from "../src/components/bloom/AdminTeacherInvites";

const TOKEN = "a".repeat(64);
const verified = { id: "u1", email: "ana@x.test", email_confirmed_at: "2026-12-01T00:00:00Z", app_metadata: { provider: "email" }, identities: [{ provider: "email" }] };
let root: Root | undefined;
const q = (sel: string) => document.querySelector(sel);
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

async function mount(node: ReactNode) {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => root!.render(createElement(QueryClientProvider, { client }, node)));
  await flush();
  await flush();
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = "";
  localStorage.clear();
  window.history.replaceState(null, "", "/convite");
  m.rpc.mockReset();
  m.navigate.mockReset();
  m.signOut.mockReset().mockResolvedValue(undefined);
  m.user = null;
  m.admin = true;
  m.gate = "subscription_required";
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
});

describe("regras puras do convite", () => {
  it("lê só códigos de 64 hex do fragmento", () => {
    expect(inviteTokenFromHash(`#convite=${TOKEN.toUpperCase()}`)).toBe(TOKEN);
    expect(inviteTokenFromHash("#convite=abc")).toBeNull();
    expect(inviteTokenFromHash("#convite=../../x")).toBeNull();
    expect(inviteLink("https://bloomtool.com.br/", TOKEN)).toBe(`https://bloomtool.com.br/convite#convite=${TOKEN}`);
  });

  it("código pendente vale 7 dias e sobrevive à limpeza de logout/troca de conta", () => {
    rememberPendingInvite(TOKEN, 1_000);
    expect(peekPendingInvite(1_000 + PENDING_INVITE_TTL_MS - 1)).toBe(TOKEN);
    purgeBloomLocalData();
    expect(localStorage.getItem(PENDING_INVITE_STORAGE_KEY)).not.toBeNull();
    expect(peekPendingInvite(1_000 + PENDING_INVITE_TTL_MS + 1)).toBeNull();
    expect(localStorage.getItem(PENDING_INVITE_STORAGE_KEY)).toBeNull();
    rememberPendingInvite("not-a-token");
    expect(peekPendingInvite()).toBeNull();
    rememberPendingInvite(TOKEN);
    clearPendingInvite();
    expect(peekPendingInvite()).toBeNull();
  });

  it("resultado da ativação: só ok + activated libera; códigos desconhecidos viram invalid", () => {
    expect(parseActivationResult({ ok: true, code: "activated", access_ends_at: "2027-01-30T00:00:00Z" }))
      .toEqual({ ok: true, code: "activated", accessEndsAt: "2027-01-30T00:00:00Z", invitedEmail: null });
    expect(parseActivationResult({ ok: true, code: "weird" }).ok).toBe(false);
    expect(parseActivationResult({ ok: false, code: "activated" }).code).toBe("invalid");
    expect(parseActivationResult(null).code).toBe("invalid");
    expect(keepsPendingInvite("email_mismatch")).toBe(true);
    expect(keepsPendingInvite("email_not_verified")).toBe(true);
    expect(keepsPendingInvite("already_used_invite")).toBe(false);
    expect(keepsPendingInvite("invalid")).toBe(false);
  });

  it("tela de fim do período só com convite encerrado E portão exigindo assinatura", () => {
    const expired = parseMyTeacherInvite([{ status: "expired", activated_at: "x", access_ends_at: "y", days_remaining: 0 }]);
    const revoked = parseMyTeacherInvite({ status: "revoked", activated_at: "x", access_ends_at: "y", days_remaining: 0 });
    const active = parseMyTeacherInvite({ status: "active", activated_at: "x", access_ends_at: "y", days_remaining: 3 });
    expect(showInviteEndedScreen(expired, "subscription_required")).toBe(true);
    expect(showInviteEndedScreen(revoked, "subscription_required")).toBe(true);
    // assinou depois do convite: nunca vê a tela
    expect(showInviteEndedScreen(expired, "ok")).toBe(false);
    expect(showInviteEndedScreen(active, "ok")).toBe(false);
    expect(showInviteEndedScreen(null, "subscription_required")).toBe(false);
    expect(parseMyTeacherInvite({ status: "bogus" })).toBeNull();
  });

  it("marcadores de erro reconhecidos sem depender do texto traduzido", () => {
    expect(inviteErrorMarker({ message: "INVITE_ALREADY_OPEN" })).toBe("INVITE_ALREADY_OPEN");
    expect(inviteErrorMarker({ message: "x", details: "ADMIN_ONLY" })).toBe("ADMIN_ONLY");
    expect(inviteErrorMarker(new Error("other"))).toBeNull();
  });

  it("textos em pt e en com as mesmas chaves", () => {
    const keys = (o: object, p = ""): string[] =>
      Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v, `${p}${k}.`) : [`${p}${k}`]));
    expect(keys(inviteTranslations.en).sort()).toEqual(keys(inviteTranslations.pt).sort());
    expect(inviteTranslations.pt.teacherInvites.ended.title).toBe("Seu período de acesso gratuito chegou ao fim.");
    expect(inviteTranslations.pt.teacherInvites.ended.subscribe).toBe("Assinar a Bloom");
  });
});

describe("/convite", () => {
  it("sem sessão: guarda o código, limpa o fragmento e oferece criar conta ou entrar (sem checkout)", async () => {
    window.history.replaceState(null, "", `/convite#convite=${TOKEN}`);
    await mount(createElement(TeacherInviteActivate));
    expect(window.location.hash).toBe("");
    expect(peekPendingInvite()).toBe(TOKEN);
    expect(q('[data-testid="invite-signup"]')?.getAttribute("href")).toBe("/auth?mode=signup");
    expect(q('[data-testid="invite-signin"]')?.getAttribute("href")).toBe("/auth");
    expect(document.body.innerHTML).not.toContain("assinatura");
    expect(m.rpc).not.toHaveBeenCalled();
  });

  it("e-mail não confirmado: não chama o banco", async () => {
    rememberPendingInvite(TOKEN);
    m.user = { ...verified, email_confirmed_at: null };
    await mount(createElement(TeacherInviteActivate));
    expect(document.body.textContent).toContain("teacherInvites.page.verifyEmail");
    expect(m.rpc).not.toHaveBeenCalled();
  });

  it("conta verificada: ativa uma vez, limpa o código e atualiza o portão/plano", async () => {
    rememberPendingInvite(TOKEN);
    m.user = verified;
    m.rpc.mockResolvedValue({ data: { ok: true, code: "activated", access_ends_at: "2027-01-30T12:00:00Z" }, error: null });
    await mount(createElement(TeacherInviteActivate));
    expect(m.rpc).toHaveBeenCalledTimes(1);
    expect(m.rpc).toHaveBeenCalledWith("teacher_invite_activate", { p_token: TOKEN });
    expect(q('[data-testid="invite-activated"]')).not.toBeNull();
    expect(peekPendingInvite()).toBeNull();
    const cont = [...document.querySelectorAll("button")].find((b) => b.textContent === "teacherInvites.page.continue")!;
    await act(async () => cont.click());
    expect(m.navigate).toHaveBeenCalledWith({ to: "/", replace: true });
  });

  it("outra conta: mostra o e-mail mascarado, mantém o código e permite trocar de conta", async () => {
    rememberPendingInvite(TOKEN);
    m.user = verified;
    m.rpc.mockResolvedValue({ data: { ok: false, code: "email_mismatch", invited_email: "b•••@•••.test" }, error: null });
    await mount(createElement(TeacherInviteActivate));
    expect(q('[data-testid="invite-refused"]')?.getAttribute("data-code")).toBe("email_mismatch");
    expect(peekPendingInvite()).toBe(TOKEN);
    const out = [...document.querySelectorAll("button")].find((b) => b.textContent === "teacherInvites.page.signOut")!;
    await act(async () => out.click());
    expect(m.signOut).toHaveBeenCalled();
  });

  it.each(["invalid", "already_used_invite", "subscription_conflict", "checkout_conflict", "link_expired", "revoked"])(
    "recusa %s: descarta o código e não leva ao checkout",
    async (code) => {
      rememberPendingInvite(TOKEN);
      m.user = verified;
      m.rpc.mockResolvedValue({ data: { ok: false, code }, error: null });
      await mount(createElement(TeacherInviteActivate));
      expect(q('[data-testid="invite-refused"]')?.getAttribute("data-code")).toBe(code);
      expect(peekPendingInvite()).toBeNull();
      expect(m.navigate).not.toHaveBeenCalledWith(expect.objectContaining({ to: "/assinatura" }));
    },
  );

  it("falha de rede: mantém o código para tentar de novo", async () => {
    rememberPendingInvite(TOKEN);
    m.user = verified;
    m.rpc.mockResolvedValue({ data: null, error: { message: "network" } });
    await mount(createElement(TeacherInviteActivate));
    expect(document.body.textContent).toContain("teacherInvites.page.error");
    expect(peekPendingInvite()).toBe(TOKEN);
  });

  it("conta de aluno: recusada sem chamar o banco", async () => {
    rememberPendingInvite(TOKEN);
    m.user = { ...verified, app_metadata: { bloom_account: "student" } };
    await mount(createElement(TeacherInviteActivate));
    expect(q('[data-testid="invite-refused"]')?.getAttribute("data-code")).toBe("not_teacher");
    expect(m.rpc).not.toHaveBeenCalled();
  });
});

describe("fim do período gratuito (/assinatura)", () => {
  const checkout = createElement("div", { "data-testid": "checkout" }, "checkout");

  it("convite vencido: mostra a tela de fim e só abre a compra com o clique", async () => {
    m.user = verified;
    m.rpc.mockResolvedValue({ data: [{ status: "expired", activated_at: "2026-11-01T00:00:00Z", access_ends_at: "2026-12-01T00:00:00Z", days_remaining: 0 }], error: null });
    await mount(createElement(InviteAccessGate, null, checkout));
    expect(m.rpc).toHaveBeenCalledWith("my_teacher_invite");
    expect(q('[data-testid="invite-ended"]')?.textContent).toContain("teacherInvites.ended.title");
    expect(q('[data-testid="checkout"]')).toBeNull();
    await act(async () => (q('[data-testid="invite-ended-subscribe"]') as HTMLButtonElement).click());
    expect(q('[data-testid="checkout"]')).not.toBeNull();
  });

  it("convite vencido mas assinatura paga ativa: segue direto para a página normal", async () => {
    m.user = verified;
    m.gate = "ok";
    m.rpc.mockResolvedValue({ data: [{ status: "expired", activated_at: "x", access_ends_at: "y", days_remaining: 0 }], error: null });
    await mount(createElement(InviteAccessGate, null, checkout));
    expect(q('[data-testid="invite-ended"]')).toBeNull();
    expect(q('[data-testid="checkout"]')).not.toBeNull();
  });

  it("convite ativo: aviso discreto e a assinatura continua opcional", async () => {
    m.user = verified;
    m.gate = "ok";
    m.rpc.mockResolvedValue({ data: [{ status: "active", activated_at: "x", access_ends_at: "2027-01-30T00:00:00Z", days_remaining: 30 }], error: null });
    await mount(createElement(InviteAccessGate, null, checkout));
    expect(q('[data-testid="invite-active-banner"]')).not.toBeNull();
    expect(q('[data-testid="checkout"]')).not.toBeNull();
  });

  it("migration ainda não aplicada: página de assinatura intacta", async () => {
    m.user = verified;
    m.rpc.mockResolvedValue({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
    await mount(createElement(InviteAccessGate, null, checkout));
    expect(q('[data-testid="invite-ended"]')).toBeNull();
    expect(q('[data-testid="checkout"]')).not.toBeNull();
  });
});

describe("Convites no painel admin", () => {
  const list = [
    { id: "i1", email: "ana@x.test", teacher_name: "Ana", duration_days: 30, status: "active", created_at: "2026-12-01T00:00:00Z", link_expires_at: "2026-12-31T00:00:00Z", activated_at: "2026-12-02T00:00:00Z", access_ends_at: "2027-01-01T00:00:00Z", days_remaining: 3, teacher_id: "u1", revoked_at: null, revoke_reason: null },
    { id: "i2", email: "bia@x.test", teacher_name: "Bia", duration_days: 30, status: "pending", created_at: "2026-12-01T00:00:00Z", link_expires_at: "2026-12-31T00:00:00Z", activated_at: null, access_ends_at: null, days_remaining: 30, teacher_id: null, revoked_at: null, revoke_reason: null },
  ];

  it("professor comum não vê a seção nem lista convites", async () => {
    m.admin = false;
    await mount(createElement(AdminTeacherInvites));
    expect(q('[data-testid="admin-invites"]')).toBeNull();
    expect(m.rpc).not.toHaveBeenCalled();
  });

  it("super_admin lista status, dias restantes e gera um link individual copiável", async () => {
    m.rpc.mockImplementation(async (fn: string) =>
      fn === "admin_list_teacher_invites"
        ? { data: list, error: null }
        : { data: { invite_id: "i3", token: TOKEN, link_expires_at: "2027-01-28T00:00:00Z" }, error: null });
    await mount(createElement(AdminTeacherInvites));
    const items = document.querySelectorAll('[data-testid="invite-list"] li');
    expect(items).toHaveLength(2);
    expect(items[0].getAttribute("data-status")).toBe("active");
    expect(items[0].textContent).toContain("teacherInvites.admin.daysLeft");
    expect((q("#invite-days") as HTMLInputElement).value).toBe("30");

    const setValue = (sel: string, value: string) => {
      const input = q(sel) as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(async () => { setValue("#invite-name", "Caio"); setValue("#invite-email", "caio@x.test"); });
    await act(async () => (q('[data-testid="invite-create"]') as HTMLButtonElement).click());
    await flush();
    expect(m.rpc).toHaveBeenCalledWith("admin_create_teacher_invite", { p_email: "caio@x.test", p_teacher_name: "Caio", p_duration_days: 30 });
    expect((q('[data-testid="invite-link"]') as HTMLInputElement).value).toBe(`${window.location.origin}/convite#convite=${TOKEN}`);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await act(async () => (q('[data-testid="invite-copy"]') as HTMLButtonElement).click());
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/convite#convite=${TOKEN}`);
  });

  it("valida o formulário antes de chamar o banco", async () => {
    m.rpc.mockResolvedValue({ data: [], error: null });
    await mount(createElement(AdminTeacherInvites));
    await act(async () => (q('[data-testid="invite-create"]') as HTMLButtonElement).click());
    expect(document.body.textContent).toContain("teacherInvites.admin.errors.INVITE_INVALID_NAME");
    expect(m.rpc).not.toHaveBeenCalledWith("admin_create_teacher_invite", expect.anything());
  });
});

describe("Convites: duração escolhida e alteração de duração", () => {
  const setValue = (sel: string, value: string) => {
    const input = q(sel) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const pending = { id: "p1", email: "bia@x.test", teacher_name: "Bia", duration_days: 30, status: "pending", created_at: "2026-12-01T00:00:00Z", link_expires_at: "2026-12-31T00:00:00Z", activated_at: null, access_ends_at: null, days_remaining: 30, teacher_id: null, revoked_at: null, revoke_reason: null };
  const active = { id: "a1", email: "ana@x.test", teacher_name: "Ana", duration_days: 30, status: "active", created_at: "2026-12-01T00:00:00Z", link_expires_at: "2026-12-31T00:00:00Z", activated_at: "2026-12-20T12:00:00Z", access_ends_at: "2027-01-19T12:00:00Z", days_remaining: 20, teacher_id: "u1", revoked_at: null, revoke_reason: null };
  const revoked = { ...pending, id: "r1", status: "revoked", revoked_at: "2026-12-05T00:00:00Z" };
  const deleted = { ...active, id: "x1", teacher_id: null };

  it.each([7, 15, 30, 60])("cria convite de %i dias: envia exatamente esse valor e mantém a escolha no campo", async (n) => {
    m.rpc.mockImplementation(async (fn: string) =>
      fn === "admin_list_teacher_invites" ? { data: [], error: null }
        : { data: { invite_id: "n1", token: TOKEN, link_expires_at: "2027-01-28T00:00:00Z" }, error: null });
    await mount(createElement(AdminTeacherInvites));
    expect((q("#invite-days") as HTMLInputElement).value).toBe("30"); // 30 only as the initial value
    await act(async () => { setValue("#invite-name", "Caio"); setValue("#invite-email", "caio@x.test"); setValue("#invite-days", String(n)); });
    await act(async () => (q('[data-testid="invite-create"]') as HTMLButtonElement).click());
    await flush();
    expect(m.rpc).toHaveBeenCalledWith("admin_create_teacher_invite", { p_email: "caio@x.test", p_teacher_name: "Caio", p_duration_days: n });
    expect(q('[data-testid="invite-issued-duration"]')).not.toBeNull(); // the link dialog confirms the days
    expect((q("#invite-days") as HTMLInputElement).value).toBe(String(n)); // never silently reset to 30
  });

  it("convite pendente: altera 30 → 15 definindo (não somando) a duração", async () => {
    m.rpc.mockImplementation(async (fn: string) => (fn === "admin_list_teacher_invites" ? { data: [pending], error: null } : { data: {}, error: null }));
    await mount(createElement(AdminTeacherInvites));
    await act(async () => (q('[data-testid="invite-set-duration"]') as HTMLButtonElement).click());
    expect((q("#invite-duration-days") as HTMLInputElement).value).toBe("30"); // starts at the current duration
    expect(document.body.textContent).toContain("teacherInvites.admin.setDurationPendingBody");
    await act(async () => setValue("#invite-duration-days", "15"));
    expect(q('[data-testid="invite-duration-preview"]')!.textContent).toContain("setDurationPreviewPending");
    await act(async () => (q('[data-testid="invite-duration-save"]') as HTMLButtonElement).click());
    await flush();
    expect(m.rpc).toHaveBeenCalledWith("admin_set_teacher_invite_duration", { p_invite_id: "p1", p_days: 15 });
    expect(m.rpc).not.toHaveBeenCalledWith("admin_extend_teacher_invite", expect.anything());
    expect(q("#invite-duration-days")).toBeNull(); // dialog closed after saving
    expect(m.rpc.mock.calls.filter(([fn]) => fn === "admin_list_teacher_invites").length).toBeGreaterThan(1); // list refreshed
  });

  it("convite ativo: a duração conta da ativação e mostra o novo vencimento; erro do banco aparece no diálogo", async () => {
    m.rpc.mockImplementation(async (fn: string) =>
      fn === "admin_list_teacher_invites" ? { data: [active], error: null }
        : { data: null, error: { message: "INVITE_DURATION_ALREADY_ENDED", code: "22023" } });
    await mount(createElement(AdminTeacherInvites));
    await act(async () => (q('[data-testid="invite-set-duration"]') as HTMLButtonElement).click());
    expect(document.body.textContent).toContain("teacherInvites.admin.setDurationActiveBody");
    await act(async () => setValue("#invite-duration-days", "5"));
    expect(q('[data-testid="invite-duration-preview"]')!.textContent).toContain("setDurationPreviewActive");
    await act(async () => (q('[data-testid="invite-duration-save"]') as HTMLButtonElement).click());
    await flush();
    expect(m.rpc).toHaveBeenCalledWith("admin_set_teacher_invite_duration", { p_invite_id: "a1", p_days: 5 });
    expect(document.body.textContent).toContain("teacherInvites.admin.errors.INVITE_DURATION_ALREADY_ENDED");
    expect(q("#invite-duration-days")).not.toBeNull(); // stays open with the error
    await act(async () => setValue("#invite-duration-days", "0"));
    expect((q('[data-testid="invite-duration-save"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it("revogado ou com a conta excluída: sem a opção de alterar a duração", async () => {
    m.rpc.mockImplementation(async (fn: string) => (fn === "admin_list_teacher_invites" ? { data: [revoked, deleted], error: null } : { data: {}, error: null }));
    await mount(createElement(AdminTeacherInvites));
    expect(document.querySelectorAll('[data-testid="invite-set-duration"]')).toHaveLength(0);
    expect(canSetInviteDuration(pending as never)).toBe(true);
    expect(canSetInviteDuration({ ...pending, status: "link_expired" } as never)).toBe(true);
    expect(canSetInviteDuration(active as never)).toBe(true);
    expect(canSetInviteDuration({ ...active, status: "expired" } as never)).toBe(true);
  });

  it("vencimento = ativação + exatamente N dias (7, 15, 30, 60), como o banco calcula", () => {
    const at = "2026-12-20T12:00:00.000Z";
    expect(inviteEndsAtForDuration(at, 7)!.toISOString()).toBe("2026-12-27T12:00:00.000Z");
    expect(inviteEndsAtForDuration(at, 15)!.toISOString()).toBe("2027-01-04T12:00:00.000Z");
    expect(inviteEndsAtForDuration(at, 30)!.toISOString()).toBe("2027-01-19T12:00:00.000Z");
    expect(inviteEndsAtForDuration(at, 60)!.toISOString()).toBe("2027-02-18T12:00:00.000Z");
    expect(inviteEndsAtForDuration(null, 15)).toBeNull();
  });

  it("textos novos existem em pt e en", () => {
    for (const lang of ["pt", "en"] as const) {
      const admin = (inviteTranslations[lang] as any).teacherInvites.admin;
      for (const key of ["setDuration", "setDurationTitle", "setDurationPendingBody", "setDurationActiveBody", "setDurationDays",
        "setDurationPreviewPending", "setDurationPreviewActive", "setDurationConfirm", "durationSaved", "issuedDuration"]) {
        expect(admin[key], `${lang}.${key}`).toBeTruthy();
      }
      expect(admin.errors.INVITE_DURATION_ALREADY_ENDED).toBeTruthy();
      expect(admin.errors.durationNotInstalled).toBeTruthy();
    }
  });
});
