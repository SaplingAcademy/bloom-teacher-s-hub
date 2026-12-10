// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, search, children, ...rest }: { to: string; search?: Record<string, string>; children: unknown }) =>
    createElement("a", { href: `${to}?${new URLSearchParams(search).toString()}`, ...rest }, children as never),
}));
vi.mock("@/hooks/use-language", async () => {
  const { t } = await import("../src/lib/i18n");
  return { useLanguage: () => ({ t: (key: string) => t(key, "pt"), lang: "pt" }) };
});

import { ProPlanCard, SchoolsPlanCard } from "../src/components/landing/PricingPlans";
import {
  paymentMethodFromParam,
  paymentMethodToParam,
} from "../src/lib/billing/pro-plan";
import { landingTranslations } from "../src/lib/i18n-landing";

const norm = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ");

describe("Bloom Pro payment preference", () => {
  it("maps ?metodo= safely and ignores anything else", () => {
    expect(paymentMethodFromParam("pix")).toBe("PIX");
    expect(paymentMethodFromParam("cartao")).toBe("CARD");
    expect(paymentMethodFromParam("PIX")).toBeNull();
    expect(paymentMethodFromParam("__proto__")).toBeNull();
    expect(paymentMethodFromParam(undefined)).toBeNull();
    expect(paymentMethodToParam("CARD")).toBe("cartao");
  });
});

describe("landing plans", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("offers card-only Bloom Pro with the 4-day trial and opens sign-up with the plan remembered", () => {
    act(() => root.render(createElement(ProPlanCard)));
    const text = norm(host.textContent);
    expect(text).toContain("Até 60 alunos ativos");
    expect(text).toContain("4 dias grátis");
    expect(text).toMatch(/R\$ 89,00\/mês/);
    expect(text).toMatch(/Cartão obrigatório/);
    expect(text).not.toMatch(/78,80|Pix|Economize/);
    expect(host.querySelector('[role="radiogroup"]')).toBeNull();
    const a = host.querySelector("a")!;
    // sign-up first; the allowlisted destination brings the teacher to /assinatura after onboarding
    expect(a.getAttribute("href")).toBe(
      `/auth?${new URLSearchParams({ mode: "signup", next: "/assinatura?metodo=cartao" })}`,
    );
    expect(a.textContent).toBe("Começar 4 dias grátis");
  });

  it("asks schools for a quote on WhatsApp, without promising multi-user features", () => {
    act(() => root.render(createElement(SchoolsPlanCard)));
    expect(norm(host.textContent)).toContain("Sob consulta");
    const a = host.querySelector("a")!;
    const url = new URL(a.getAttribute("href")!);
    expect(url.origin + url.pathname).toBe("https://wa.me/5543984161384");
    expect(url.searchParams.get("text")).toBe("Olá! Gostaria de solicitar um orçamento do Bloom Escolas.");
    expect(a.getAttribute("rel")).toContain("noopener");
  });

  it("has no commercial reference to a free plan or the old Premium anywhere on the landing", () => {
    for (const lang of ["pt", "en"] as const) {
      const landing = JSON.stringify(landingTranslations[lang].landing);
      expect(landing).not.toMatch(/Premium|gratuit|plano grátis|free plan|for free|5 alunos|5 active/i);
    }
  });

  it("explains the card subscription and the 4-day trial in the FAQ", () => {
    const faq = JSON.stringify(landingTranslations.pt.landing.faq);
    expect(faq).toContain("assinatura mensal");
    expect(faq).toContain("4 dias de teste grátis");
    expect(faq).toContain("R$ 89,00");
    expect(faq).not.toContain("Pix");
  });
});
