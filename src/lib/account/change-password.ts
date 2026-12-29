/**
 * Password change for e-mail/password accounts using only Supabase Auth: the current password is
 * re-verified with signInWithPassword (Turnstile token included, same as the login), then
 * updateUser sets the new one. When the project requires a reauthentication nonce ("Secure password
 * change"), Supabase e-mails a code and the second call carries it. Nothing is stored by Bloom.
 *
 * Google-only accounts (no e-mail identity) may add a first password with setFirstPassword: there
 * is no current password to check, so only updateUser runs, with the same nonce handling. Supabase
 * Auth adds the e-mail identity itself when a first password is set, so the account then shows
 * "Alterar senha"; if it already had a password, Supabase answers current_password_required and the
 * teacher is sent to "Esqueci minha senha" instead.
 */
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { isCaptchaError, withCaptcha } from "@/lib/turnstile";

export type ChangePasswordResult =
  | { status: "updated"; user?: User | null }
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
        | "alreadyHasPassword"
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
  return updatePassword(client, input.next, input.nonce, input.current);
}

/** First password for a signed-in account without one (Google-only). Supabase Auth only. */
export async function setFirstPassword(
  client: Pick<SupabaseClient, "auth">,
  input: { next: string; nonce?: string },
): Promise<ChangePasswordResult> {
  return updatePassword(client, input.next, input.nonce);
}

async function updatePassword(
  client: Pick<SupabaseClient, "auth">,
  next: string,
  nonce: string | undefined,
  current?: string,
): Promise<ChangePasswordResult> {
  // current_password lets Supabase check it too when "require current password" is enabled.
  const { data, error } = await client.auth.updateUser({
    password: next,
    ...(nonce ? { nonce } : {}),
    ...(current ? { current_password: current } : {}),
  });
  if (!error) return data?.user ? { status: "updated", user: data.user } : { status: "updated" };
  if (error.code === "reauthentication_needed") {
    const { error: sendError } = await client.auth.reauthenticate();
    return sendError ? { status: "error", key: "passwordError" } : { status: "nonce_required" };
  }
  if (error.code === "same_password") return { status: "error", key: "sameAsCurrent" };
  if (error.code === "weak_password") return { status: "error", key: "weakPassword" };
  if (error.code === "reauthentication_not_valid") return { status: "error", key: "nonceInvalid" };
  if (error.code === "current_password_required" || error.code === "current_password_mismatch")
    return { status: "error", key: current ? "wrongCurrent" : "alreadyHasPassword" };
  if (rateLimited(error)) return { status: "error", key: "tooManyAttempts" };
  return { status: "error", key: "passwordError" };
}
