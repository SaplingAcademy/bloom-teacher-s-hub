/**
 * Password change for e-mail/password accounts using only Supabase Auth: the current password is
 * re-verified with signInWithPassword (Turnstile token included, same as the login), then
 * updateUser sets the new one. When the project requires a reauthentication nonce ("Secure password
 * change"), Supabase e-mails a code and the second call carries it. Nothing is stored by Bloom.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { isCaptchaError, withCaptcha } from "@/lib/turnstile";

export type ChangePasswordResult =
  | { status: "updated" }
  | { status: "nonce_required" }
  | {
      status: "error";
      key:
        | "wrongCurrent"
        | "captchaError"
        | "tooManyAttempts"
        | "sameAsCurrent"
        | "weakPassword"
        | "nonceInvalid"
        | "passwordError";
    };

type AuthError = { code?: string; status?: number; message?: string } | null;

function rateLimited(error: AuthError) {
  return (
    error?.status === 429 ||
    /rate limit/i.test(error?.message ?? "") ||
    error?.code === "over_request_rate_limit"
  );
}

export async function reverifyPassword(
  client: Pick<SupabaseClient, "auth">,
  email: string,
  password: string,
  captchaToken: string | undefined,
): Promise<ChangePasswordResult | null> {
  const { error } = await client.auth.signInWithPassword({
    email,
    password,
    options: withCaptcha({}, captchaToken),
  });
  if (!error) return null;
  if (isCaptchaError(error)) return { status: "error", key: "captchaError" };
  if (rateLimited(error)) return { status: "error", key: "tooManyAttempts" };
  if (
    error.code === "invalid_credentials" ||
    /invalid login credentials/i.test(error.message ?? "")
  )
    return { status: "error", key: "wrongCurrent" };
  return { status: "error", key: "passwordError" };
}

export async function changePassword(
  client: Pick<SupabaseClient, "auth">,
  input: { email: string; current: string; next: string; captchaToken?: string; nonce?: string },
): Promise<ChangePasswordResult> {
  if (!input.nonce) {
    const failed = await reverifyPassword(client, input.email, input.current, input.captchaToken);
    if (failed) return failed;
  }
  const { error } = await client.auth.updateUser(
    input.nonce ? { password: input.next, nonce: input.nonce } : { password: input.next },
  );
  if (!error) return { status: "updated" };
  if (error.code === "reauthentication_needed") {
    const { error: sendError } = await client.auth.reauthenticate();
    return sendError ? { status: "error", key: "passwordError" } : { status: "nonce_required" };
  }
  if (error.code === "same_password") return { status: "error", key: "sameAsCurrent" };
  if (error.code === "weak_password") return { status: "error", key: "weakPassword" };
  if (error.code === "reauthentication_not_valid") return { status: "error", key: "nonceInvalid" };
  if (rateLimited(error)) return { status: "error", key: "tooManyAttempts" };
  return { status: "error", key: "passwordError" };
}
