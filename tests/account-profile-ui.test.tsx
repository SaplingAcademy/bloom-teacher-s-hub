// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  user: null as Record<string, unknown> | null,
  session: null as Record<string, unknown> | null,
  signOut: vi.fn(),
  navigate: vi.fn(),
  preview: vi.fn(),
  exportRun: vi.fn(),
  del: vi.fn(),
  signIn: vi.fn(),
  updateUser: vi.fn(),
  setLocalUser: vi.fn(),
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  useNavigate: () => m.navigate,
}));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({
    user: m.user,
    session: m.session,
    signOut: m.signOut,
    setLocalUser: m.setLocalUser,
  }),
}));
vi.mock("@/hooks/use-language", async () => {
  const { t } = await import("../src/lib/i18n");
  return { useLanguage: () => ({ t: (k: string) => t(k, "pt"), lang: "pt" }) };
});
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/account/account.functions", () => ({
  getAccountDeletionPreview: m.preview,
  deleteMyAccount: m.del,
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      signInWithPassword: m.signIn,
      updateUser: m.updateUser,
      reauthenticate: vi.fn(),
      signInWithOAuth: vi.fn(),
    },
  },
}));

import { AccountSecurityCard } from "../src/components/account/AccountSecurityCard";
import { DangerZoneCard } from "../src/components/account/DangerZoneCard";

const emailUser = {
  id: "t1",
  email: "t@x.com",
  identities: [{ provider: "email" }],
  app_metadata: { provider: "email" },
};
const googleUser = {
  id: "t2",
  email: "g@x.com",
  identities: [{ provider: "google" }],
  app_metadata: { provider: "google" },
};

let host: HTMLDivElement;
let root: Root;
const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => await new Promise((r) => setTimeout(r, 0)));
};
async function render(el: ReactElement) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => root.render(createElement(QueryClientProvider, { client }, el)));
  await flush();
}
const type = (selector: string, value: string) => {
  const input = document.querySelector<HTMLInputElement>(selector)!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const click = async (el: Element | null | undefined) => {
  await act(async () => (el as HTMLElement).click());
  await flush();
};
const button = (text: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
const exporter = { status: "idle" as const, progress: 0, run: m.exportRun };
const danger = () => createElement(DangerZoneCard, { exporter });
const dialog = () => document.querySelector('[role="dialog"]');
/** The submit button inside the window (the card's opener has the same label). */
const submitButton = () =>
  [...(dialog()?.querySelectorAll("button") ?? [])].find((b) =>
    b.textContent?.includes("Excluir minha conta"),
  ) as HTMLButtonElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubEnv("VITE_TURNSTILE_SITE_KEY", "");
  m.preview
    .mockReset()
    .mockResolvedValue({ state: "active", accessUntil: null, checkoutPending: false });
  m.del.mockReset().mockResolvedValue({ deleted: true });
  m.signIn.mockReset().mockResolvedValue({ error: null });
  m.updateUser.mockReset().mockResolvedValue({ error: null });
  m.signOut.mockReset();
  m.setLocalUser.mockReset();
  m.navigate.mockReset();
  m.session = null;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  vi.unstubAllEnvs();
});

describe("Segurança → Alterar senha", () => {
  it("e-mail account: mismatch is caught before Supabase; correct change updates", async () => {
    m.user = emailUser;
    await render(createElement(AccountSecurityCard));
    type("#current-password", "Velha@123");
    type("#new-password", "Nova@1234");
    type("#confirm-new-password", "Nova@0000");
    await click(button("Atualizar senha"));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("não é igual");
    expect(m.signIn).not.toHaveBeenCalled();
    type("#confirm-new-password", "Nova@1234");
    await click(button("Atualizar senha"));
    expect(m.updateUser).toHaveBeenCalledWith({
      password: "Nova@1234",
      current_password: "Velha@123",
    });
    expect(document.querySelector('[role="status"]')?.textContent).toContain("Senha atualizada");
  });

  it("wrong current password shows a clear error", async () => {
    m.user = emailUser;
    m.signIn.mockResolvedValue({
      error: { code: "invalid_credentials", message: "Invalid login credentials" },
    });
    await render(createElement(AccountSecurityCard));
    type("#current-password", "Errada@123");
    type("#new-password", "Nova@1234");
    type("#confirm-new-password", "Nova@1234");
    await click(button("Atualizar senha"));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "Senha atual incorreta",
    );
    expect(m.updateUser).not.toHaveBeenCalled();
  });

  it("Google-only account: keeps the Google notice and can set a first password", async () => {
    m.user = googleUser;
    const withPassword = {
      ...googleUser,
      identities: [{ provider: "google" }, { provider: "email" }],
    };
    m.updateUser.mockResolvedValue({ data: { user: withPassword }, error: null });
    await render(createElement(AccountSecurityCard));
    expect(document.querySelector('[data-testid="google-managed"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="set-password-form"]')).not.toBeNull();
    expect(document.querySelector("#current-password")).toBeNull();

    type("#new-password", "Nova@1234");
    type("#confirm-new-password", "Nova@0000");
    await click(button("Definir senha"));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("não é igual");
    expect(m.updateUser).not.toHaveBeenCalled();

    type("#confirm-new-password", "Nova@1234");
    await click(button("Definir senha"));
    expect(m.signIn).not.toHaveBeenCalled();
    expect(m.updateUser).toHaveBeenCalledWith({ password: "Nova@1234" });
    expect(document.querySelector('[role="status"]')?.textContent).toContain("Senha definida");
    // the account now has the e-mail identity Supabase added: the card switches to "Alterar senha"
    expect(m.setLocalUser).toHaveBeenCalledWith(withPassword);
  });

  it("Google account that already has a password is sent to 'Esqueci minha senha'", async () => {
    m.user = googleUser;
    m.updateUser.mockResolvedValue({ data: null, error: { code: "current_password_required" } });
    await render(createElement(AccountSecurityCard));
    type("#new-password", "Nova@1234");
    type("#confirm-new-password", "Nova@1234");
    await click(button("Definir senha"));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Esqueci minha senha");
    expect(m.setLocalUser).not.toHaveBeenCalled();
  });
});

describe("Zona de perigo → Excluir minha conta", () => {
  it("compact window: privacy link, export link and 'Cancelar' closes without deleting", async () => {
    m.user = emailUser;
    m.exportRun.mockReset();
    await render(danger());
    await click(button("Excluir minha conta"));
    const text = dialog()?.textContent ?? "";
    expect(text).toContain("Excluir minha conta?");
    expect(text).toContain("Esta ação é permanente. Sua conta e seus dados serão excluídos");
    expect(text).not.toContain("Será excluído");
    expect(text).not.toContain("obrigação legal");
    expect(text).not.toContain("AbacatePay");
    const privacy = dialog()?.querySelector<HTMLAnchorElement>('a[href="/privacidade"]');
    expect(privacy?.textContent).toBe("Política de Privacidade");
    expect(privacy?.target).toBe("_blank");
    await click(button("Exporte seus dados antes de excluir."));
    expect(m.exportRun).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeTruthy(); // the window stays open (context kept)
    expect(m.preview).not.toHaveBeenCalled();
    await click(button("Cancelar"));
    expect(dialog()).toBeNull();
    expect(m.del).not.toHaveBeenCalled();
  });

  it("requires the checkbox, the typed word and the password; re-verifies before deleting", async () => {
    m.user = emailUser;
    await render(danger());
    await click(button("Excluir minha conta"));
    const del = submitButton;
    expect(del().disabled).toBe(true);
    await click(document.querySelector("#delete-understand"));
    type("#delete-confirm-word", "excluir");
    expect(del().disabled).toBe(true);
    type("#delete-password", "Senha@123");
    expect(del().disabled).toBe(false);
    await click(del());
    expect(m.signIn).toHaveBeenCalledWith({ email: "t@x.com", password: "Senha@123", options: {} });
    expect(m.del).toHaveBeenCalledWith({ data: { confirmation: "excluir" } });
    expect(m.signOut).toHaveBeenCalled();
    expect(m.navigate).toHaveBeenCalledWith({ to: "/auth", replace: true });
  });

  it("AbacatePay failure keeps the account and explains it", async () => {
    m.user = emailUser;
    m.del.mockRejectedValue(new Error("BILLING_CANCEL_FAILED"));
    await render(danger());
    await click(button("Excluir minha conta"));
    await click(document.querySelector("#delete-understand"));
    type("#delete-confirm-word", "EXCLUIR");
    type("#delete-password", "Senha@123");
    await click(submitButton());
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Nada foi excluído");
    expect(m.signOut).not.toHaveBeenCalled();
  });

  it("Google-only account without a recent sign-in must sign in again with Google", async () => {
    m.user = googleUser;
    m.session = { access_token: "x.e30.s" };
    await render(danger());
    await click(button("Excluir minha conta"));
    expect(button("Entrar novamente com o Google")).toBeTruthy();
    await click(document.querySelector("#delete-understand"));
    type("#delete-confirm-word", "EXCLUIR");
    expect(submitButton().disabled).toBe(true);
  });
});
