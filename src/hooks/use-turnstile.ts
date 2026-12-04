import { useCallback, useEffect, useRef, useState } from "react";
import { loadTurnstile, type TurnstileApi } from "@/lib/turnstile";

/**
 * idle: no widget (no site key or no container) · loading: waiting for a token · ready: token
 * available · error: Turnstile failed (script blocked, network, challenge error) — the user can retry.
 */
export type TurnstileStatus = "idle" | "loading" | "ready" | "error";

export interface TurnstileController {
  /** Callback ref for the element that hosts the widget. */
  containerRef: (element: HTMLElement | null) => void;
  status: TurnstileStatus;
  enabled: boolean;
  /**
   * Current token, waiting for the (usually invisible) challenge to finish. Resolves undefined when
   * Turnstile is not configured, failed, or did not answer in time: the call then goes out without a
   * token and Supabase decides (inert until CAPTCHA is enabled in the dashboard).
   */
  getToken: (timeoutMs?: number) => Promise<string | undefined>;
  /** Discards the used / rejected token and runs a new challenge (tokens are single-use). */
  reset: () => void;
}

const DEFAULT_WAIT_MS = 12_000;

/**
 * Managed Turnstile widget rendered with appearance "interaction-only": invisible unless Cloudflare
 * decides the visitor must interact. Expired tokens are refreshed automatically.
 */
export function useTurnstile(siteKey: string | null, options: { action: string; language: string }): TurnstileController {
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const [status, setStatus] = useState<TurnstileStatus>("idle");
  // Bumped to reload the script / re-render the widget after a failure.
  const [attempt, setAttempt] = useState(0);
  const tokenRef = useRef<string | null>(null);
  const statusRef = useRef<TurnstileStatus>("idle");
  const apiRef = useRef<TurnstileApi | null>(null);
  const widgetRef = useRef<string | undefined>(undefined);
  const waitersRef = useRef<Array<(token: string | undefined) => void>>([]);
  const { action, language } = options;

  const update = useCallback((next: TurnstileStatus, token: string | null = null) => {
    tokenRef.current = token;
    statusRef.current = next;
    setStatus(next);
    if (next === "ready" || next === "error") {
      const waiters = waitersRef.current;
      waitersRef.current = [];
      waiters.forEach((resolve) => resolve(token ?? undefined));
    }
  }, []);

  useEffect(() => {
    if (!siteKey || !container) {
      update("idle");
      return;
    }
    let cancelled = false;
    update("loading");
    loadTurnstile()
      .then((api) => {
        if (cancelled) return;
        apiRef.current = api;
        widgetRef.current = api.render(container, {
          sitekey: siteKey,
          action,
          language,
          appearance: "interaction-only",
          theme: "light",
          "refresh-expired": "auto",
          retry: "auto",
          callback: (token) => update("ready", token),
          // Expired token: drop it; Turnstile fetches a new one automatically.
          "expired-callback": () => update("loading"),
          "timeout-callback": () => update("loading"),
          "error-callback": () => {
            update("error");
            return true; // handled here: no console noise from the widget
          },
        });
      })
      .catch(() => {
        if (!cancelled) update("error");
      });
    return () => {
      cancelled = true;
      if (apiRef.current && widgetRef.current !== undefined) apiRef.current.remove(widgetRef.current);
      widgetRef.current = undefined;
      update("idle");
    };
  }, [siteKey, container, action, language, update, attempt]);

  const getToken = useCallback(
    (timeoutMs = DEFAULT_WAIT_MS) => {
      if (!siteKey || statusRef.current === "idle" || statusRef.current === "error") {
        return Promise.resolve(tokenRef.current ?? undefined);
      }
      if (tokenRef.current) return Promise.resolve(tokenRef.current);
      return new Promise<string | undefined>((resolve) => {
        const timer = setTimeout(() => {
          waitersRef.current = waitersRef.current.filter((w) => w !== done);
          resolve(undefined);
        }, timeoutMs);
        const done = (token: string | undefined) => {
          clearTimeout(timer);
          resolve(token);
        };
        waitersRef.current.push(done);
      });
    },
    [siteKey],
  );

  const reset = useCallback(() => {
    if (!siteKey) return;
    if (apiRef.current && widgetRef.current !== undefined && statusRef.current !== "error") {
      update("loading");
      apiRef.current.reset(widgetRef.current);
    } else if (statusRef.current === "error") {
      // Script blocked or challenge error: render the widget again from scratch.
      setAttempt((n) => n + 1);
    }
  }, [siteKey, update]);

  return { containerRef: setContainer, status, enabled: Boolean(siteKey), getToken, reset };
}
