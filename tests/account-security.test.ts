import { describe, expect, it, vi } from "vitest";
import {
  hasPasswordLogin,
  isRecentAuthentication,
  lastAuthenticatedAt,
  passwordChecks,
  validatePasswordChange,
  validatePasswordSet,
} from "../src/lib/account/account-security";
import { changePassword, setFirstPassword } from "../src/lib/account/change-password";

const token = (amr: unknown) =>
  `x.${Buffer.from(JSON.stringify({ sub: "u", amr })).toString("base64url")}.sig`;

describe("password rules", () => {
  it("validates current, rules, confirmation and reuse", () => {
    expect(Object.values(passwordChecks("Nova@1234")).every(Boolean)).toBe(true);
    expect(validatePasswordChange({ current: "", next: "Nova@1234", confirm: "Nova@1234" })).toBe(
      "currentRequired",
    );
    expect(validatePasswordChange({ current: "Velha@123", next: "fraca", confirm: "fraca" })).toBe(
      "requirementsNotMet",
    );
    expect(
      validatePasswordChange({ current: "Velha@123", next: "Nova@1234", confirm: "Nova@12345" }),
    ).toBe("mismatch");
    expect(
      validatePasswordChange({ current: "Nova@1234", next: "Nova@1234", confirm: "Nova@1234" }),
    ).toBe("sameAsCurrent");
    expect(
      validatePasswordChange({ current: "Velha@123", next: "Nova@1234", confirm: "Nova@1234" }),
    ).toBeNull();
  });

  it("detects Google-only accounts", () => {
    expect(hasPasswordLogin({ identities: [{ provider: "google" }] })).toBe(false);
    expect(hasPasswordLogin({ identities: [{ provider: "google" }, { provider: "email" }] })).toBe(
      true,
    );
    expect(hasPasswordLogin({ app_metadata: { provider: "email", providers: ["email"] } })).toBe(
      true,
    );
    expect(hasPasswordLogin(null)).toBe(false);
  });

  it("reads the last sign-in time from the token (password or Google only)", () => {
    const now = new Date("2026-12-08T12:00:00Z");
    const s = now.getTime() / 1000;
    expect(
      lastAuthenticatedAt(
        token([
          { method: "otp", timestamp: s },
          { method: "oauth", timestamp: s - 30 },
        ]),
      ),
    ).toBe(s - 30);
    expect(isRecentAuthentication(token([{ method: "password", timestamp: s - 120 }]), now)).toBe(
      true,
    );
    expect(isRecentAuthentication(token([{ method: "password", timestamp: s - 3600 }]), now)).toBe(
      false,
    );
    expect(isRecentAuthentication("not-a-jwt", now)).toBe(false);
  });
});

describe("changePassword (Supabase Auth only)", () => {
  const client = (over: Record<string, unknown> = {}) => ({
    auth: {
      signInWithPassword: vi.fn().mockResolvedValue({ error: null }),
      updateUser: vi.fn().mockResolvedValue({ error: null }),
      reauthenticate: vi.fn().mockResolvedValue({ error: null }),
      ...over,
    },
  });
  const input = { email: "t@x.com", current: "Velha@123", next: "Nova@1234", captchaToken: "tok" };

  it("re-verifies the current password with the Turnstile token, then updates", async () => {
    const c = client();
    await expect(changePassword(c as never, input)).resolves.toEqual({ status: "updated" });
    expect(c.auth.signInWithPassword).toHaveBeenCalledWith({
      email: "t@x.com",
      password: "Velha@123",
      options: { captchaToken: "tok" },
    });
    expect(c.auth.updateUser).toHaveBeenCalledWith({
      password: "Nova@1234",
      current_password: "Velha@123",
    });
  });

  it("wrong current password never reaches updateUser", async () => {
    const c = client({
      signInWithPassword: vi.fn().mockResolvedValue({
        error: { code: "invalid_credentials", message: "Invalid login credentials" },
      }),
    });
    await expect(changePassword(c as never, input)).resolves.toEqual({
      status: "error",
      key: "wrongCurrent",
    });
    expect(c.auth.updateUser).not.toHaveBeenCalled();
  });

  it("asks for the e-mailed nonce when Supabase requires reauthentication, then sends it", async () => {
    const c = client({
      updateUser: vi
        .fn()
        .mockResolvedValueOnce({ error: { code: "reauthentication_needed" } })
        .mockResolvedValue({ error: null }),
    });
    await expect(changePassword(c as never, input)).resolves.toEqual({ status: "nonce_required" });
    expect(c.auth.reauthenticate).toHaveBeenCalledTimes(1);
    await expect(changePassword(c as never, { ...input, nonce: "123456" })).resolves.toEqual({
      status: "updated",
    });
    expect(c.auth.updateUser).toHaveBeenLastCalledWith({
      password: "Nova@1234",
      nonce: "123456",
      current_password: "Velha@123",
    });
  });

  it("maps weak and reused passwords", async () => {
    const weak = client({
      updateUser: vi.fn().mockResolvedValue({ error: { code: "weak_password" } }),
    });
    await expect(changePassword(weak as never, input)).resolves.toEqual({
      status: "error",
      key: "weakPassword",
    });
    const same = client({
      updateUser: vi.fn().mockResolvedValue({ error: { code: "same_password" } }),
    });
    await expect(changePassword(same as never, input)).resolves.toEqual({
      status: "error",
      key: "sameAsCurrent",
    });
  });
});

describe("setFirstPassword (Google-only accounts, Supabase Auth only)", () => {
  it("validates rules and confirmation without a current password", () => {
    expect(validatePasswordSet({ next: "fraca", confirm: "fraca" })).toBe("requirementsNotMet");
    expect(validatePasswordSet({ next: "Nova@1234", confirm: "Nova@123" })).toBe("mismatch");
    expect(validatePasswordSet({ next: "Nova@1234", confirm: "Nova@1234" })).toBeNull();
  });

  it("only calls updateUser (no sign-in), returns the updated account and handles the nonce", async () => {
    const user = { id: "g", identities: [{ provider: "google" }, { provider: "email" }] };
    const c = {
      auth: {
        signInWithPassword: vi.fn(),
        reauthenticate: vi.fn().mockResolvedValue({ error: null }),
        updateUser: vi
          .fn()
          .mockResolvedValueOnce({ data: null, error: { code: "reauthentication_needed" } })
          .mockResolvedValue({ data: { user }, error: null }),
      },
    };
    await expect(setFirstPassword(c as never, { next: "Nova@1234" })).resolves.toEqual({
      status: "nonce_required",
    });
    await expect(
      setFirstPassword(c as never, { next: "Nova@1234", nonce: "123456" }),
    ).resolves.toEqual({ status: "updated", user });
    expect(c.auth.updateUser).toHaveBeenLastCalledWith({ password: "Nova@1234", nonce: "123456" });
    expect(c.auth.signInWithPassword).not.toHaveBeenCalled();
    expect(hasPasswordLogin(user)).toBe(true);
  });

  it("an account that already has a password is never changed without it", async () => {
    const c = {
      auth: {
        updateUser: vi.fn().mockResolvedValue({ error: { code: "current_password_required" } }),
      },
    };
    await expect(setFirstPassword(c as never, { next: "Nova@1234" })).resolves.toEqual({
      status: "error",
      key: "alreadyHasPassword",
    });
  });
});

describe("changePassword with Supabase's own current-password check", () => {
  it("a mismatch reported by Supabase is a wrong current password", async () => {
    const c = {
      auth: {
        signInWithPassword: vi.fn().mockResolvedValue({ error: null }),
        updateUser: vi.fn().mockResolvedValue({ error: { code: "current_password_mismatch" } }),
      },
    };
    await expect(
      changePassword(c as never, { email: "t@x.com", current: "Velha@123", next: "Nova@1234" }),
    ).resolves.toEqual({ status: "error", key: "wrongCurrent" });
  });
});
