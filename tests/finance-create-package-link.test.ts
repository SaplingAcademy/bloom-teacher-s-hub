import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

const { Route } = await import("@/routes/_app.finance");
const validate = Route.options.validateSearch as (s: Record<string, unknown>) => unknown;

describe("Finance ?tab=packages&new=1 (Criar pacote from Students)", () => {
  it("keeps the packages tab and the create request across a refresh (string params)", () => {
    expect(validate({ tab: "packages", new: "1" })).toEqual({ tab: "packages", new: 1 });
    expect(validate({ tab: "packages", new: 1 })).toEqual({ tab: "packages", new: 1 });
  });

  it("ignores the create request outside the packages tab and keeps old links working", () => {
    expect(validate({ tab: "expenses", new: 1 })).toEqual({ tab: "expenses" });
    expect(validate({ new: 1 })).toEqual({});
    expect(validate({ tab: "packages" })).toEqual({ tab: "packages" });
    expect(validate({ tab: "packages", new: "yes" })).toEqual({ tab: "packages" });
    expect(validate({})).toEqual({});
  });

  it("both Criar pacote buttons share one navigation to the packages tab with the create form", () => {
    const src = readFileSync("src/routes/_app.students.tsx", "utf8");
    expect(src).toContain('const goToCreatePackage = () => navigate({ to: "/finance", search: { tab: "packages", new: 1 } });');
    // No other bare navigation to the Finance page is left in Students.
    expect(src).not.toContain('navigate({ to: "/finance" })');
    const createButtons = src.split('{tr("auditUi.createPackage")}').length - 1;
    expect(createButtons).toBe(2);
    expect(src.match(/goToCreatePackage\(\)/g)?.length).toBe(2);
    const prompt = src.slice(src.indexOf("NO PACKAGES PROMPT"), src.indexOf("ADD TYPE SELECTION MODAL"));
    expect(prompt).toContain("void goToCreatePackage();");
    // "Continuar sem pacote" still opens the pending new-student form.
    expect(prompt).toMatch(/continueWithoutAPackage/);
    expect(prompt).toMatch(/const open = pendingNewStudentOpenRef\.current;[\s\S]*open\?\.\(\);/);
  });
});
