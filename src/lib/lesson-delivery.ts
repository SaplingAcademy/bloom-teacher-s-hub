/**
 * Lesson delivery mode ("Modalidade das aulas") and call-link display rules.
 *
 * The mode lives on each recurring slot (`student_schedules.delivery_mode`, `class_schedules.delivery_mode`)
 * and is copied to every occurrence (`calendar_events.delivery_mode`); the link lives next to it
 * (`meeting_url` / `location_link`). The mode decides; a saved link never makes a lesson online:
 * - In person: no call link is shown or required. A saved link is kept untouched (switching back to
 *   Online reuses it) but never displayed; non-link text (a legacy address) is shown as a place.
 * - Online: the link is optional; "Join call" appears only for a valid http(s) link.
 */
import { normalizeMeetingUrl, type DeliveryMode } from "@/lib/student-schedules";

export type { DeliveryMode };

/** Stored values ("In person", legacy catalog spellings) → canonical mode. Unknown/NULL keeps the existing Online default. */
export function normalizeDeliveryMode(value: string | null | undefined): DeliveryMode {
  const key = (value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, " ");
  return key === "in person" || key === "presencial" ? "In person" : "Online";
}

/** Whether the call-link field belongs in the form for this mode. */
export function showsMeetingLinkField(mode: string | null | undefined): boolean {
  return normalizeDeliveryMode(mode) === "Online";
}

/** Valid http(s) call link (bare hosts get https://), or null. */
export function validMeetingUrl(link: string | null | undefined): string | null {
  const result = normalizeMeetingUrl(link);
  return result.ok ? result.value : null;
}

export type LessonLocationView =
  | { kind: "join"; url: string }
  | { kind: "place"; text: string }
  | null;

/** What a lesson card/detail may show for its link/location field. */
export function lessonLocationView(
  mode: string | null | undefined,
  link: string | null | undefined,
): LessonLocationView {
  const text = (link ?? "").trim();
  if (!text) return null;
  const url = validMeetingUrl(text);
  const looksLikeLink = Boolean(url) || /^[a-z][a-z0-9+.-]*:/i.test(text);
  if (normalizeDeliveryMode(mode) === "In person")
    return looksLikeLink ? null : { kind: "place", text };
  if (url) return { kind: "join", url };
  return looksLikeLink ? null : { kind: "place", text };
}
