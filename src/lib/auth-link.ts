/**
 * Password links sent by Supabase Auth e-mails: password recovery ("Esqueceu sua senha?") and
 * invites of teachers added manually. Both must end on the "set a new password" screen, never on
 * sign-up or on the e-mail confirmation screen.
 *
 * supabase-js reads the implicit tokens from the URL hash and then clears it, so the link type is
 * captured once, synchronously, when this module is first evaluated. supabase.ts imports it before
 * creating the client, so the capture always sees the original URL. Only the link type and Supabase's
 * public error code are kept; tokens are never stored, logged or copied.
 */

export type PasswordLinkType = "recovery" | "invite";

export interface PasswordLink {
  type: PasswordLinkType;
}

const PASSWORD_LINK_TYPES: readonly string[] = ["recovery", "invite"];

/** Type of a password link in the URL (query or hash), or null for any other URL. Pure. */
export function detectPasswordLink(search: string, hash: string): PasswordLink | null {
  const query = new URLSearchParams(search.replace(/^\?/, ""));
  const fragment = new URLSearchParams(hash.replace(/^#/, ""));
  const type = fragment.get("type") ?? query.get("type");
  if (!type || !PASSWORD_LINK_TYPES.includes(type)) return null;
  return { type: type as PasswordLinkType };
}

/** Whether a link error from Supabase means the link expired or was already used. Pure. */
export function isExpiredLinkError(code: string | null | undefined, description: string | null | undefined): boolean {
  const text = `${code ?? ""} ${description ?? ""}`.toLowerCase();
  return text.includes("otp_expired") || text.includes("expired");
}

let captured: PasswordLink | null =
  typeof window !== "undefined" ? detectPasswordLink(window.location.search, window.location.hash) : null;

/** Password link that opened this tab (captured before supabase-js cleared the URL), if any. */
export function initialPasswordLink(): PasswordLink | null {
  return captured;
}

/** Forgets the captured link once it has been handled, so it is never processed twice. */
export function clearInitialPasswordLink(): void {
  captured = null;
}
