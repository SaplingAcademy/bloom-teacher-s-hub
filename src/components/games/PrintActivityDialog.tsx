import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuth } from "@/hooks/use-auth";
import { blueprintSupport } from "@/lib/games/blueprint";
import { loadGameBlueprint } from "@/lib/games/library-api";
import {
  buildPrintDocument,
  printData,
  printUnavailable,
  type PrintLabels,
  type PrintOptions,
} from "@/lib/games/print";
import { GAME_KINDS, type GameKind } from "@/lib/games/types";
import { GAME_QUERY_KEY } from "./GameEditorPage";
import { useGamesText } from "./shared";

const A4_WIDTH_PX = 794; // 210 mm at 96 dpi

/**
 * "Preparar atividade para impressão": Name/Date line options, live A4 preview and the browser's
 * print dialog (print or save as PDF). The preview iframe IS the printed document, built from the
 * game's answer-free projection; nothing is stored or uploaded. Opened only inside the platform.
 */
export function PrintActivityDialog({ gameId, onClose }: { gameId: string | null; onClose: () => void }) {
  const { g, lang } = useGamesText();
  const { user } = useAuth();
  const [options, setOptions] = useState<PrintOptions>({ name: true, date: true });
  const loaded = useQuery({
    queryKey: [...GAME_QUERY_KEY(user?.id, gameId ?? ""), "print"],
    queryFn: () => loadGameBlueprint(gameId!),
    enabled: Boolean(gameId && user?.id),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const game = loaded.data?.game ?? null;

  const labels = useMemo<PrintLabels>(
    () => ({
      name: g("print.doc.name"),
      date: g("print.doc.date"),
      hint: g("print.doc.hint"),
      across: g("print.doc.across"),
      down: g("print.doc.down"),
      words: g("print.doc.words"),
      trueShort: g("print.doc.trueShort"),
      falseShort: g("print.doc.falseShort"),
      instructions: Object.fromEntries(
        GAME_KINDS.map((k) => [k, g(`print.doc.instructions.${k}`)]),
      ) as Record<GameKind, string>,
    }),
    [g],
  );

  const prepared = useMemo(() => {
    if (!game) return null;
    if (game.status !== "ready") return { issue: "notReady" as const };
    if (
      loaded.data?.source === "library" &&
      blueprintSupport({
        engine: loaded.data.game.kind,
        schemaVersion: loaded.data.game.schemaVersion,
        engineVersion: loaded.data.game.engineVersion,
      }) !== "ok"
    )
      return { issue: "newerVersion" as const };
    const data = printData(game);
    const issue = printUnavailable(game.kind, data);
    return issue ? { issue } : { data };
  }, [game, loaded.data]);

  const html = useMemo(
    () =>
      game && prepared && "data" in prepared && prepared.data
        ? buildPrintDocument({
            kind: game.kind,
            title: game.title,
            description: game.description,
            data: prepared.data,
            options,
            labels,
            lang: lang === "en" ? "en" : "pt-BR",
          })
        : null,
    [game, prepared, options, labels, lang],
  );

  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  const [height, setHeight] = useState(1123);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const update = () => el.clientWidth > 0 && setScale(Math.min(1, el.clientWidth / A4_WIDTH_PX));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [html]);
  const measure = () => {
    const doc = frame.current?.contentDocument;
    if (doc?.body) setHeight(Math.max(1123, doc.documentElement.scrollHeight));
  };

  const print = () => {
    const win = frame.current?.contentWindow;
    if (!win) return;
    win.focus();
    win.print();
  };

  const close = () => onClose();
  return (
    <Dialog open={Boolean(gameId)} onOpenChange={(o) => !o && close()}>
      <DialogContent className="flex max-h-[94dvh] w-[calc(100vw-1.5rem)] max-w-4xl flex-col gap-4 overflow-hidden p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Printer className="h-5 w-5 text-primary" aria-hidden />
            {g("print.title")}
          </DialogTitle>
          <DialogDescription>{g("print.intro")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-x-6 gap-y-2" role="group" aria-label={g("print.title")}>
          {(["name", "date"] as const).map((k) => (
            <label key={k} className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
              <Checkbox
                checked={options[k]}
                onCheckedChange={(v) => setOptions((o) => ({ ...o, [k]: v === true }))}
                data-testid={`print-${k}`}
              />
              {g(k === "name" ? "print.includeName" : "print.includeDate")}
            </label>
          ))}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto rounded-2xl border border-border/70 bg-[#EDEAE3] p-2 sm:p-4">
          <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">{g("print.preview")}</p>
          <div ref={box} className="w-full">
            {loaded.isPending ? (
              <p className="flex items-center gap-2 p-6 text-sm text-muted-foreground" role="status">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                {g("print.loading")}
              </p>
            ) : loaded.isError || !game ? (
              <p className="p-6 text-sm" role="alert">
                {g("print.loadError")}
              </p>
            ) : !html ? (
              <p className="p-6 text-sm" role="alert" data-testid="print-unavailable">
                {g(`print.unavailable.${prepared && "issue" in prepared ? prepared.issue : "empty"}`)}
              </p>
            ) : (
              <div style={{ height: height * scale, width: A4_WIDTH_PX * scale }} className="relative mx-auto overflow-hidden shadow-md" data-testid="print-preview">
                <iframe
                  ref={frame}
                  title={g("print.preview")}
                  srcDoc={html}
                  onLoad={measure}
                  className="absolute left-0 top-0 origin-top-left border-0 bg-white"
                  style={{ width: A4_WIDTH_PX, height, transform: `scale(${scale})` }}
                />
              </div>
            )}
          </div>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={close}>
            {g("print.close")}
          </Button>
          <Button className="rounded-full" disabled={!html} onClick={print} data-testid="print-submit">
            <Printer className="mr-1.5 h-4 w-4" aria-hidden />
            {g("print.print")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
