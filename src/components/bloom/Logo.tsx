import { cn } from "@/lib/utils";
import { BLOOM_MARK_PATH } from "./logo-path";

export function BloomMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" className={cn("h-7 w-7", className)} aria-hidden>
      <path
        d={BLOOM_MARK_PATH}
        fill="currentColor"
        opacity="0.9"
      />
      <circle cx="16" cy="16" r="3.4" fill="var(--color-accent)" />
    </svg>
  );
}

export function BloomLogo({
  className,
  showWord = true,
}: {
  className?: string;
  showWord?: boolean;
}) {
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <BloomMark className="text-sidebar-primary" />
      {showWord && (
        <span className="font-display text-lg font-bold tracking-tight text-sidebar-foreground">
          Bloom
        </span>
      )}
    </div>
  );
}
