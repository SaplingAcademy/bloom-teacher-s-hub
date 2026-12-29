/**
 * Modules temporarily closed to teachers ("Em breve"): Community and Bloom Academy.
 *
 * Presentation + navigation rule only (pure, no reads):
 * - the menus show them greyed out with the "Soon" badge and without a link;
 * - their pages (direct URL, old links, notifications) send regular users to the Overview ("/");
 * - super_admins keep full access for maintenance and tests.
 * Nothing is deleted: routes, pages, data and the database rules stay as they are (Academy's server
 * functions keep validating the role on their own). To reopen a module, remove its id from
 * RESTRICTED_NAV_IDS.
 */
export const RESTRICTED_NAV_IDS = ["community", "academy"] as const;
export type RestrictedModuleId = (typeof RESTRICTED_NAV_IDS)[number];

const RESTRICTED_PATHS: Record<RestrictedModuleId, string> = {
  community: "/community",
  academy: "/academy",
};

export function isRestrictedNavItem(id: string): id is RestrictedModuleId {
  return (RESTRICTED_NAV_IDS as readonly string[]).includes(id);
}

/** The menu item is closed for this user (greyed out, "Soon" badge, no link). */
export function isNavItemClosed(id: string, isSuperAdmin: boolean): boolean {
  return isRestrictedNavItem(id) && !isSuperAdmin;
}

/** Which restricted module a path belongs to (the page itself and every page under it). */
export function restrictedModuleForPath(pathname: string): RestrictedModuleId | null {
  for (const id of RESTRICTED_NAV_IDS) {
    const base = RESTRICTED_PATHS[id];
    if (pathname === base || pathname.startsWith(`${base}/`)) return id;
  }
  return null;
}

export type RestrictedRouteDecision = "allow" | "wait" | "redirect";

/**
 * allow: not a restricted page, or a confirmed super_admin; wait: role still loading on a restricted
 * page (nothing of the module renders); redirect: everyone else, including a failed role read (fail
 * closed: an unreadable role never opens the module).
 */
export function restrictedRouteDecision(input: {
  module: RestrictedModuleId | null;
  isSuperAdmin: boolean;
  roleLoading: boolean;
  roleError: boolean;
}): RestrictedRouteDecision {
  if (!input.module) return "allow";
  if (input.roleLoading) return "wait";
  if (input.roleError) return "redirect";
  return input.isSuperAdmin ? "allow" : "redirect";
}

/** Where regular users go: the Overview. */
export const RESTRICTED_REDIRECT_TO = "/";
