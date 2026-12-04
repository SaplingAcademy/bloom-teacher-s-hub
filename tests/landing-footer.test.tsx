// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  Link: ({ to, search, children, ...rest }: { to: string; search?: Record<string, string>; children: unknown }) =>
    createElement("a", { href: `${to}?${new URLSearchParams(search).toString()}`, ...rest }, children as never),
}));
vi.mock("@/hooks/use-language", async () => {
  const { t } = await import("../src/lib/i18n");
  return { useLanguage: () => ({ t: (key: string) => t(key, "pt"), lang: "pt" }) };
});

import { BLOOM_CNPJ, Footer } from "../src/components/landing/LandingPage";

describe("landing footer", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root.render(createElement(Footer)));
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("shows the CNPJ discreetly in the bottom row, next to the copyright", () => {
    expect(BLOOM_CNPJ).toBe("58.651.939/0001-04");
    const cnpj = host.querySelector('[data-testid="footer-cnpj"]')!;
    expect(cnpj.textContent).toBe("CNPJ 58.651.939/0001-04");
    expect(cnpj.className).toContain("text-xs");
    const bottom = cnpj.parentElement!;
    expect(bottom.textContent).toContain("Todos os direitos reservados.");
    expect(bottom.className).toContain("flex-col"); // stacked on phones
    expect(bottom.className).toContain("sm:flex-row"); // one line on wider screens
    expect(bottom).toBe(host.querySelector("footer")!.lastElementChild);
  });

  it("keeps the existing links", () => {
    const hrefs = [...host.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("https://wa.me/5543984161384");
    expect(hrefs).toContain("/auth?mode=login");
    expect(hrefs).toContain("/auth?mode=signup");
    expect(hrefs.filter((h) => h?.startsWith("#")).length).toBeGreaterThan(0);
  });
});
