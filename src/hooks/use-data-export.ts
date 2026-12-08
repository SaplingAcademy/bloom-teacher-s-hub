import { useCallback, useRef, useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { supabase } from "@/lib/supabase";
import { buildDataExport, renderExportReadme, type ExportClient } from "@/lib/account/data-export";

export type DataExportStatus = "idle" | "running" | "done" | "partial" | "error";

/** Builds the ZIP with the session client (RLS-scoped) and hands it to the browser; nothing is stored. */
export function useDataExport() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const [status, setStatus] = useState<DataExportStatus>("idle");
  const [progress, setProgress] = useState(0);
  const [incompleteItems, setIncompleteItems] = useState(0);
  const running = useRef(false);

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setStatus("running");
    setProgress(0);
    setIncompleteItems(0);
    try {
      const { data } = await supabase.auth.getUser();
      const teacherId = data.user?.id;
      if (!teacherId || teacherId !== user?.id) throw new Error("DATA_EXPORT_AUTH_REQUIRED");
      const result = await buildDataExport(
        supabase as unknown as ExportClient,
        teacherId,
        (manifest) => renderExportReadme(manifest, t),
        (done, total) => setProgress(Math.round((done / total) * 100)),
      );
      const blob = new Blob(result.parts as BlobPart[], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `bloom-meus-dados-${result.manifest.generated_at.slice(0, 10)}.zip`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setIncompleteItems(result.incompleteItems);
      setStatus(result.partial ? "partial" : "done");
    } catch {
      setStatus("error"); // no payloads in logs or UI
    } finally {
      running.current = false;
    }
  }, [t, user?.id]);

  return { status, progress, incompleteItems, run };
}
