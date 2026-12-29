// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Supabase stub: the signed-in user (or none) and profiles.locale; records every profile write.
const db = vi.hoisted(() => ({ user: null as null | { id: string }, locale: null as string | null, updates: [] as unknown[] }));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getUser: async () => ({ data: { user: db.user } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    from: () => {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.maybeSingle = async () => ({ data: db.user ? { locale: db.locale } : null, error: null });
      chain.update = (payload: unknown) => { db.updates.push(payload); return chain; };
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ error: null });
      return chain;
    },
  },
}));
import { LanguageProvider, useLanguage } from "../src/hooks/use-language";

let root: Root | undefined;
let api: ReturnType<typeof useLanguage>;
function Probe() {
  api = useLanguage();
  return createElement("p", { "data-testid": "probe" }, `${api.lang}|${api.t("nav.today")}`);
}
const setBrowserLanguages = (langs: string[]) => {
  Object.defineProperty(window.navigator, "languages", { value: langs, configurable: true });
  Object.defineProperty(window.navigator, "language", { value: langs[0], configurable: true });
};
async function mount() {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(createElement(LanguageProvider, null, createElement(Probe))));
  for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
}
const shown = () => document.querySelector("[data-testid=probe]")!.textContent!.split("|")[0];

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = "";
  localStorage.clear();
  db.user = null; db.locale = null; db.updates.length = 0;
  setBrowserLanguages(["en-US", "en"]);
});
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = undefined; });

describe("LanguageProvider — pt-BR by default", () => {
  it("a new visitor with an English browser (invite, /auth) sees pt-BR and <html lang=pt-BR>", async () => {
    await mount();
    expect(shown()).toBe("pt");
    expect(document.documentElement.lang).toBe("pt-BR");
    expect(db.updates).toEqual([]);
  });

  it("an old automatic 'en' left on the device (not a manual choice) no longer wins", async () => {
    localStorage.setItem("bloom.dashboard.lang", "en");
    await mount();
    expect(shown()).toBe("pt");
  });

  it("signed-in new teacher without profiles.locale stays in pt-BR and nothing is written to the profile", async () => {
    db.user = { id: "t1" };
    await mount();
    expect(shown()).toBe("pt");
    expect(db.updates).toEqual([]);
  });

  it("existing teacher with profiles.locale = en-US keeps English (never overwritten)", async () => {
    db.user = { id: "t1" };
    db.locale = "en-US";
    await mount();
    expect(shown()).toBe("en");
    expect(document.documentElement.lang).toBe("en");
    expect(db.updates).toEqual([]);
  });

  it("a manual choice of English on this device is kept across pages, before and after sign-in", async () => {
    localStorage.setItem("bloom.dashboard.lang", "en");
    localStorage.setItem("bloom.dashboard.lang.manual", "1");
    await mount();
    expect(shown()).toBe("en");
    await act(async () => root!.unmount());
    db.user = { id: "t1" }; // signed in afterwards, profile without locale
    await mount();
    expect(shown()).toBe("en");
  });

  it("switching to English stays voluntary: setLang saves it on the device and in the profile", async () => {
    db.user = { id: "t1" };
    await mount();
    expect(shown()).toBe("pt");
    await act(async () => { await api.setLang("en"); });
    expect(shown()).toBe("en");
    expect(localStorage.getItem("bloom.dashboard.lang.manual")).toBe("1");
    expect(db.updates).toEqual([{ locale: "en-US" }]);
  });
});
