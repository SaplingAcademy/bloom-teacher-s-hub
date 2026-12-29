import { describe, expect, it } from "vitest";
import {
  isNavItemClosed,
  isRestrictedNavItem,
  RESTRICTED_NAV_IDS,
  RESTRICTED_REDIRECT_TO,
  restrictedModuleForPath,
  restrictedRouteDecision,
} from "../src/lib/restricted-modules";
import { getNavGroups, navSections } from "../src/lib/navigation";

describe("restricted modules (Community, Bloom Academy)", () => {
  it("closes exactly Community and Academy, and only for non super_admins", () => {
    expect(RESTRICTED_NAV_IDS).toEqual(["community", "academy"]);
    expect(isNavItemClosed("community", false)).toBe(true);
    expect(isNavItemClosed("academy", false)).toBe(true);
    expect(isNavItemClosed("community", true)).toBe(false);
    expect(isNavItemClosed("academy", true)).toBe(false);
    for (const id of ["today", "students", "resources", "games", "finance", "growth", "workspaceHub"]) {
      expect(isRestrictedNavItem(id)).toBe(false);
    }
  });

  it("keeps both items in the menu (greyed out by the menus), with their routes", () => {
    const menuIds = getNavGroups().flatMap((g) => g.items.map((i) => i.id));
    expect(menuIds).toEqual(expect.arrayContaining(["community", "academy"]));
    const byId = Object.fromEntries(navSections.flatMap((s) => s.items).map((i) => [i.id, i]));
    expect(byId.community.to).toBe("/community");
    expect(byId.academy.to).toBe("/academy");
  });

  it("matches the module pages and every page under them, nothing else", () => {
    expect(restrictedModuleForPath("/community")).toBe("community");
    expect(restrictedModuleForPath("/community/contacts")).toBe("community");
    expect(restrictedModuleForPath("/academy")).toBe("academy");
    expect(restrictedModuleForPath("/academy/course/abc")).toBe("academy");
    expect(restrictedModuleForPath("/academy/lesson/abc")).toBe("academy");
    for (const p of ["/", "/communityx", "/academyx", "/students", "/resources/community", "/jogos"]) {
      expect(restrictedModuleForPath(p)).toBeNull();
    }
  });

  it("redirects regular users to the Overview, waits while the role loads, fails closed on errors", () => {
    expect(RESTRICTED_REDIRECT_TO).toBe("/");
    const d = (module: "community" | "academy" | null, isSuperAdmin: boolean, roleLoading = false, roleError = false) =>
      restrictedRouteDecision({ module, isSuperAdmin, roleLoading, roleError });
    expect(d(null, false)).toBe("allow");
    expect(d("community", false)).toBe("redirect");
    expect(d("academy", false)).toBe("redirect");
    expect(d("community", true)).toBe("allow");
    expect(d("academy", true)).toBe("allow");
    expect(d("academy", false, true)).toBe("wait");
    expect(d("academy", true, false, true)).toBe("redirect");
  });
});
