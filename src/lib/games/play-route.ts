/**
 * The teacher's play tab (/jogos/$gameId/jogar) is immersive: the authenticated layout still runs
 * every gate (session, legal acceptance, onboarding, subscription) but renders only the page, with
 * no platform header, menus or modals. Pure so the shell decision stays testable.
 */
export const isImmersivePlayRoute = (pathname: string) => /^\/jogos\/[^/]+\/jogar\/?$/.test(pathname);

/** Link props that open the play tab in a new browser tab, straight from the click (no pop-up blocker). */
export const NEW_TAB = { target: "_blank", rel: "noopener noreferrer" } as const;
