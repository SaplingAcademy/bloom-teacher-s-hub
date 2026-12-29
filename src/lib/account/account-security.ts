/**
 * Pure helpers for "Meu Perfil → Segurança / Zona de perigo" (browser and server).
 * Passwords only travel to Supabase Auth; nothing here stores them.
 */

/** Same rules as the sign-up / set-password forms in /auth. */
export function passwordChecks(password: string) {
  return {
    length: password.length >= 8,
    uppercase: /[A-Z]/.test(password),
    lowercase: /[a-z]/.test(password),
    number: /\d/.test(password),
    special: /[!@#$%&*]/.test(password),
  };
}

export type PasswordFormError =
  | "currentRequired"
  | "requirementsNotMet"
  | "mismatch"
  | "sameAsCurrent";

export function validatePasswordChange(input: {
  current: string;
  next: string;
  confirm: string;
}): PasswordFormError | null {
  if (!input.current) return "currentRequired";
  if (!Object.values(passwordChecks(input.next)).every(Boolean)) return "requirementsNotMet";
  if (input.next !== input.confirm) return "mismatch";
  if (input.next === input.current) return "sameAsCurrent";
  return null;
}

/** "Definir senha" (account without a password): rules and confirmation only. */
export function validatePasswordSet(input: {
  next: string;
  confirm: string;
}): Exclude<PasswordFormError, "currentRequired" | "sameAsCurrent"> | null {
  if (!Object.values(passwordChecks(input.next)).every(Boolean)) return "requirementsNotMet";
  if (input.next !== input.confirm) return "mismatch";
  return null;
}

type UserLike = {
  identities?: { provider?: string }[] | null;
  app_metadata?: { provider?: unknown; providers?: unknown } | null;
} | null;

/** True when the account has an e-mail/password identity (Google-only accounts have none). */
export function hasPasswordLogin(user: UserLike): boolean {
  if (!user) return false;
  if (user.identities?.some((identity) => identity.provider === "email")) return true;
  const providers = user.app_metadata?.providers;
  if (Array.isArray(providers)) return providers.includes("email");
  return user.app_metadata?.provider === "email";
}

export const REAUTH_MAX_AGE_S = 10 * 60;

function decodeBase64Url(value: string): string {
  const base64 = value
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(base64);
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

/**
 * Latest sign-in time (seconds) from the access token's `amr` claim (password or Google). The
 * server only reads it after Supabase Auth validated the token.
 */
export function lastAuthenticatedAt(accessToken: string): number | null {
  const part = accessToken.split(".")[1];
  if (!part) return null;
  try {
    const payload = JSON.parse(decodeBase64Url(part)) as {
      amr?: { method?: unknown; timestamp?: unknown }[];
    };
    const times = (payload.amr ?? [])
      .filter((entry) => entry.method === "password" || entry.method === "oauth")
      .map((entry) => Number(entry.timestamp))
      .filter((value) => Number.isFinite(value) && value > 0);
    return times.length ? Math.max(...times) : null;
  } catch {
    return null;
  }
}

export function isRecentAuthentication(
  accessToken: string,
  now: Date,
  maxAgeS = REAUTH_MAX_AGE_S,
): boolean {
  const at = lastAuthenticatedAt(accessToken);
  if (at === null) return false;
  const age = now.getTime() / 1000 - at;
  return age >= -60 && age <= maxAgeS;
}
