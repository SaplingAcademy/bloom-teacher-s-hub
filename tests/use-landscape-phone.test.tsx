// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { LANDSCAPE_PHONE_QUERY, isLandscapePhone, useLandscapePhone } from "../src/hooks/use-landscape-phone";

let matches = false;
const listeners = new Set<() => void>();
Object.defineProperty(window, "matchMedia", { configurable: true, value: (query: string) => ({
  media: query, get matches() { return query === LANDSCAPE_PHONE_QUERY && matches; },
  addEventListener: (_: string, fn: () => void) => listeners.add(fn), removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
}) });

afterEach(() => { matches = false; document.body.innerHTML = ""; });

describe("useLandscapePhone", () => {
  it("never relies on width alone: orientation, coarse pointer and a phone-sized height", () => {
    expect(LANDSCAPE_PHONE_QUERY).toContain("orientation: landscape");
    expect(LANDSCAPE_PHONE_QUERY).toContain("pointer: coarse");
    expect(LANDSCAPE_PHONE_QUERY).toContain("max-height");
    expect(LANDSCAPE_PHONE_QUERY).not.toContain("min-width");
  });

  it("follows rotation through media changes and resize events", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const seen: boolean[] = [];
    const Probe = () => { seen.push(useLandscapePhone()); return null; };
    const root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root.render(createElement(Probe)));
    expect(seen.at(-1)).toBe(false);
    matches = true;
    await act(async () => { listeners.forEach((fn) => fn()); });
    expect(seen.at(-1)).toBe(true);
    expect(isLandscapePhone()).toBe(true);
    matches = false;
    await act(async () => { window.dispatchEvent(new Event("resize")); });
    expect(seen.at(-1)).toBe(false);
    await act(async () => root.unmount());
  });
});
