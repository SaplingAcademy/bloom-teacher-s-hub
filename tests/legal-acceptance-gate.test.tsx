// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@supabase/supabase-js";

const m = vi.hoisted(() => ({ rpc: vi.fn(), approved: true }));
vi.mock("@/lib/legal/status", () => ({
  get LEGAL_DOCUMENTS_APPROVED() {
    return m.approved;
  },
}));
vi.mock("@/hooks/use-language", async () => {
  const { t } = await import("../src/lib/i18n");
  return { useLanguage: () => ({ t: (k: string) => t(k, "pt"), lang: "pt" }) };
});
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: m.rpc } }));

import {
  LegalAcceptanceScreen,
  useLegalAcceptanceGate,
} from "../src/components/legal/LegalAcceptanceGate";
import { LEGAL_PRIVACY_VERSION, LEGAL_TERMS_VERSION } from "../src/lib/legal-documents";

const googleUser = { id: "u1", app_metadata: { provider: "google" } } as unknown as User;
const emailUser = { id: "u3", app_metadata: { provider: "email" } } as unknown as User;
const invitedUser = {
  id: "u2",
  invited_at: "2026-12-08T00:00:00Z",
  app_metadata: { provider: "email" },
} as unknown as User;

const signOut = vi.fn();

function Harness({ user }: { user: User }) {
  const gate = useLegalAcceptanceGate(user.id);
  if (gate.state === "loading") return createElement("p", null, "loading");
  if (gate.state === "ok") return createElement("p", null, "APP");
  return createElement(LegalAcceptanceScreen, {
    user,
    state: gate.state,
    onRetry: gate.refetch,
    onSignOut: signOut,
  });
}

describe("LegalAcceptanceGate", () => {
  let host: HTMLDivElement;
  let root: Root;
  let accepted: boolean;
  const flush = async () => {
    for (let i = 0; i < 8; i++) await act(async () => await new Promise((r) => setTimeout(r, 0)));
  };
  const render = async (user: User) => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () =>
      root.render(createElement(QueryClientProvider, { client }, createElement(Harness, { user }))),
    );
    await flush();
  };
  const click = async (el: Element | null | undefined) => {
    await act(async () => (el as HTMLElement).click());
    await flush();
  };

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    sessionStorage.clear();
    signOut.mockReset();
    accepted = false;
    m.approved = true;
    m.rpc.mockReset().mockImplementation(async (name: string) => {
      if (name === "my_legal_status") return { data: { required: true, accepted }, error: null };
      accepted = true;
      return { data: null, error: null };
    });
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("existing accounts (not required) and a missing schema go straight to the app", async () => {
    m.rpc.mockResolvedValueOnce({ data: { required: false, accepted: false }, error: null });
    await render(googleUser);
    expect(host.textContent).toBe("APP");
    act(() => root.unmount());
    host.remove();
    m.rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "x" } });
    await render(googleUser);
    expect(host.textContent).toBe("APP");
  });

  it("draft documents are never offered for acceptance", async () => {
    m.approved = false;
    await render(invitedUser);
    expect(host.textContent).toBe("APP");
    expect(m.rpc).not.toHaveBeenCalled();
  });

  it("an invited account must tick the box; the RPC receives only versions and source", async () => {
    await render(invitedUser);
    expect(host.textContent).not.toContain("APP");
    expect(host.querySelector('[role="checkbox"]')?.getAttribute("aria-checked")).toBe("false");
    await click(host.querySelector('button[type="submit"]'));
    expect(m.rpc).not.toHaveBeenCalledWith("accept_legal_documents", expect.anything());
    await click(host.querySelector('[role="checkbox"]'));
    await click(host.querySelector('button[type="submit"]'));
    expect(m.rpc).toHaveBeenCalledWith("accept_legal_documents", {
      p_terms_version: LEGAL_TERMS_VERSION,
      p_privacy_version: LEGAL_PRIVACY_VERSION,
      p_source: "invite",
    });
    expect(host.textContent).toBe("APP");
  });

  it("Google without a ticked box: asks once on this screen", async () => {
    await render(googleUser);
    expect(host.querySelector("#legal-gate-accept")).not.toBeNull();
    expect(m.rpc).not.toHaveBeenCalledWith("accept_legal_documents", expect.anything());
    await click(host.querySelector('[role="checkbox"]'));
    await click(host.querySelector('button[type="submit"]'));
    expect(m.rpc).toHaveBeenCalledWith(
      "accept_legal_documents",
      expect.objectContaining({ p_source: "oauth" }),
    );
    expect(host.textContent).toBe("APP");
  });

  it("Google after ticking the sign-up box: recorded once by the database, not asked again", async () => {
    sessionStorage.setItem("bloom.legal.oauthIntent", `${LEGAL_TERMS_VERSION}|${LEGAL_PRIVACY_VERSION}`);
    await render(googleUser);
    expect(m.rpc).toHaveBeenCalledWith(
      "accept_legal_documents",
      expect.objectContaining({ p_source: "oauth" }),
    );
    expect(host.textContent).toBe("APP");
    expect(sessionStorage.getItem("bloom.legal.oauthIntent")).toBeNull();
  });

  it("an intent for outdated versions never auto-accepts", async () => {
    sessionStorage.setItem("bloom.legal.oauthIntent", "2020-01-01|2020-01-01");
    await render(googleUser);
    expect(host.querySelector("#legal-gate-accept")).not.toBeNull();
    expect(m.rpc).not.toHaveBeenCalledWith("accept_legal_documents", expect.anything());
  });

  it("an account without a recorded acceptance accepts here once (Terms and Privacy links, 18+, continue and sign out)", async () => {
    await render(emailUser);
    const links = [...host.querySelectorAll<HTMLAnchorElement>("label a")];
    expect(links.map((a) => [a.getAttribute("href"), a.target])).toEqual([
      ["/termos", "_blank"],
      ["/privacidade", "_blank"],
    ]);
    expect(host.textContent).toContain("Tenho 18 anos ou mais.");
    expect(host.textContent).toContain("Aceitar e continuar");
    expect(host.textContent).toContain("Sair");
    // without the box: cannot continue
    await click(host.querySelector('button[type="submit"]'));
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(m.rpc).not.toHaveBeenCalledWith("accept_legal_documents", expect.anything());
    await click(host.querySelector('[role="checkbox"]'));
    await click(host.querySelector('button[type="submit"]'));
    expect(m.rpc).toHaveBeenCalledWith("accept_legal_documents", {
      p_terms_version: LEGAL_TERMS_VERSION,
      p_privacy_version: LEGAL_PRIVACY_VERSION,
      p_source: "app",
    });
    expect(host.textContent).toBe("APP");
  });

  it("an account that already accepted is not asked again", async () => {
    accepted = true;
    await render(emailUser);
    expect(host.textContent).toBe("APP");
    expect(m.rpc).not.toHaveBeenCalledWith("accept_legal_documents", expect.anything());
  });

  it("\"Sair\" records nothing, even with the box ticked", async () => {
    await render(googleUser);
    await click(host.querySelector('[role="checkbox"]'));
    const exit = [...host.querySelectorAll("button")].find((b) => b.textContent === "Sair");
    await click(exit);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(m.rpc).not.toHaveBeenCalledWith("accept_legal_documents", expect.anything());
  });
});
