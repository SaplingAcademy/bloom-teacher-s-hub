// @vitest-environment happy-dom
import { act, createElement, Suspense, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { detectPasswordLink, isExpiredLinkError } from "../src/lib/auth-link";

const m = vi.hoisted(() => ({
  search: {} as Record<string, string>,
  session: null as unknown,
  navigate: vi.fn(),
  signOut: vi.fn(async () => {}),
  updateUser: vi.fn(),
  signUp: vi.fn(),
  verifyOtp: vi.fn(),
  getUser: vi.fn(),
  resetPassword: vi.fn(),
}));

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  createFileRoute: () => (options: Record<string, unknown>) => ({ options, useSearch: () => m.search }),
  useNavigate: () => m.navigate,
}));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: null, loading: false, profile: null, error: null, setLocalUser: vi.fn(), signOut: m.signOut }),
}));
vi.mock("@/hooks/use-language", async () => {
  const { t } = await import("../src/lib/i18n");
  return { useLanguage: () => ({ t: (k: string) => t(k, "pt"), lang: "pt" }) };
});
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() } }));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: m.session }, error: null }),
      updateUser: m.updateUser,
      signUp: m.signUp,
      verifyOtp: m.verifyOtp,
      exchangeCodeForSession: vi.fn(),
      signInWithPassword: vi.fn(),
      resetPasswordForEmail: m.resetPassword,
      getUser: m.getUser,
      signInWithOAuth: vi.fn(),
      resend: vi.fn(),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
  },
}));

describe("detectPasswordLink", () => {
  it("recognises recovery and invite links in the hash or the query", () => {
    expect(detectPasswordLink("", "#access_token=x&type=recovery")).toEqual({ type: "recovery" });
    expect(detectPasswordLink("", "#access_token=x&type=invite")).toEqual({ type: "invite" });
    expect(detectPasswordLink("?token_hash=h&type=recovery", "")).toEqual({ type: "recovery" });
  });

  it("ignores sign-up confirmations, OAuth returns and plain URLs", () => {
    expect(detectPasswordLink("", "#access_token=x&type=signup")).toBeNull();
    expect(detectPasswordLink("?code=abc", "")).toBeNull();
    expect(detectPasswordLink("?mode=login", "")).toBeNull();
  });

  it("classifies expired links", () => {
    expect(isExpiredLinkError("otp_expired", "Email link is invalid or has expired")).toBe(true);
    expect(isExpiredLinkError("access_denied", "Something else")).toBe(false);
  });
});

describe("AuthPage password links", () => {
  let host: HTMLDivElement;
  let root: Root;

  const flush = async () => {
    for (let i = 0; i < 5; i++) await act(async () => await new Promise((r) => setTimeout(r, 0)));
  };

  async function renderAt(url: string, search: Record<string, string> = {}) {
    window.history.replaceState(null, "", url);
    m.search = search;
    vi.resetModules();
    const { Route } = await import("../src/routes/auth");
    const Page = (Route as unknown as { options: { component: ComponentType & { preload?: () => Promise<void> } } })
      .options.component;
    await Page.preload?.();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root.render(createElement(Suspense, { fallback: null }, createElement(Page))));
    await flush();
  }

  const text = () => host.textContent ?? "";
  const type = (id: string, value: string) => {
    const input = host.querySelector<HTMLInputElement>(`#${id}`)!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const click = async (label: string) => {
    const button = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(label))!;
    expect(button).toBeTruthy();
    await act(async () => button.click());
    await flush();
  };

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    m.session = { user: { email: "teacher@example.com" } };
    m.updateUser.mockReset().mockResolvedValue({ data: { user: { email: "teacher@example.com" } }, error: null });
    m.signUp.mockReset();
    m.verifyOtp.mockReset();
    m.getUser.mockReset().mockResolvedValue({ data: { user: null }, error: { name: "AuthSessionMissingError", message: "Auth session missing!" } });
    m.resetPassword.mockReset().mockResolvedValue({ error: null });
    m.signOut.mockClear();
    m.navigate.mockClear();
    sessionStorage.clear();
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("recovery link: validates, saves the new password, ends the link session and confirms", async () => {
    await renderAt("/auth#access_token=x&refresh_token=y&type=recovery");
    expect(text()).toContain("Defina sua nova senha");
    const submit = () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(host.querySelector<HTMLInputElement>("#password")!.disabled).toBe(false);

    type("password", "Nova@Senha1");
    type("confirmPassword", "Nova@Senha2");
    expect(submit().disabled).toBe(true);
    expect(text()).toContain("As senhas não coincidem");

    type("confirmPassword", "Nova@Senha1");
    expect(submit().disabled).toBe(false);
    await act(async () => submit().click());
    await flush();

    expect(m.updateUser).toHaveBeenCalledWith({ password: "Nova@Senha1" });
    expect(m.signOut).toHaveBeenCalledTimes(1);
    expect(m.signUp).not.toHaveBeenCalled();
    expect(text()).toContain("Senha definida com sucesso");

    await click("Ir para o login");
    expect(host.querySelector<HTMLInputElement>("#email")!.value).toBe("teacher@example.com");
  });

  it("invite link: sets a password without calling sign-up", async () => {
    await renderAt("/auth#access_token=x&refresh_token=y&type=invite");
    expect(text()).toContain("Você foi convidado para o Bloom");
    type("password", "Convite#2026");
    type("confirmPassword", "Convite#2026");
    await act(async () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    await flush();
    expect(m.updateUser).toHaveBeenCalledWith({ password: "Convite#2026" });
    expect(m.signUp).not.toHaveBeenCalled();
    expect(text()).toContain("Senha definida com sucesso");
  });

  it("token_hash recovery links are verified with their own type", async () => {
    m.verifyOtp.mockResolvedValue({ data: {}, error: null });
    await renderAt("/auth?token_hash=h&type=recovery", { token_hash: "h", type: "recovery" });
    expect(m.verifyOtp).toHaveBeenCalledWith({ token_hash: "h", type: "recovery" });
    expect(text()).toContain("Defina sua nova senha");
  });

  it("a link without a valid session shows the expired-link screen and offers a new link", async () => {
    m.session = null;
    await renderAt("/auth#type=recovery");
    expect(text()).toContain("Link inválido ou expirado");
    expect(m.updateUser).not.toHaveBeenCalled();
    await click("Solicitar novo link");
    // No trusted account e-mail: back to the login form, asking for the e-mail first.
    const { t } = await import("../src/lib/i18n");
    expect(text()).toContain(t("forgotPassword.enterEmailForNewLink", "pt"));
    expect(host.querySelector<HTMLInputElement>("#email")!.value).toBe("");
    expect(host.querySelector<HTMLInputElement>("#email")!.readOnly).toBe(false);
    expect(host.querySelector("#password")).not.toBeNull();
    expect(m.resetPassword).not.toHaveBeenCalled();
  });

  it("a new link reuses the e-mail of a session validated by Supabase, read-only", async () => {
    m.getUser.mockResolvedValue({ data: { user: { email: "teacher@example.com" } }, error: null });
    await renderAt(
      "/auth#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired",
    );
    await click("Solicitar novo link");
    expect(text()).toContain("Recuperar senha");
    const field = host.querySelector<HTMLInputElement>("#email")!;
    expect(field.value).toBe("teacher@example.com");
    expect(field.readOnly).toBe(true);
    await act(async () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    await flush();
    expect(m.resetPassword).toHaveBeenCalledWith("teacher@example.com", { redirectTo: `${window.location.origin}/auth` });
  });

  it("never takes the e-mail from URL parameters", async () => {
    await renderAt(
      "/auth?email=attacker%40evil.test#error=access_denied&error_code=otp_expired&email=attacker%40evil.test",
      { email: "attacker@evil.test" },
    );
    await click("Solicitar novo link");
    expect(host.querySelector<HTMLInputElement>("#email")!.value).toBe("");
    expect(text()).not.toContain("attacker@evil.test");
    expect(m.resetPassword).not.toHaveBeenCalled();
  });

  it("ignores an account e-mail that is not a valid address", async () => {
    m.getUser.mockResolvedValue({ data: { user: { email: "not-an-email" } }, error: null });
    await renderAt("/auth#error=access_denied&error_code=otp_expired");
    await click("Solicitar novo link");
    expect(host.querySelector<HTMLInputElement>("#email")!.value).toBe("");
    expect(host.querySelector<HTMLInputElement>("#email")!.readOnly).toBe(false);
  });

  it("an expired-link error redirect shows the link error screen", async () => {
    await renderAt(
      "/auth#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired",
    );
    expect(text()).toContain("Este link expirou ou já foi usado");
  });

  it("the create-account view stays closed (Closed Alpha), with no sign-up form", async () => {
    await renderAt("/auth?mode=signup", { mode: "signup" });
    const { t } = await import("../src/lib/i18n");
    expect(text()).toContain(t("auth.closedAlphaNotice", "pt"));
    expect(host.querySelector("#password")).toBeNull();
    expect(m.signUp).not.toHaveBeenCalled();
  });
});
