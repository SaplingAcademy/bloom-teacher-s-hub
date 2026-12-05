import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { usePortalText } from "./use-student-portal";

export function PortalCard({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <section
      className={cn(
        "rounded-3xl border border-[#163020]/10 bg-white p-5 shadow-sm sm:p-6",
        className,
      )}
    >
      {children}
    </section>
  );
}

export function PortalLoading({ rows = 3 }: { rows?: number }) {
  const { t } = usePortalText();
  return (
    <div className="space-y-3" role="status" aria-live="polite">
      <span className="sr-only">{t("studentPortal.common.loading")}</span>
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-24 w-full rounded-3xl" />
      ))}
    </div>
  );
}

export function PortalError({ onRetry, message }: { onRetry?: () => void; message?: string }) {
  const { t } = usePortalText();
  return (
    <PortalCard className="text-center">
      <p className="text-sm text-muted-foreground" role="alert">
        {message ?? t("studentPortal.common.loadError")}
      </p>
      {onRetry && (
        <Button variant="outline" className="mt-4 rounded-full" onClick={onRetry}>
          {t("studentPortal.common.retry")}
        </Button>
      )}
    </PortalCard>
  );
}

export function PortalEmpty({
  icon,
  title,
  hint,
}: {
  icon: ReactNode;
  title: string;
  hint?: string;
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-3xl border border-dashed border-[#163020]/20 bg-[#F4EBE1]/40 px-6 py-10 text-center">
      <div
        className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-[#2F6B4F] shadow-sm"
        aria-hidden
      >
        {icon}
      </div>
      <p className="font-outfit text-base font-semibold text-[#163020]">{title}</p>
      {hint && <p className="max-w-sm text-sm text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="font-outfit text-2xl font-extrabold tracking-tight text-[#163020] sm:text-3xl">
          {title}
        </h1>
        {subtitle && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {action}
    </header>
  );
}

const STATUS_STYLE: Record<string, string> = {
  not_started: "bg-[#F4EBE1] text-[#163020]",
  in_progress: "bg-amber-100 text-amber-900",
  submitted: "bg-sky-100 text-sky-900",
  graded: "bg-emerald-100 text-emerald-900",
};
export function StatusPill({ status, label }: { status: string; label: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold",
        STATUS_STYLE[status] ?? "bg-muted",
      )}
    >
      {label}
    </span>
  );
}
