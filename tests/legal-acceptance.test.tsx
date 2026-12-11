// @vitest-environment happy-dom
import { act, createElement, Suspense, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  forgetOAuthLegalIntent,
  isLegalSchemaMissing,
  LEGAL_PRIVACY_VERSION,
  LEGAL_MINORS_DECLARATION_VERSION,
  LEGAL_TERMS_VERSION,
  legalSignupMetadata,
  legalSourceFor,
  rememberOAuthLegalIntent,
  takeOAuthLegalIntent,
} from "../src/lib/legal-documents";
import { peekReturnTo, rememberReturnTo } from "../src/lib/post-auth-redirect";
import { TERMS_OF_USE } from "../src/lib/legal/terms-of-use";
import { PRIVACY_POLICY } from "../src/lib/legal/privacy-policy";
import { uiTranslations } from "../src/lib/i18n-ui";

const m = vi.hoisted(() => ({
  signUp: vi.fn(),
  oauth: vi.fn(),
  settings: vi.fn(),
  search: { mode: "signup" } as Record<string, string>,
  approved: true,
}));

vi.mock("@/lib/legal/status", () => ({
  get LEGAL_DOCUMENTS_APPROVED() {
    return m.approved;
  },
}));

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  createFileRoute: () => (options: Record<string, unknown>) => ({
    options,
    useSearch: () => m.search,
  }),
  useNavigate: () => vi.fn(),
}));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({
    user: null,
    loading: false,
    profile: null,
    error: null,
    setLocalUser: vi.fn(),
    signOut: vi.fn(),
  }),
}));
vi.mock("@/hooks/use-language", async () => {
  const { t } = await import("../src/lib/i18n");
  return { useLanguage: () => ({ t: (k: string) => t(k, "pt"), lang: "pt" }) };
});
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() } }));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({ select: () => ({ maybeSingle: m.settings }) }),
    auth: {
      getSession: async () => ({ data: { session: null }, error: null }),
      signUp: m.signUp,
      signInWithPassword: vi.fn(),
      resetPasswordForEmail: vi.fn(),
      signInWithOAuth: m.oauth,
      resend: vi.fn(),
      updateUser: vi.fn(),
      verifyOtp: vi.fn(),
      exchangeCodeForSession: vi.fn(),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
  },
}));

const AGE_CLAUSE = [
  "A criação de contas de professor, a contratação de assinaturas e a utilização da plataforma Bloom como titular da conta são permitidas exclusivamente a pessoas físicas com 18 (dezoito) anos completos ou mais.",
  "Ao criar uma conta ou contratar um plano, o usuário declara que possui a idade mínima exigida e capacidade legal para assumir as obrigações previstas nestes Termos.",
  "O usuário compromete-se a fornecer informações verdadeiras durante o cadastro. A Bloom poderá solicitar comprovação de elegibilidade quando houver necessidade legítima e, respeitada a legislação aplicável, restringir ou encerrar contas que não atendam aos requisitos de utilização.",
];

describe("legal documents", () => {
  const text = (doc: typeof TERMS_OF_USE) => JSON.stringify(doc);

  it("Terms carry the CNPJ and the exact minimum-age clause; no invented company data", () => {
    expect(text(TERMS_OF_USE)).toContain("58.651.939/0001-04");
    expect(text(TERMS_OF_USE)).toContain("IDADE MÍNIMA E CAPACIDADE PARA CONTRATAR");
    for (const paragraph of AGE_CLAUSE)
      expect(text(TERMS_OF_USE)).toContain(JSON.stringify(paragraph));
    expect(text(TERMS_OF_USE)).toContain("58.651.939 Natalia Caroline Dias dos Santos");
    expect(text(TERMS_OF_USE)).toContain("Avenida Roberto Conceição, 692");
    expect(text(PRIVACY_POLICY)).toContain("58.651.939/0001-04");
  });

  it("Terms and Privacy match the real operation (AbacatePay, R$ 89, 4-day card trial)", () => {
    const terms = text(TERMS_OF_USE);
    expect(terms).not.toMatch(/stripe/i);
    expect(terms).toContain("AbacatePay");
    expect(terms).toContain("R$ 89,00");
    expect(terms).toMatch(/4 \(quatro\) dias|4 dias/);
    expect(terms).not.toMatch(/sem cart[aã]o/i);
    expect(terms).not.toMatch(/45 dias/);
    const privacy = text(PRIVACY_POLICY);
    expect(privacy).not.toMatch(/stripe/i);
    expect(privacy).toContain("AbacatePay");
    expect(privacy).toContain("LGPD");
    expect(TERMS_OF_USE.updatedAt).toBe("Vigente a partir de 11/12/2026. Última atualização: 11/12/2026");
    expect(PRIVACY_POLICY.updatedAt).toBe("Vigente a partir de 08/12/2026. Última atualização: 08/12/2026");
    // approved clause: the teacher's commitment, explicitly not a parental authorization
    expect(terms).toContain(
      "Caso cadastre alunos menores de idade, você se compromete a informar seus pais ou responsáveis legais sobre o uso da plataforma e o tratamento dos dados necessários às atividades educacionais.",
    );
    expect(terms).toMatch(/não constitui nem substitui a autorização ou o consentimento dos pais ou responsáveis/);
    for (const doc of [TERMS_OF_USE, PRIVACY_POLICY]) {
      expect(JSON.stringify(doc)).not.toMatch(/\[A DEFINIR|Minuta|MINUTA/);
      const body = JSON.stringify(doc.sections);
      expect(body).toContain("Cambé/PR");
      expect(body).toContain("contato.bloomtool@gmail.com");
      expect(body).not.toContain("contato@bloomtool.com.br");
      expect(body).not.toMatch(/quando disponível|Pix Automático/);
      expect(body).toContain("Excluir minha conta");
      expect(body).not.toContain("[A DEFINIR");
      expect(body).not.toContain("[REVISAR");
      // no promise of features that do not exist
      expect(body).not.toMatch(/exportar (os|seus) dados|Exportar meus dados/i);
    }
    expect(privacy).toContain("Estados Unidos");
  });

  it("labels the source and detects a missing schema", () => {
    expect(legalSourceFor({ invited_at: "2026-12-08", app_metadata: { provider: "email" } })).toBe(
      "invite",
    );
    expect(legalSourceFor({ app_metadata: { provider: "google" } })).toBe("oauth");
    expect(legalSourceFor({ app_metadata: { provider: "email" } })).toBe("app");
    expect(isLegalSchemaMissing({ code: "PGRST202" })).toBe(true);
    expect(isLegalSchemaMissing({ code: "42501", message: "LEGAL_VERSION_MISMATCH" })).toBe(false);
  });

  it("e-mail sign-up declares only the document versions; the database sets user and time", () => {
    expect(legalSignupMetadata()).toEqual({
      bloom_legal: {
        accepted: true,
        terms_version: LEGAL_TERMS_VERSION,
        privacy_version: LEGAL_PRIVACY_VERSION,
        minors_declaration_version: LEGAL_MINORS_DECLARATION_VERSION,
      },
    });
  });

  it("a Google intent is honoured once and only for the current versions", () => {
    rememberOAuthLegalIntent();
    expect(takeOAuthLegalIntent()).toBe(true);
    expect(takeOAuthLegalIntent()).toBe(false); // consumed
    sessionStorage.setItem("bloom.legal.oauthIntent", "2020-01-01|2020-01-01");
    expect(takeOAuthLegalIntent()).toBe(false);
    rememberOAuthLegalIntent();
    forgetOAuthLegalIntent();
    expect(takeOAuthLegalIntent()).toBe(false);
  });

  it("every legal UI key exists in pt and en", () => {
    const pt = (uiTranslations.pt as unknown as Record<string, Record<string, string>>).legal;
    const en = (uiTranslations.en as unknown as Record<string, Record<string, string>>).legal;
    expect(Object.keys(pt).sort()).toEqual(Object.keys(en).sort());
    // approved wording, verbatim (Terms + one-time declaration about students under 18)
    expect(`${pt.acceptPrefix}${pt.terms}${pt.and}${pt.privacy}${pt.acceptSuffixMinors}`).toBe(
      "Li e concordo com os Termos de Uso e a Política de Privacidade da Bloom. Caso cadastre alunos menores de idade, comprometo-me a informar seus pais ou responsáveis legais sobre o uso da plataforma e o tratamento dos dados necessários às atividades educacionais.",
    );
    // once the declaration is recorded, a later Terms version asks for the documents only
    expect(`${pt.acceptPrefix}${pt.terms}${pt.and}${pt.privacy}${pt.acceptSuffixTerms}`).toBe(
      "Li e concordo com os Termos de Uso e a Política de Privacidade da Bloom.",
    );
  });

  it("the signup trigger and RPC never trust browser user ids or timestamps", () => {
    const sql = readFileSync("docs/migrations/20261216120000_legal_acceptance_manual.sql", "utf8");
    expect(sql).toMatch(/auth\.uid\(\)/);
    expect(sql).not.toMatch(/raw_user_meta_data[^;]*accepted_at/);
  });
});

describe("public sign-up form", () => {
  let host: HTMLDivElement;
  let root: Root;
  const flush = async () => {
    for (let i = 0; i < 6; i++) await act(async () => await new Promise((r) => setTimeout(r, 0)));
  };

  async function render() {
    window.history.replaceState(null, "", "/auth?mode=signup");
    vi.resetModules();
    const { Route } = await import("../src/routes/auth");
    const Page = (
      Route as unknown as {
        options: { component: ComponentType & { preload?: () => Promise<void> } };
      }
    ).options.component;
    await Page.preload?.();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () =>
      root.render(createElement(Suspense, { fallback: null }, createElement(Page))),
    );
    await flush();
  }
  const type = (id: string, value: string) => {
    const input = host.querySelector<HTMLInputElement>(`#${id}`)!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const fill = () => {
    type("email", "new.teacher@example.com");
    type("password", "Senha@123");
    type("confirmPassword", "Senha@123");
  };
  const click = async (el: Element | null | undefined) => {
    await act(async () => (el as HTMLElement).click());
    await flush();
  };
  const submitButton = () => host.querySelector('button[type="submit"]');
  const googleButton = () =>
    [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Google"));

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.stubEnv("VITE_TURNSTILE_SITE_KEY", "");
    sessionStorage.clear();
    m.approved = true;
    m.signUp.mockReset().mockResolvedValue({ data: { user: { id: "u" } }, error: null });
    m.oauth.mockReset().mockResolvedValue({ error: null });
    m.settings.mockReset().mockResolvedValue({
      data: { terms_version: LEGAL_TERMS_VERSION, privacy_version: LEGAL_PRIVACY_VERSION },
      error: null,
    });
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllEnvs();
  });

  it("login never shows the chosen plan/price, but keeps the choice saved; sign-up still shows it", async () => {
    rememberReturnTo("/assinatura?metodo=cartao");
    m.search = { mode: "login" };
    try {
      await render();
      expect(host.textContent).toContain("É um prazer ter você aqui!");
      expect(host.querySelector('[data-testid="auth-picked-plan"]')).toBeNull();
      expect(host.textContent).not.toContain("Plano escolhido");
      expect(host.textContent).not.toContain("R$");
      expect(googleButton()).toBeTruthy();
      expect(peekReturnTo()).toEqual({ to: "/assinatura", metodo: "cartao" });
    } finally {
      m.search = { mode: "signup" };
    }
    act(() => root.unmount());
    host.remove();
    await render();
    expect(host.querySelector('[data-testid="auth-picked-plan"]')?.textContent).toContain("Plano escolhido");
  });

  it("keeps the sign-up-closed notice while the legal schema is not applied", async () => {
    m.settings.mockResolvedValue({
      data: null,
      error: { code: "PGRST205", message: "Could not find the table" },
    });
    await render();
    expect(host.querySelector('[role="checkbox"]')).toBeNull();
    expect(host.textContent).toContain("Cadastro em breve");
    expect(host.textContent).not.toContain("Closed Alpha");
  });

  it("keeps the sign-up-closed notice while the legal texts are drafts, even with the schema applied", async () => {
    m.approved = false;
    await render();
    expect(host.querySelector('[role="checkbox"]')).toBeNull();
    expect(host.textContent).toContain("Cadastro em breve");
    expect(host.textContent).not.toContain("Closed Alpha");
    expect(m.settings).not.toHaveBeenCalled();
  });

  it("greets the teacher (no Closed Alpha) and shows the password rules as a simple check list", async () => {
    await render();
    expect(host.textContent).toContain("Boas-vindas à Bloom");
    expect(host.textContent).not.toContain("Closed Alpha");
    const rules = [...host.querySelectorAll("#password-rules li")];
    expect(rules).toHaveLength(5);
    expect(rules[0].textContent).toContain("Mínimo de 8 caracteres: Pendente");
    expect(rules.every((li) => li.getAttribute("data-met") === "false")).toBe(true);
    // no pill/box styling anymore
    expect(rules.some((li) => /rounded-full|bg-/.test(li.className))).toBe(false);
    fill(); // a valid password satisfies every rule (same checks as before)
    const met = [...host.querySelectorAll("#password-rules li")];
    expect(met.every((li) => li.textContent?.includes("Atendido") && li.getAttribute("data-met") === "true")).toBe(true);
  });

  it("stacks password and confirmation and shows the acceptance box with the minors declaration (unchecked)", async () => {
    await render();
    const password = host.querySelector("#password")!;
    const confirm = host.querySelector("#confirmPassword")!;
    // not side by side: no multi-column grid holds both fields
    for (let el = password.parentElement; el && el.tagName !== "FORM"; el = el.parentElement)
      expect(el.contains(confirm) && /grid-cols-2/.test(el.className)).toBe(false);
    expect(password.compareDocumentPosition(confirm) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const box = host.querySelector("#legal-accept")!;
    expect(box.getAttribute("aria-checked")).toBe("false");
    expect(host.textContent).toContain("comprometo-me a informar seus pais ou responsáveis legais");
    expect(host.textContent).not.toContain("Antes de começar, você vai ler e aceitar");
    const links = [...host.querySelectorAll("form a")].map((a) => a.getAttribute("href"));
    expect(links).toEqual(["/termos", "/privacidade"]);
  });

  it("e-mail sign-up requires the box", async () => {
    await render();
    fill();
    await click(submitButton());
    expect(m.signUp).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Marque o aceite dos Termos e da Política para criar sua conta.");
  });

  it("signs up with e-mail confirmation declaring the accepted versions", async () => {
    await render();
    fill();
    await click(host.querySelector("#legal-accept"));
    await click(submitButton());
    expect(m.signUp).toHaveBeenCalledWith({
      email: "new.teacher@example.com",
      password: "Senha@123",
      options: {
        emailRedirectTo: `${window.location.origin}/auth`,
        data: legalSignupMetadata(),
      },
    });
    expect(sessionStorage.getItem("bloom.confirmation.email")).toBe("new.teacher@example.com");
  });

  it("still validates the password before signing up", async () => {
    await render();
    fill();
    await click(host.querySelector("#legal-accept"));
    type("password", "fraca");
    type("confirmPassword", "fraca");
    await click(submitButton());
    expect(m.signUp).not.toHaveBeenCalled();
  });

  it("Google sign-up never waits for the box; unticked leaves no acceptance behind", async () => {
    await render();
    await click(googleButton());
    expect(m.oauth).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem("bloom.legal.oauthIntent")).toBeNull();
    expect(host.textContent).not.toContain("Marque o aceite");
  });

  it("a box ticked before Google is carried to the first-access screen (not asked twice)", async () => {
    await render();
    await click(host.querySelector("#legal-accept"));
    await click(googleButton());
    expect(m.oauth).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem("bloom.legal.oauthIntent")).toBe(
      `${LEGAL_TERMS_VERSION}|${LEGAL_PRIVACY_VERSION}|${LEGAL_MINORS_DECLARATION_VERSION}`,
    );
  });
});
