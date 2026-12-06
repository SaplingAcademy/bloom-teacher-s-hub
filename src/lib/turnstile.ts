/**
 * Cloudflare Turnstile for Supabase Auth (bot protection on password sign-in, password recovery,
 * confirmation resend and — when it reopens — sign-up).
 *
 * Only the PUBLIC site key lives in the frontend (VITE_TURNSTILE_SITE_KEY). The secret key is stored
 * in the Supabase dashboard (Authentication → Bot and Abuse Protection), which validates the token
 * server-side; it never reaches this code.
 *
 * Without a site key nothing is rendered and calls go out exactly as before. A token is single-use:
 * reset the widget after every Supabase call that consumed it.
 */

export const TURNSTILE_SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

export interface TurnstileRenderOptions {
  sitekey: string;
  action?: string;
  appearance?: "always" | "execute" | "interaction-only";
  language?: string;
  theme?: "auto" | "light" | "dark";
  "refresh-expired"?: "auto" | "manual" | "never";
  retry?: "auto" | "never";
  callback?: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: (code?: string) => boolean | void;
  "timeout-callback"?: () => void;
}

export interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string | undefined;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

/** Public site key, or null when Turnstile is not configured (integration stays inert). */
export function readTurnstileSiteKey(env?: Record<string, string | undefined>): string | null {
  // Literal `import.meta.env.VITE_…` so Vite inlines the public value at build time.
  const raw = env ? env.VITE_TURNSTILE_SITE_KEY : (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined);
  const key = raw?.trim();
  return key ? key : null;
}

/** Adds `captchaToken` to Supabase Auth options only when a token exists. Pure. */
export function withCaptcha<T extends object>(options: T, token: string | null | undefined): T & { captchaToken?: string } {
  return token ? { ...options, captchaToken: token } : options;
}

/**
 * Credentials for `supabase.auth.signInWithPassword` with the CAPTCHA token where supabase-js reads
 * it: `options.captchaToken` (sent as `gotrue_meta_security.captcha_token`). A top-level
 * `captchaToken` is silently ignored, so Supabase rejects the sign-in with `captcha_failed`. Pure.
 */
export function passwordSignInCredentials(
  email: string,
  password: string,
  token: string | null | undefined,
): { email: string; password: string; options: { captchaToken?: string } } {
  return { email, password, options: withCaptcha({}, token) };
}

/** Whether a Supabase Auth error was caused by the CAPTCHA check (missing, expired or invalid token). */
export function isCaptchaError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const { code, message } = err as { code?: unknown; message?: unknown };
  return code === "captcha_failed" || String(message ?? "").toLowerCase().includes("captcha");
}

let scriptPromise: Promise<TurnstileApi> | null = null;

/** Loads the Turnstile script once. A failed load can be retried (the promise is dropped). */
export function loadTurnstile(): Promise<TurnstileApi> {
  if (typeof window === "undefined") return Promise.reject(new Error("turnstile_ssr"));
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile_unavailable")));
    script.onerror = () => {
      script.remove();
      reject(new Error("turnstile_load_failed"));
    };
    document.head.appendChild(script);
  }).catch((error) => {
    scriptPromise = null;
    throw error;
  });
  return scriptPromise;
}
