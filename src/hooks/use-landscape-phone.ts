import { useSyncExternalStore } from "react";

/**
 * A phone held sideways: landscape orientation, a touch-first pointer and a short viewport. The height
 * cap (phones in landscape are ~320–440px tall; tablets start around 600px) keeps tablets out without
 * relying on a minimum width, and `pointer: coarse` keeps short desktop windows out. Never forces a rotation.
 */
export const LANDSCAPE_PHONE_QUERY = "(orientation: landscape) and (pointer: coarse) and (max-height: 540px)";

function subscribe(onChange: () => void) {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const media = window.matchMedia(LANDSCAPE_PHONE_QUERY);
  media.addEventListener?.("change", onChange);
  // Some mobile browsers only report the rotation through resize/orientationchange.
  window.addEventListener("orientationchange", onChange);
  window.addEventListener("resize", onChange);
  return () => {
    media.removeEventListener?.("change", onChange);
    window.removeEventListener("orientationchange", onChange);
    window.removeEventListener("resize", onChange);
  };
}

export const isLandscapePhone = () => typeof window !== "undefined" && Boolean(window.matchMedia?.(LANDSCAPE_PHONE_QUERY).matches);

/** True while the device is a phone in landscape (see LANDSCAPE_PHONE_QUERY); false on the server. */
export function useLandscapePhone(): boolean {
  return useSyncExternalStore(subscribe, isLandscapePhone, () => false);
}
