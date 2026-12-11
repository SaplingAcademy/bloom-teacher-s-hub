import { ExternalLink, MapPin, Video } from "lucide-react";
import { lessonLocationView } from "@/lib/lesson-delivery";
import { cn } from "@/lib/utils";

type Props = {
  mode: string | null | undefined;
  link: string | null | undefined;
  /** Translated "Join call" label. */
  label: string;
  className?: string;
};

/**
 * Compact link/location line for a lesson or schedule slot. "Join call" only for Online slots with
 * a valid link; In person never shows a call link (a non-link place text is shown instead).
 */
export function LessonLocationLine({ mode, link, label, className }: Props) {
  const view = lessonLocationView(mode, link);
  if (!view) return null;
  if (view.kind === "place") {
    return (
      <p
        className={cn("flex items-center gap-1 text-[0.6875rem] opacity-75", className)}
        data-testid="lesson-location-place"
      >
        <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{view.text}</span>
      </p>
    );
  }
  return (
    <p className={cn("flex items-center gap-1 text-[0.6875rem]", className)}>
      <a
        href={view.url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        data-testid="lesson-join-call"
        className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
      >
        <Video className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {label}
        <ExternalLink className="h-3 w-3" aria-hidden="true" />
      </a>
    </p>
  );
}
