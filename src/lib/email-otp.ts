import type { User } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { isStudentUser } from "@/lib/student-portal/activation";

/**
 * E-mail confirmation by 6-digit code, using Supabase Auth's own e-mail OTP (verifyOtp). No parallel
 * auth: the code is the {{ .Token }} of the "Confirm signup" e-mail that signUp/resend already send,
 * and Supabase alone decides whether it is valid. The confirmation link in the same e-mail keeps
 * working (handled by /auth as before).
 */
export const SIGNUP_CODE_LENGTH = 6;
/** Supabase default "Email OTP Expiration" (Authentication → Providers → Email). */
export const SIGNUP_CODE_EXPIRY_SECONDS = 3600;
/** When the last confirmation e-mail was requested (sign-up or resend), for the "expired" message. */
export const SIGNUP_CODE_SENT_AT_KEY = "bloom.confirmation.sent_at";

export type SignupCodeError = "incorrect" | "expired" | "rate_limited" | "network" | "unknown";

/** Keeps digits only, at most 6 (pasted codes with spaces or dashes still work). */
export function normalizeSignupCode(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, SIGNUP_CODE_LENGTH);
}

/**
 * Supabase answers an invalid and an expired code the same way (`otp_expired`, "Token has expired or
 * is invalid"); the time since the last e-mail tells which message helps the teacher.
 */
export function classifySignupCodeError(
  error: { code?: string; status?: number; message?: string } | null | undefined,
  context: { sentAt: number | null; now: number; online?: boolean },
): SignupCodeError {
  if (context.online === false) return "network";
  const code = error?.code ?? "";
  const message = (error?.message ?? "").toLowerCase();
  if (error?.status === 429 || code.startsWith("over_") || message.includes("rate limit") || message.includes("too many")) {
    return "rate_limited";
  }
  if (code === "otp_expired" || code === "otp_disabled" || message.includes("expired") || message.includes("invalid")) {
    const elapsed = context.sentAt ? (context.now - context.sentAt) / 1000 : 0;
    return context.sentAt && elapsed >= SIGNUP_CODE_EXPIRY_SECONDS ? "expired" : "incorrect";
  }
  if (message.includes("fetch") || message.includes("network")) return "network";
  return "unknown";
}

export function readSignupCodeSentAt(): number | null {
  if (typeof window === "undefined") return null;
  const raw = Number(sessionStorage.getItem(SIGNUP_CODE_SENT_AT_KEY));
  return Number.isFinite(raw) && raw > 0 ? raw : null;
}

export function markSignupCodeSent(now = Date.now()): void {
  if (typeof window !== "undefined") sessionStorage.setItem(SIGNUP_CODE_SENT_AT_KEY, String(now));
}

/** Confirms the e-mail with Supabase's native OTP check; on success Supabase starts the session. */
export async function verifySignupCode(
  email: string,
  code: string,
): Promise<{ ok: true } | { ok: false; error: SignupCodeError }> {
  const token = normalizeSignupCode(code);
  try {
    const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token, type: "email" });
    if (!error) return { ok: true };
    return {
      ok: false,
      error: classifySignupCodeError(error, {
        sentAt: readSignupCodeSentAt(),
        now: Date.now(),
        online: typeof navigator === "undefined" ? undefined : navigator.onLine,
      }),
    };
  } catch (error) {
    return {
      ok: false,
      error: classifySignupCodeError(error as { message?: string }, {
        sentAt: readSignupCodeSentAt(),
        now: Date.now(),
        online: typeof navigator === "undefined" ? undefined : navigator.onLine,
      }),
    };
  }
}

/**
 * A signed-in e-mail/password teacher account whose address Supabase has not confirmed yet. With
 * "Confirm email" on, Supabase never gives such accounts a session; this is the app-side guard in
 * case it ever does. Google (and other OAuth) sign-ins rely on the provider's verified e-mail, which
 * Supabase records in email_confirmed_at; student accounts are confirmed by the server.
 */
export function needsEmailVerification(user: User | null | undefined): boolean {
  if (!user || !user.email) return false;
  if (user.email_confirmed_at) return false;
  if (isStudentUser(user)) return false;
  const meta = (user.app_metadata ?? {}) as { provider?: unknown; providers?: unknown };
  const providers = Array.isArray(meta.providers)
    ? meta.providers.filter((p): p is string => typeof p === "string")
    : typeof meta.provider === "string"
      ? [meta.provider]
      : [];
  return providers.includes("email");
}
