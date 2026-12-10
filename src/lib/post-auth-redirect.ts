/**
 * Destination to resume after sign-in or sign-up (e.g. "Assinar Bloom Pro" on the landing page).
 *
 * Only an explicit allowlist is accepted: the subscription page, optionally with the payment
 * preference `metodo=pix|cartao`. Anything else (other paths, absolute or protocol-relative URLs,
 * encoded tricks) is discarded, so this can never become an open redirect. The value is a
 * navigation preference only: it is never used to start a checkout or to write data.
 */
import {
  paymentMethodFromParam,
  paymentMethodToParam,
  type PaymentMethodParam,
} from "./billing/pro-plan";

export interface ReturnTarget {
  to: "/assinatura";
  metodo?: PaymentMethodParam;
}

const ALLOWED_PATHS = new Set(["/assinatura"]);
/** Device-level, not personal: it holds only the allowlisted path and the method. */
export const RETURN_TO_STORAGE_KEY = "bloom.auth.returnTo";
/** Long enough for sign-up + e-mail confirmation + onboarding, short enough not to surprise later. */
export const RETURN_TO_TTL_MS = 24 * 60 * 60_000;

/** Parses a relative path such as "/assinatura?metodo=pix"; returns null for anything not allowed. */
export function parseReturnTo(value: unknown): ReturnTarget | null {
  if (typeof value !== "string" || value.length > 200) return null;
  // must be a same-origin absolute path: "/x", never "//host", "/\\host" or "scheme:"
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return null;
  let url: URL;
  try {
    url = new URL(value, "https://bloom.invalid");
  } catch {
    return null;
  }
  if (url.origin !== "https://bloom.invalid" || !ALLOWED_PATHS.has(url.pathname)) return null;
  const method = paymentMethodFromParam(url.searchParams.get("metodo"));
  return method
    ? { to: "/assinatura", metodo: paymentMethodToParam(method) }
    : { to: "/assinatura" };
}

export function formatReturnTo(target: ReturnTarget): string {
  return target.metodo ? `${target.to}?metodo=${target.metodo}` : target.to;
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function browserStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function rememberReturnTo(value: unknown, now = Date.now(), storage = browserStorage()) {
  const target = parseReturnTo(value);
  if (!target || !storage) return;
  try {
    storage.setItem(
      RETURN_TO_STORAGE_KEY,
      JSON.stringify({ path: formatReturnTo(target), at: now }),
    );
  } catch {
    /* storage unavailable: the teacher simply lands on the home page */
  }
}

/** Reads the pending destination without consuming it (e.g. to show the chosen plan on /auth). */
export function peekReturnTo(now = Date.now(), storage = browserStorage()): ReturnTarget | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(RETURN_TO_STORAGE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { path?: unknown; at?: unknown };
    if (typeof saved.at !== "number" || now - saved.at > RETURN_TO_TTL_MS || saved.at > now)
      return null;
    return parseReturnTo(saved.path);
  } catch {
    return null;
  }
}

/** Reads and removes the pending destination (single use); expired or invalid values are dropped. */
export function consumeReturnTo(now = Date.now(), storage = browserStorage()): ReturnTarget | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(RETURN_TO_STORAGE_KEY);
    if (!raw) return null;
    storage.removeItem(RETURN_TO_STORAGE_KEY);
    const saved = JSON.parse(raw) as { path?: unknown; at?: unknown };
    if (typeof saved.at !== "number" || now - saved.at > RETURN_TO_TTL_MS || saved.at > now)
      return null;
    return parseReturnTo(saved.path);
  } catch {
    return null;
  }
}
