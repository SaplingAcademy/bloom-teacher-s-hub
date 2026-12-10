import { useCallback, useRef, useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { supabase } from "@/lib/supabase";
import {
  buildDataExportFrom,
  remoteExportSource,
  renderExportReadme,
  type RemoteExportApi,
} from "@/lib/account/data-export";
import {
  exportMyDataFiles,
  exportMyDataFileUrls,
  exportMyDataPage,
} from "@/lib/account/account.functions";

/** The export reads through the authenticated server endpoint, so it also works without a subscription. */
const remoteApi: RemoteExportApi = {
  async page(table, cursor) {
    const result = await exportMyDataPage({ data: { table, cursor } });
    const rows: unknown = JSON.parse(result.rows);
    return { rows: Array.isArray(rows) ? rows : [], status: result.status, next: result.next };
  },
  files: (bucket) => exportMyDataFiles({ data: { bucket } }),
  urls: async (bucket, paths) => (await exportMyDataFileUrls({ data: { bucket, paths } })).urls,
  async fetchFile(url) {
    const response = await fetch(url, { credentials: "omit", cache: "no-store" });
    if (!response.ok) return null;
    return new Uint8Array(await response.arrayBuffer());
  },
};

export type DataExportStatus = "idle" | "running" | "done" | "partial" | "error";

/** Builds the ZIP in the browser from the server export endpoint and hands it over; nothing is stored. */
export function useDataExport() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const [status, setStatus] = useState<DataExportStatus>("idle");
  const [progress, setProgress] = useState(0);
  const running = useRef(false);

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setStatus("running");
    setProgress(0);
    try {
      const { data } = await supabase.auth.getUser();
      const teacherId = data.user?.id;
      if (!teacherId || teacherId !== user?.id) throw new Error("DATA_EXPORT_AUTH_REQUIRED");
      const result = await buildDataExportFrom(
        remoteExportSource(remoteApi),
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
      setStatus(result.partial ? "partial" : "done");
    } catch {
      setStatus("error"); // no payloads in logs or UI
    } finally {
      running.current = false;
    }
  }, [t, user?.id]);

  return { status, progress, run };
}
