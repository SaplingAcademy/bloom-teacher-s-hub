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
  PIX_MONTHLY_SAVINGS_CENTS,
  paymentMethodFromParam,
  paymentMethodToParam,
} from "../src/lib/billing/pro-plan";
import { landingTranslations } from "../src/lib/i18n-landing";

const norm = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ");

describe("Bloom Pro payment preference", () => {
  it("derives the Pix saving from the two real prices", () => {
    expect(PIX_MONTHLY_SAVINGS_CENTS).toBe(1020);
  });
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

  it("switches the Bloom Pro price and keeps the choice in the subscribe link", () => {
    act(() => root.render(createElement(ProPlanCard)));
    const text = () => norm(host.textContent);
    expect(text()).toContain("Até 60 alunos ativos");
    expect(text()).toMatch(/R\$ 78,80\/mês/);
    expect(text()).toMatch(/ou R\$ 89,00\/mês no cartão/);
    expect(text()).toMatch(/Economize R\$ 10,20 por mês no Pix Automático/);
    const link = () => host.querySelector("a")!.getAttribute("href");
    expect(link()).toBe("/assinatura?metodo=pix");
    expect(host.querySelector("a")!.textContent).toBe("Assinar Bloom Pro");

    const card = [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === "Cartão")!;
    act(() => card.click());
    expect(card.getAttribute("aria-checked")).toBe("true");
    expect(text()).toMatch(/R\$ 89,00\/mês/);
    expect(text()).toMatch(/ou R\$ 78,80\/mês no Pix Automático/);
    expect(link()).toBe("/assinatura?metodo=cartao");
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
      expect(landing).not.toMatch(/Premium|gratuit|grátis|free plan|for free|5 alunos|5 active/i);
    }
  });

  it("explains the monthly subscription with Pix Automático or card in the FAQ", () => {
    const faq = JSON.stringify(landingTranslations.pt.landing.faq);
    expect(faq).toContain("assinatura mensal");
    expect(faq).toContain("Pix Automático");
    expect(faq).toMatch(/cartão/);
  });
});
