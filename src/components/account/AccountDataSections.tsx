import { useDataExport } from "@/hooks/use-data-export";
import { DangerZoneCard } from "./DangerZoneCard";
import { DataExportCard } from "./DataExportCard";

/** "Exportar meus dados" above the danger zone; both share one export, so the window's link reuses it. */
export function AccountDataSections() {
  const exporter = useDataExport();
  return (
    <>
      <DataExportCard exporter={exporter} />
      <DangerZoneCard exporter={exporter} />
    </>
  );
}
