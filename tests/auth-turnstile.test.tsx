// @vitest-environment happy-dom
import { act, createElement, Suspense, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isCaptchaError,
  loadTurnstile,
  readTurnstileSiteKey,
  TURNSTILE_SCRIPT_URL,
  withCaptcha,
  type TurnstileRenderOptions,
} from "../src/lib/turnstile";

const m = vi.hoisted(() => ({
  signIn: vi.fn(),
  reset: vi.fn(),
  oauth: vi.fn(),
  resend: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  createFileRoute: () => (options: Record<string, unknown>) => ({ options, useSearch: () => ({}) }),
  useNavigate: () => vi.fn(),
}));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: null, loading: false, profile: null, error: null, setLocalUser: vi.fn(), signOut: vi.fn() }),
}));
vi.mock("@/hooks/use-language", async () => {
  const { t } = await import("../src/lib/i18n");
  return { useLanguage: () => ({ t: (k: string) => t(k, "pt"), lang: "pt" }) };
});
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: m.toastError, dismiss: vi.fn() } }));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: null }, error: null }),
      signInWithPassword: m.signIn,
      resetPasswordForEmail: m.reset,
      signInWithOAuth: m.oauth,
      resend: m.resend,
      updateUser: vi.fn(),
      verifyOtp: vi.fn(),
      exchangeCodeForSession: vi.fn(),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
  },
}));

describe("turnstile helpers", () => {
  it("reads only the public site key", () => {
    expect(readTurnstileSiteKey({ VITE_TURNSTILE_SITE_KEY: " 0x4AAA " })).toBe("0x4AAA");
    expect(readTurnstileSiteKey({})).toBeNull();
  });

  it("adds captchaToken only when there is one (sign-in, recovery and future sign-up options)", () => {
    expect(withCaptcha({ redirectTo: "/auth" }, "tok")).toEqual({ redirectTo: "/auth", captchaToken: "tok" });
    expect(withCaptcha({ emailRedirectTo: "/auth", data: { name: "A" } }, undefined)).toEqual({
      emailRedirectTo: "/auth",
      data: { name: "A" },
    });
  });

  it("recognises Supabase CAPTCHA rejections", () => {
    expect(isCaptchaError({ code: "captcha_failed", message: "x" })).toBe(true);
    expect(isCaptchaError({ message: "captcha protection: request disallowed (invalid-input-response)" })).toBe(true);
    expect(isCaptchaError({ code: "invalid_credentials", message: "Invalid login credentials" })).toBe(false);
  });
});

describe("loadTurnstile", () => {
  it("injects the official script once and lets a failed load be retried", async () => {
    delete window.turnstile;
    const injected: HTMLScriptElement[] = [];
    const append = vi.spyOn(document.head, "appendChild").mockImplementation((node) => {
      injected.push(node as HTMLScriptElement);
      return node;
    });
    const first = loadTurnstile();
    expect(injected).toHaveLength(1);
    expect(injected[0].src).toBe(TURNSTILE_SCRIPT_URL);
    expect(loadTurnstile()).toBe(first);
    injected[0].onerror!(new Event("error"));
    await expect(first).rejects.toThrow("turnstile_load_failed");
    const second = loadTurnstile();
    expect(injected).toHaveLength(2);
    window.turnstile = { render: vi.fn(), reset: vi.fn(), remove: vi.fn() };
    injected[1].onload!(new Event("load"));
    await expect(second).resolves.toBe(window.turnstile);
    append.mockRestore();
    delete window.turnstile;
  });
});

describe("AuthPage with Turnstile", () => {
  let host: HTMLDivElement;
  let root: Root;
  let widget: TurnstileRenderOptions | null;
  const api = {
    render: vi.fn((_el: HTMLElement, options: TurnstileRenderOptions) => {
      widget = options;
      return "w1";
    }),
    reset: vi.fn(),
    remove: vi.fn(),
  };

  const flush = async () => {
    for (let i = 0; i < 5; i++) await act(async () => await new Promise((r) => setTimeout(r, 0)));
  };

  async function render() {
    window.history.replaceState(null, "", "/auth");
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

  const type = (id: string, value: string) => {
    const input = host.querySelector<HTMLInputElement>(`#${id}`)!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const submit = async () => {
    await act(async () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    await flush();
  };
  const clickForgot = async () => {
    const forgot = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Esqueceu"))!;
    await act(async () => forgot.click());
    await flush();
  };
  const fillLogin = () => {
    type("email", "teacher@example.com");
    type("password", "Senha@123");
  };

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    widget = null;
    window.turnstile = api;
    api.render.mockClear();
    api.reset.mockClear();
    api.remove.mockClear();
    m.signIn.mockReset().mockResolvedValue({ data: { user: { id: "u" } }, error: null });
    m.reset.mockReset().mockResolvedValue({ error: null });
    m.oauth.mockReset().mockResolvedValue({ error: null });
    m.toastError.mockClear();
    sessionStorage.clear();
    vi.stubEnv("VITE_TURNSTILE_SITE_KEY", "0x4AAAAAAA-public-site-key");
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllEnvs();
    delete window.turnstile;
  });

  it("without a site key nothing is rendered and sign-in works as before", async () => {
    vi.stubEnv("VITE_TURNSTILE_SITE_KEY", "");
    await render();
    expect(host.querySelector('[data-testid="turnstile-widget"]')).toBeNull();
    expect(api.render).not.toHaveBeenCalled();
    fillLogin();
    await submit();
    expect(m.signIn).toHaveBeenCalledTimes(1);
    expect(m.signIn.mock.calls[0][0].options?.captchaToken).toBeUndefined();
  });

  it("renders a Managed widget, invisible unless interaction is needed", async () => {
    await render();
    expect(api.render).toHaveBeenCalledTimes(1);
    expect(widget).toMatchObject({
      sitekey: "0x4AAAAAAA-public-site-key",
      appearance: "interaction-only",
      "refresh-expired": "auto",
      language: "pt-br",
    });
  });

  it("sends the token with password sign-in and resets the single-use widget afterwards", async () => {
    await render();
    act(() => widget!.callback!("tok-1"));
    fillLogin();
    await submit();
    expect(m.signIn).toHaveBeenCalledWith({
      email: "teacher@example.com",
      password: "Senha@123",
      options: { captchaToken: "tok-1" },
    });
    expect(api.reset).toHaveBeenCalledWith("w1");
  });

  it("waits for the invisible challenge when the user submits before it finishes", async () => {
    await render();
    fillLogin();
    const pending = act(async () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    await flush();
    expect(m.signIn).not.toHaveBeenCalled();
    act(() => widget!.callback!("tok-late"));
    await pending;
    await flush();
    expect(m.signIn.mock.calls[0][0].options).toEqual({ captchaToken: "tok-late" });
  });

  it("an expired token is dropped and never sent", async () => {
    await render();
    act(() => widget!.callback!("tok-old"));
    act(() => widget!["expired-callback"]!());
    fillLogin();
    const pending = act(async () => host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    await flush();
    act(() => widget!.callback!("tok-new"));
    await pending;
    await flush();
    expect(m.signIn.mock.calls[0][0].options).toEqual({ captchaToken: "tok-new" });
  });

  it("sends the token with password recovery", async () => {
    await render();
    act(() => widget!.callback!("tok-reset"));
    type("email", " teacher@example.com ");
    await clickForgot();
    await submit();
    expect(m.reset).toHaveBeenCalledWith("teacher@example.com", {
      redirectTo: `${window.location.origin}/auth`,
      captchaToken: "tok-reset",
    });
  });

  it("recovery shows the login e-mail as fixed text: no input, no caret, not editable", async () => {
    await render();
    type("email", "teacher@example.com");
    await clickForgot();
    const shown = host.querySelector<HTMLElement>('[data-testid="reset-email"]')!;
    expect(shown.textContent).toBe("teacher@example.com");
    expect(shown.querySelector("input, textarea, [contenteditable]")).toBeNull();
    expect(shown.hasAttribute("tabindex")).toBe(false);
    expect(host.querySelector("#email")).toBeNull();
    expect(host.querySelector("input")).toBeNull(); // nothing to type into on this screen
    expect(host.querySelector("#password")).toBeNull();

    // Back to log in keeps the e-mail, editable again.
    const back = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Voltar"))!;
    await act(async () => back.click());
    await flush();
    expect(host.querySelector<HTMLInputElement>("#email")!.value).toBe("teacher@example.com");
    expect(host.querySelector<HTMLInputElement>("#email")!.readOnly).toBe(false);
  });

  it("forgot password without an e-mail stays on the login form with an inline error and focus", async () => {
    await render();
    await clickForgot();
    const { t } = await import("../src/lib/i18n");
    const field = host.querySelector<HTMLInputElement>("#email")!;
    expect(field).not.toBeNull();
    expect(host.querySelector("#password")).not.toBeNull(); // still the login form
    expect(host.querySelector('[data-testid="reset-email"]')).toBeNull();
    expect(host.querySelector("#email-error")!.textContent).toBe(t("forgotPassword.emailRequired", "pt"));
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(field.getAttribute("aria-describedby")).toBe("email-error");
    expect(document.activeElement).toBe(field);
    expect(m.reset).not.toHaveBeenCalled();

    // An invalid address is not accepted either.
    type("email", "teacher@");
    expect(host.querySelector("#email-error")).toBeNull(); // typing clears the error
    await clickForgot();
    expect(host.querySelector("#email-error")!.textContent).toBe(t("forgotPassword.invalidEmail", "pt"));

    // A valid e-mail moves on normally, keeping the address.
    type("email", "teacher@example.com");
    await clickForgot();
    expect(host.querySelector('[data-testid="reset-email"]')!.textContent).toBe("teacher@example.com");
  });

  it("recovery keeps the Supabase error messages", async () => {
    m.reset.mockResolvedValue({ error: { status: 429, message: "email rate limit exceeded" } });
    await render();
    act(() => widget!.callback!("tok-r"));
    type("email", "teacher@example.com");
    await clickForgot();
    await submit();
    const { t } = await import("../src/lib/i18n");
    expect(m.toastError).toHaveBeenCalledWith(t("auditUi.tooManyRequestsPleaseWaitBeforeTrying", "pt"));
    expect(api.reset).toHaveBeenCalled();
  });

  it("a CAPTCHA rejection shows a retry message (not a credentials error) and resets the widget", async () => {
    m.signIn.mockResolvedValue({ data: {}, error: { code: "captcha_failed", message: "captcha protection: request disallowed" } });
    await render();
    act(() => widget!.callback!("tok-bad"));
    fillLogin();
    await submit();
    const { t } = await import("../src/lib/i18n");
    expect(m.toastError).toHaveBeenCalledWith(t("authCaptcha.failed", "pt"));
    expect(api.reset).toHaveBeenCalled();
    expect(host.querySelector("#email")).not.toBeNull(); // still on the login form
  });

  it("a widget error offers a retry and never blocks the login locally", async () => {
    await render();
    const { t } = await import("../src/lib/i18n");
    act(() => void widget!["error-callback"]!("300010"));
    await flush();
    expect(host.textContent).toContain(t("authCaptcha.error", "pt"));
    const retry = [...host.querySelectorAll("button")].find((b) => b.textContent === t("authCaptcha.retry", "pt"))!;
    await act(async () => retry.click());
    await flush();
    expect(api.render).toHaveBeenCalledTimes(2);
    expect(host.textContent).not.toContain(t("authCaptcha.error", "pt"));

    // Still failing (e.g. script blocked): the login goes out without a token and Supabase decides.
    act(() => void widget!["error-callback"]!("300010"));
    await flush();
    fillLogin();
    await submit();
    expect(m.signIn).toHaveBeenCalledTimes(1);
    expect(m.signIn.mock.calls[0][0].options?.captchaToken).toBeUndefined();
  });

  it("Google sign-in does not use or wait for the CAPTCHA", async () => {
    await render();
    const google = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Google"))!;
    await act(async () => google.click());
    await flush();
    expect(m.oauth).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(m.oauth.mock.calls[0][0])).not.toContain("captcha");
  });
});
