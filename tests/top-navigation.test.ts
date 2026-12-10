import { describe, expect, it } from "vitest";
import { getNavGroups, hiddenNavItems, isNavItemActive, navSections, studentPortalNavItem } from "../src/lib/navigation";

describe("top navigation (mega menu groups)", () => {
  it("shows every module exactly once, nothing removed", () => {
    const ids = getNavGroups().flatMap((g) => g.items.map((i) => i.id));
    const all = navSections.flatMap((s) => s.items.map((i) => i.id));
    expect([...ids].sort()).toEqual([...all].sort());
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("distributes the modules in the three requested columns, in order", () => {
    expect(getNavGroups().map((g) => [g.id, g.items.map((i) => i.id)])).toEqual([
      ["management", ["today", "calendar", "students", "leads"]],
      ["business", ["finance", "growth", "workspaceHub"]],
      ["resources", ["resources", "games", "community", "academy", "marketplace"]],
    ]);
  });

  it("never drops a module missing from the groups (appended to the last column)", () => {
    const extra = { id: "extra", label: "Extra", to: "/extra", icon: navSections[0].items[0].icon, description: "" };
    const groups = getNavGroups([...navSections, { id: "x", label: "X", items: [extra] }]);
    expect(groups.at(-1)!.items.at(-1)!.id).toBe("extra");
  });

  it("uses the same active rule as before", () => {
    const byId = Object.fromEntries(navSections.flatMap((s) => s.items).map((i) => [i.id, i]));
    expect(isNavItemActive(byId.today, "/")).toBe(true);
    expect(isNavItemActive(byId.today, "/students")).toBe(false);
    expect(isNavItemActive(byId.students, "/students/abc")).toBe(true);
    expect(isNavItemActive(byId.marketplace, "/marketplace")).toBe(false);
  });

  it("My Contacts is no longer a menu entry: it is a tab inside Community", () => {
    const byId = Object.fromEntries(navSections.flatMap((s) => s.items).map((i) => [i.id, i]));
    expect(byId.contacts).toBeUndefined();
    expect(isNavItemActive(byId.community, "/community")).toBe(true);
  });

  it("Placement is temporarily hidden from the menus but kept defined to restore later", () => {
    const menuIds = [...getNavGroups().flatMap((g) => g.items), ...navSections.flatMap((s) => s.items)].map((i) => i.id);
    expect(menuIds).not.toContain("placement");
    expect(hiddenNavItems.map((i) => [i.id, i.to])).toEqual([["placement", "/placement"]]);
  });

  it("Student Portal is hidden by default and shown right after Workspace only when authorized", () => {
    const ids = (opts?: { studentPortal?: boolean }) => getNavGroups(undefined, opts).map((g) => [g.id, g.items.map((i) => i.id)]);
    expect(ids().flat(2)).not.toContain("studentPortal");
    expect(ids({ studentPortal: false })).toEqual(ids());
    expect(ids({ studentPortal: true })).toEqual([
      ["management", ["today", "calendar", "students", "leads"]],
      ["business", ["finance", "growth", "workspaceHub", "studentPortal"]],
      ["resources", ["resources", "games", "community", "academy", "marketplace"]],
    ]);
    expect(navSections.flatMap((s) => s.items).map((i) => i.id)).not.toContain("studentPortal");
    expect(studentPortalNavItem.to).toBe("/portal-aluno");
    expect(isNavItemActive(studentPortalNavItem, "/portal-aluno")).toBe(true);
  });
});
