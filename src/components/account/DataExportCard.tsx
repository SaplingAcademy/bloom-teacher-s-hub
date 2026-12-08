import { Download, Loader2 } from "lucide-react";
import { useLanguage } from "@/hooks/use-language";
import type { useDataExport } from "@/hooks/use-data-export";
import { cn } from "@/lib/utils";

type DataExporter = ReturnType<typeof useDataExport>;
const K = "dataExport";

/** Live status of an export (shared by the card and the delete-account window). */
export function DataExportStatusText({
  exporter,
  className,
}: {
  exporter: DataExporter;
  className?: string;
}) {
  const { t } = useLanguage();
  const { status, progress } = exporter;
  if (status === "idle") return null;
  const text =
    status === "running"
      ? t(`${K}.running`).replace("{progress}", String(progress))
      : t(`${K}.${status}`).replace("{count}", String(exporter.incompleteItems));
  return (
    <p
      role={status === "error" || status === "partial" ? "alert" : "status"}
      aria-live="polite"
      data-testid="data-export-status"
      className={cn(
        "text-sm",
        status === "error"
          ? "font-semibold text-rose-700"
          : status === "partial"
            ? "rounded-xl bg-amber-50 p-3 font-semibold text-amber-900"
            : "text-muted-foreground",
        className,
      )}
    >
      {text}
    </p>
  );
}

/** Meu Perfil → "Exportar meus dados" (directly above the danger zone). */
export function DataExportCard({ exporter }: { exporter: DataExporter }) {
  const { t } = useLanguage();
  const running = exporter.status === "running";
  return (
    <section
      id="exportar-dados"
      aria-labelledby="data-export-title"
      className="space-y-3 rounded-2xl border border-border/70 bg-card p-6 shadow-[var(--shadow-sm)]"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 id="data-export-title" className="font-display text-lg font-bold text-foreground">
            {t(`${K}.title`)}
          </h3>
          <p className="mt-0.5 text-sm text-muted-foreground">{t(`${K}.description`)}</p>
        </div>
        <button
          type="button"
          onClick={() => void exporter.run()}
          disabled={running}
          aria-busy={running}
          className="inline-flex h-10 w-full shrink-0 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-bold text-foreground transition-colors hover:bg-secondary/60 disabled:cursor-wait disabled:opacity-70 sm:w-auto"
        >
          {running ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Download className="h-4 w-4" aria-hidden="true" />
          )}
          {t(`${K}.button`)}
        </button>
      </div>
      <DataExportStatusText exporter={exporter} />
    </section>
  );
}
