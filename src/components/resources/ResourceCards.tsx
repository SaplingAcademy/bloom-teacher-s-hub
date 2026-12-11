import type { MouseEvent, ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { ResourceArt, type ResourceArtKey } from "@/components/resources/ResourceArt";
import { cn } from "@/lib/utils";

/**
 * Cards of the Recursos e Modelos page in the approved "Galeria de capas" layout. Presentation only:
 * actions, links, access badges (SOON / Premium) and the locked state come from the page, which keeps
 * enforcing the same library rules as before.
 */

const lift = "transition-[box-shadow,transform,border-color] duration-200 hover:-translate-y-0.5 hover:shadow-[0_10px_24px_-14px_oklch(0.26_0.03_150/0.35)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function QuickActionCard({
  art, title, description, cta, badge, locked = false, onClick, to, testId,
}: {
  art: ResourceArtKey;
  title: string;
  /** Optional supporting line under the title (the Recursos quick actions show only the title). */
  description?: string;
  /** Shortcut label at the bottom (hidden on phones and while the resource is SOON). */
  cta: string;
  /** Access badges (SOON / Premium) shown on the cover. */
  badge?: ReactNode;
  /** SOON for this teacher: dimmed art and text, not-allowed cursor (opening stays blocked by the page). */
  locked?: boolean;
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void;
  /** Internal route: the card is a real link (e.g. the Bloom Placement shortcut). */
  to?: "/placement";
  testId?: string;
}) {
  const className = cn(
    "group relative flex h-full min-w-0 flex-col overflow-hidden rounded-[20px] border border-border/80 bg-card text-left text-foreground cursor-pointer",
    lift,
    locked && "cursor-not-allowed hover:translate-y-0 hover:shadow-none",
  );
  const content = (
    <>
      <ResourceArt art={art} className={cn("h-[5.75rem] w-full sm:h-[8.25rem]", locked && "opacity-60 saturate-[.35]")} />
      {badge && <span className="absolute right-3 top-3 z-[2] flex flex-wrap justify-end gap-1">{badge}</span>}
      {/* The shortcut sits at the bottom (mt-auto) so cards in a row stay even when a title wraps. */}
      <span className="flex flex-1 flex-col gap-1 px-[0.8125rem] py-3 sm:gap-2 sm:px-[1.125rem] sm:pb-4 sm:pt-[0.875rem]">
        <span className={cn("font-display text-sm font-bold leading-tight tracking-[-0.01em] sm:text-base", locked && "opacity-60")}>{title}</span>
        {description && <span className={cn("text-xs leading-snug text-muted-foreground sm:text-[0.8125rem]", locked && "opacity-60")}>{description}</span>}
        {!locked && <span className="mt-auto hidden text-[0.8125rem] font-semibold text-primary sm:block">{cta} →</span>}
      </span>
    </>
  );
  if (to) {
    return <Link to={to} data-testid={testId} data-quick-action={art} className={className}>{content}</Link>;
  }
  return (
    <button type="button" onClick={onClick} aria-disabled={locked || undefined} data-testid={testId} data-quick-action={art} className={className}>
      {content}
    </button>
  );
}

export function AdminResourceCard({
  art, title, subtitle, onClick, disabled, testId,
}: {
  art: ResourceArtKey;
  title: string;
  subtitle: string;
  onClick: () => void;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} data-testid={testId} data-admin-resource={art}
      className={cn("group flex min-w-0 items-center gap-3.5 rounded-[18px] border border-border/80 bg-card py-2.5 pl-2.5 pr-3.5 text-left cursor-pointer disabled:cursor-wait", lift)}>
      <ResourceArt art={art} className="h-[4.75rem] w-[6.75rem] flex-none rounded-[13px] sm:h-[5.375rem] sm:w-[7.75rem]" />
      <span className="min-w-0">
        <span className="block font-display text-[0.9375rem] font-bold leading-tight tracking-[-0.01em] text-foreground">{title}</span>
        <span className="mt-0.5 block text-[0.7812rem] text-muted-foreground">{subtitle}</span>
      </span>
      <ChevronRight className="ml-auto h-4 w-4 shrink-0 text-muted-foreground/60" aria-hidden="true" />
    </button>
  );
}
