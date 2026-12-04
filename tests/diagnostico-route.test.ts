import { describe, expect, it } from "vitest";
import { isRedirect } from "@tanstack/react-router";
import { Route } from "../src/routes/diagnostico";

describe("/diagnostico (removed)", () => {
  it("redirects old links to the app instead of showing the questionnaire", () => {
    const beforeLoad = Route.options.beforeLoad as unknown as () => void;
    let thrown: unknown;
    try {
      beforeLoad();
    } catch (error) {
      thrown = error;
    }
    expect(isRedirect(thrown)).toBe(true);
    expect((thrown as { options: { to: string } }).options.to).toBe("/");
    expect(Route.options.component).toBeUndefined();
  });
});
