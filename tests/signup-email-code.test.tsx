// @vitest-environment happy-dom
import { act, createElement, Suspense, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  classifySignupCodeError,
  needsEmailVerification,
  normalizeSignupCode,
  SIGNUP_CODE_SENT_AT_KEY,
} from "../src/lib/email-otp";
import { LEGAL_PRIVACY_VERSION, LEGAL_TERMS_VERSION } from "../src/lib/legal-documents";
import { uiTranslations } from "../src/lib/i18n-ui";

const m = vi.hoisted(() => ({
  signUp: vi.fn(),
  resend: vi.fn(),
  verifyOtp: vi.fn(),
  settings: vi.fn(),
  navigate: vi.fn(),
  signOut: vi.fn(),
  user: null as null | Record<string, unknown>,
  search: { mode: "signup" } as Record<string, string>,
}));

vi.mock("@/lib/legal/status", () => ({ LEGAL_DOCUMENTS_APPROVED: true }));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  createFileRoute: () => (options: Record<string, unknown>) => ({
    options,
    useSearch: () => m.search,
  }),
  useNavigate: () => m.navigate,
}));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({
    user: m.user,
    loading: false,
    profile: null,
    error: null,
    setLocalUser: vi.fn(),
    signOut: m.signOut,
  }),
}));
vi.mock("@/hooks/use-language", async () => {
  const { t } = await import("../src/lib/i18n");
  return { useLanguage: () => ({ t: (k: string) => t(k, "pt"), lang: "pt" }) };
});
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() } }));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({ select: () => ({ maybeSingle: m.settings }) }),
    auth: {
      getSession: async () => ({ data: { session: null }, error: null }),
      signUp: m.signUp,
      signInWithPassword: vi.fn(),
      resetPasswordForEmail: vi.fn(),
      signInWithOAuth: vi.fn(),
      resend: m.resend,
      updateUser: vi.fn(),
      verifyOtp: m.verifyOtp,
      exchangeCodeForSession: vi.fn(),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
  },
}));

const pt = (uiTranslations.pt as unknown as { emailCode: Record<string, any> }).emailCode;
const EMAIL = "new.teacher@example.com";
const otpExpired = { status: 403, code: "otp_expired", message: "Token has expired or is invalid" };

describe("e-mail code rules", () => {
  it("keeps only digits, up to six", () => {
    expect(normalizeSignupCode(" 12-34 56 78")).toBe("123456");
    expect(normalizeSignupCode("abc")).toBe("");
  });

  it("tells an incorrect code from an expired one by the time since the last send", () => {
    const now = Date.parse("2026-12-16T12:00:00Z");
    expect(classifySignupCodeError(otpExpired, { sentAt: now - 60_000, now, online: true })).toBe(
      "incorrect",
    );
    expect(
      classifySignupCodeError(otpExpired, { sentAt: now - 2 * 3600_000, now, online: true }),
    ).toBe("expired");
    expect(classifySignupCodeError(otpExpired, { sentAt: null, now, online: true })).toBe(
      "incorrect",
    );
    expect(
      classifySignupCodeError({ status: 429, message: "x" }, { sentAt: null, now, online: true }),
    ).toBe("rate_limited");
    expect(classifySignupCodeError(otpExpired, { sentAt: null, now, online: false })).toBe(
      "network",
    );
  });

  it("only unconfirmed e-mail/password accounts need the code (Google, students, confirmed pass)", () => {
    const base = { id: "u", email: EMAIL };
    expect(needsEmailVerification(null)).toBe(false);
    expect(
      needsEmailVerification({ ...base, app_metadata: { provider: "email", providers: ["email"] } } as never),
    ).toBe(true);
    expect(
      needsEmailVerification({
        ...base,
        email_confirmed_at: "2026-01-01T00:00:00Z",
        app_metadata: { provider: "email", providers: ["email"] },
      } as never),
    ).toBe(false);
    expect(
      needsEmailVerification({ ...base, app_metadata: { provider: "google", providers: ["google"] } } as never),
    ).toBe(false);
    expect(
      needsEmailVerification({
        ...base,
        app_metadata: { provider: "email", providers: ["email"], bloom_account: "student" },
      } as never),
    ).toBe(false);
  });

  it("every emailCode key exists in pt and en", () => {
    const en = (uiTranslations.en as unknown as { emailCode: Record<string, any> }).emailCode;
    expect(Object.keys(pt).sort()).toEqual(Object.keys(en).sort());
    expect(Object.keys(pt.errors).sort()).toEqual(Object.keys(en.errors).sort());
  });

  it("app shell and onboarding refuse unverified sessions; verifyOtp never takes a CAPTCHA", () => {
    expect(readFileSync("src/routes/_app.tsx", "utf8")).toMatch(
      /needsEmailVerification\(user\)\)\s*return <Navigate to="\/auth"/,
    );
    expect(readFileSync("src/routes/onboarding.tsx", "utf8")).toMatch(/needsEmailVerification\(user\)/);
    expect(readFileSync("src/lib/email-otp.ts", "utf8")).not.toMatch(/captcha/i);
  });
});

describe("sign-up code screen", () => {
  let host: HTMLDivElement;
  let root: Root;
  const flush = async () => {
    for (let i = 0; i < 6; i++) await act(async () => await new Promise((r) => setTimeout(r, 0)));
  };
  async function render() {
    window.history.replaceState(null, "", "/auth?mode=signup");
    vi.resetModules();
    const { Route } = await import("../src/routes/auth");
    const Page = (
      Route as unknown as {
        options: { component: ComponentType & { preload?: () => Promise<void> } };
      }
    ).options.component;
    await Page.preload?.();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () =>
      root.render(createElement(Suspense, { fallback: null }, createElement(Page))),
    );
    await flush();
  }
  const type = async (selector: string, value: string) => {
    const input = host.querySelector<HTMLInputElement>(selector)!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flush();
  };
  const click = async (el: Element | null | undefined) => {
    await act(async () => (el as HTMLElement).click());
    await flush();
  };
  const codeForm = () => host.querySelector('[data-testid="email-code-form"]');
  const digit = (i: number) =>
    host.querySelector<HTMLInputElement>(`[data-testid="email-code-digit-${i}"]`)!;
  const button = (text: string) =>
    [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
  const openCodeScreen = async () => {
    sessionStorage.setItem("bloom.auth.view", "unconfirmed");
    sessionStorage.setItem("bloom.confirmation.email", EMAIL);
    await render();
  };

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.stubEnv("VITE_TURNSTILE_SITE_KEY", "");
    sessionStorage.clear();
    m.user = null;
    m.navigate.mockReset();
    m.signOut.mockReset().mockResolvedValue(undefined);
    m.signUp.mockReset().mockResolvedValue({ data: { user: { id: "u" }, session: null }, error: null });
    m.resend.mockReset().mockResolvedValue({ data: {}, error: null });
    m.verifyOtp.mockReset().mockResolvedValue({ data: { session: {}, user: {} }, error: null });
    m.settings.mockReset().mockResolvedValue({
      data: { terms_version: LEGAL_TERMS_VERSION, privacy_version: LEGAL_PRIVACY_VERSION },
      error: null,
    });
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllEnvs();
  });

  it("sign-up leads to the 6-digit screen with resend on cooldown", async () => {
    await render();
    await type("#email", EMAIL);
    await type("#password", "Senha@123");
    await type("#confirmPassword", "Senha@123");
    await click(host.querySelector('input[type="checkbox"], button[role="checkbox"]'));
    await click(host.querySelector('button[type="submit"]'));
    expect(m.signUp).toHaveBeenCalledTimes(1);
    expect(codeForm()).toBeTruthy();
    expect(host.textContent).toContain(pt.sentTo);
    expect(host.textContent).toContain(EMAIL);
    expect(host.querySelectorAll('[data-testid^="email-code-digit-"]')).toHaveLength(6);
    expect(button("Reenviar código em")?.disabled).toBe(true);
    expect(sessionStorage.getItem(SIGNUP_CODE_SENT_AT_KEY)).toMatch(/^\d+$/);
  });

  it("a correct code confirms through Supabase's verifyOtp and leaves the code screen", async () => {
    await openCodeScreen();
    await type('[data-testid="email-code-digit-0"]', "123456");
    expect(m.verifyOtp).toHaveBeenCalledWith({ email: EMAIL, token: "123456", type: "email" });
    expect(m.verifyOtp).toHaveBeenCalledTimes(1);
    expect(codeForm()).toBeNull();
    expect(sessionStorage.getItem(SIGNUP_CODE_SENT_AT_KEY)).toBeNull();
  });

  it("an incorrect code shows a clear message and clears the boxes", async () => {
    sessionStorage.setItem(SIGNUP_CODE_SENT_AT_KEY, String(Date.now()));
    m.verifyOtp.mockResolvedValue({ data: {}, error: otpExpired });
    await openCodeScreen();
    await type('[data-testid="email-code-digit-0"]', "111111");
    expect(host.querySelector("#email-code-error")?.textContent).toBe(pt.errors.incorrect);
    expect(digit(0).value).toBe("");
    expect(codeForm()).toBeTruthy();
  });

  it("an expired code says so and points to resend", async () => {
    sessionStorage.setItem(SIGNUP_CODE_SENT_AT_KEY, String(Date.now() - 2 * 3600_000));
    m.verifyOtp.mockResolvedValue({ data: {}, error: otpExpired });
    await openCodeScreen();
    await type('[data-testid="email-code-digit-0"]', "222222");
    expect(host.querySelector("#email-code-error")?.textContent).toBe(pt.errors.expired);
  });

  it("confirming an incomplete code asks for all six digits without calling Supabase", async () => {
    await openCodeScreen();
    await type('[data-testid="email-code-digit-0"]', "12");
    await click(host.querySelector('[data-testid="email-code-submit"]'));
    expect(host.querySelector("#email-code-error")?.textContent).toBe(pt.errors.incomplete);
    expect(m.verifyOtp).not.toHaveBeenCalled();
  });

  it("resend uses Supabase's sign-up resend and restarts the cooldown", async () => {
    await openCodeScreen();
    await click(button(pt.resend));
    expect(m.resend).toHaveBeenCalledWith(
      expect.objectContaining({ type: "signup", email: EMAIL }),
    );
    expect(button("Reenviar código em")?.disabled).toBe(true);
    expect(sessionStorage.getItem(SIGNUP_CODE_SENT_AT_KEY)).toMatch(/^\d+$/);
  });

  it("'Corrigir e-mail' returns to sign-up with the address prefilled", async () => {
    await openCodeScreen();
    await click(host.querySelector('[data-testid="email-code-change"]'));
    expect(codeForm()).toBeNull();
    expect(host.querySelector<HTMLInputElement>("#email")?.value).toBe(EMAIL);
    expect(host.querySelector("#confirmPassword")).toBeTruthy();
  });

  it("a signed-in but unconfirmed e-mail account stays on the code screen, never the app", async () => {
    m.user = { id: "u", email: EMAIL, app_metadata: { provider: "email", providers: ["email"] } };
    m.search = { mode: "login" };
    try {
      await render();
    } finally {
      m.search = { mode: "signup" };
    }
    expect(codeForm()).toBeTruthy();
    expect(m.navigate).not.toHaveBeenCalledWith(
      expect.objectContaining({ to: expect.not.stringMatching(/^\/auth/) }),
    );
  });

  it("a Google account is never asked for a code", async () => {
    m.user = { id: "g", email: EMAIL, app_metadata: { provider: "google", providers: ["google"] } };
    m.search = { mode: "login" };
    try {
      await render();
    } finally {
      m.search = { mode: "signup" };
    }
    expect(codeForm()).toBeNull();
  });
});
