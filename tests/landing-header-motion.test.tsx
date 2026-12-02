// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...rest }: { to: string; children: unknown }) => createElement("a", { href: to, ...rest }, children as never),
}));
vi.mock("@/hooks/use-language", async () => {
  const { t } = await import("../src/lib/i18n");
  return { useLanguage: () => ({ t: (key: string) => t(key, "pt"), lang: "pt", setLanguage: () => {} }) };
});

import { LandingPage } from "../src/components/landing/LandingPage";

describe("landing smart header motion", () => {
  it("animates the CSS property its translate-* classes actually set", () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(createElement(LandingPage)));
    const classes = host.querySelector("header")!.className.split(/\s+/);
    // Tailwind v4 translate-y-* utilities set `translate`, not `transform`: transitioning only `transform`
    // made the header jump between visible and hidden with no slide (PR #152).
    expect(classes).toContain("translate-y-0");
    const transition = classes.find((c) => c.startsWith("transition-["))!;
    expect(transition.slice("transition-[".length, -1).split(",")).toContain("translate");
    expect(classes).toContain("duration-300");
    expect(classes).toContain("ease-[cubic-bezier(0.22,1,0.36,1)]");
    expect(classes).toContain("motion-reduce:transition-none");
    act(() => root.unmount());
    host.remove();
  });
});
