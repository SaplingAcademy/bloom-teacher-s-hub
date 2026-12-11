import { useState, type ReactNode } from "react";
import {
  ArrowUpRight, Circle, CircleHelp, Diamond, Dices, Eraser, Hand, Highlighter, ImagePlus, LayoutTemplate, Maximize2, Minimize2,
  Minus, MousePointer2, PartyPopper, Pencil, Plus, Presentation, Redo2, Scan, Shapes, Smile, Sparkle, Spline, Square, StickyNote,
  Timer, Triangle, Trophy, Type, Undo2, UserRound, Grid3x3,
} from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useLanguage } from "@/hooks/use-language";
import { cn } from "@/lib/utils";
import { TEMPLATE_IDS, type TemplateId } from "@/lib/whiteboard/templates";
import { FILL_COLORS, INK_COLORS, STICKERS, type ShapeKind, type Tool, type WidgetKind } from "@/lib/whiteboard/types";
import { zoomLabel } from "@/lib/whiteboard/viewport";

/** Floating white panels over the dotted board (reference layout: top bars, left tools, bottom-right zoom). */
export const panel = "pointer-events-auto rounded-2xl border border-black/[0.06] bg-white/95 shadow-[0_6px_24px_rgba(31,42,36,0.10)] backdrop-blur";
const iconBtn = "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#3b4a42] transition-colors hover:bg-[#eef3ef] disabled:pointer-events-none disabled:opacity-35 [&_svg]:h-[1.125rem] [&_svg]:w-[1.125rem]";
const labelBtn = "inline-flex h-9 items-center gap-1.5 rounded-xl px-2.5 text-sm font-medium text-[#3b4a42] transition-colors hover:bg-[#eef3ef] data-[state=open]:bg-[#eef3ef] [&_svg]:h-4 [&_svg]:w-4";

export function IconButton({ label, active, onClick, disabled, children, shortcut }: { label: string; active?: boolean; onClick?: () => void; disabled?: boolean; children: ReactNode; shortcut?: string }) {
  return (
    <button type="button" aria-label={label} title={shortcut ? `${label} (${shortcut})` : label} aria-pressed={active} disabled={disabled} onClick={onClick}
      className={cn(iconBtn, active && "bg-primary/12 text-primary hover:bg-primary/15")}>{children}</button>
  );
}

export interface ToolOptions { ink: string; width: number; highlight: string; shape: ShapeKind; fill: string }

const SHAPES: { kind: ShapeKind; icon: ReactNode }[] = [
  { kind: "rect", icon: <Square /> }, { kind: "ellipse", icon: <Circle /> }, { kind: "diamond", icon: <Diamond /> }, { kind: "triangle", icon: <Triangle /> },
];

/** Left vertical toolbar (select, hand, ink, shapes, lines, text, notes, images, stickers, laser). */
export function ToolBar({ tool, setTool, options, setOptions, readOnly, onImage, onSticker, notesEnabled, compact = false }: {
  tool: Tool; setTool: (tool: Tool) => void; options: ToolOptions; setOptions: (next: ToolOptions) => void; readOnly: boolean;
  onImage: () => void; onSticker: (emoji: string) => void; notesEnabled: boolean;
  /** Phone in landscape: the column sits between the top bar and the bottom edge and scrolls with the finger. */
  compact?: boolean;
}) {
  const { t } = useLanguage();
  const sep = <div className="mx-auto my-1 h-px w-6 bg-black/[0.07]" />;
  const toolBtn = (id: Tool, icon: ReactNode, key?: string) => (
    <IconButton key={id} label={t(`whiteboard.tools.${id}`)} shortcut={key} active={tool === id} onClick={() => setTool(id)}>{icon}</IconButton>
  );
  const showInk = tool === "pen" || tool === "highlighter" || tool === "line" || tool === "arrow" || tool === "shape" || tool === "text" || tool === "connector";
  return (
    // Always below the top bar: centred on large boards, scrollable when the board is short.
    <div className={cn("pointer-events-none absolute z-30 flex gap-2",
      compact ? "bottom-2 left-2 top-[3.5rem] items-start" : "bottom-3 left-3 top-[4.75rem] items-center")}>
      <div className={cn(panel, "flex max-h-full flex-col touch-pan-y overflow-y-auto overscroll-contain p-1.5 [scrollbar-width:none]")}
        role="toolbar" aria-orientation="vertical" aria-label={t("whiteboard.toolbar")} data-testid="whiteboard-toolbar">
        {toolBtn("select", <MousePointer2 />, "V")}
        {toolBtn("hand", <Hand />, "H")}
        {sep}
        {!readOnly && <>
          {toolBtn("pen", <Pencil />, "P")}
          {toolBtn("highlighter", <Highlighter />, "M")}
          {toolBtn("eraser", <Eraser />, "E")}
          {sep}
          {toolBtn("shape", <Shapes />, "R")}
          {toolBtn("arrow", <ArrowUpRight />, "A")}
          {toolBtn("line", <Minus />, "L")}
          {toolBtn("connector", <Spline />, "C")}
          {sep}
          {toolBtn("text", <Type />, "T")}
          {notesEnabled && toolBtn("note", <StickyNote />, "N")}
          <IconButton label={t("whiteboard.tools.image")} onClick={onImage}><ImagePlus /></IconButton>
          <Popover>
            <PopoverTrigger asChild><button type="button" aria-label={t("whiteboard.tools.sticker")} title={t("whiteboard.tools.sticker")} className={iconBtn}><Smile /></button></PopoverTrigger>
            <PopoverContent side="right" align="center" className="w-auto rounded-2xl p-2">
              <div className="grid grid-cols-4 gap-1">{STICKERS.map((emoji) => (
                <button key={emoji} type="button" className="h-10 w-10 rounded-xl text-2xl hover:bg-[#eef3ef]" aria-label={emoji} onClick={() => onSticker(emoji)}>{emoji}</button>
              ))}</div>
            </PopoverContent>
          </Popover>
          {sep}
        </>}
        <button type="button" aria-label={t("whiteboard.tools.laser")} title={`${t("whiteboard.tools.laser")} (K)`} aria-pressed={tool === "laser"} onClick={() => setTool("laser")}
          className={cn(iconBtn, tool === "laser" ? "bg-primary text-primary-foreground hover:bg-primary/90" : "")}><Sparkle /></button>
        {compact && <>{sep}<HelpButton inline /></>}
      </div>
      {!readOnly && showInk && (
        <div className={cn(panel, "flex flex-col gap-2 p-2", "max-h-full touch-pan-y overflow-y-auto overscroll-contain")} aria-label={t("whiteboard.style")}>
          {tool === "shape" && <div className="grid grid-cols-2 gap-1">{SHAPES.map(({ kind, icon }) => (
            <IconButton key={kind} label={t(`whiteboard.shapes.${kind}`)} active={options.shape === kind} onClick={() => setOptions({ ...options, shape: kind })}>{icon}</IconButton>
          ))}</div>}
          <div className="grid grid-cols-2 gap-1">
            {(tool === "highlighter" ? ["#fde047", "#86efac", "#f9a8d4", "#93c5fd"] : tool === "shape" ? FILL_COLORS : INK_COLORS).map((color) => {
              const current = tool === "highlighter" ? options.highlight : tool === "shape" ? options.fill : options.ink;
              return (
                <button key={color} type="button" aria-label={color} aria-pressed={current === color}
                  onClick={() => setOptions(tool === "highlighter" ? { ...options, highlight: color } : tool === "shape" ? { ...options, fill: color } : { ...options, ink: color })}
                  className={cn("h-7 w-7 rounded-full border border-black/10 transition-transform hover:scale-110", current === color && "ring-2 ring-primary ring-offset-2")}
                  style={{ backgroundColor: color }} />
              );
            })}
          </div>
          {(tool === "pen" || tool === "line" || tool === "arrow" || tool === "connector") && (
            <div className="flex flex-col gap-1" role="group" aria-label={t("whiteboard.thickness")}>
              {[2, 4, 8].map((w) => (
                <button key={w} type="button" aria-label={`${w}px`} aria-pressed={options.width === w} onClick={() => setOptions({ ...options, width: w })}
                  className={cn("flex h-7 items-center justify-center rounded-lg hover:bg-[#eef3ef]", options.width === w && "bg-[#eef3ef]")}>
                  <span className="w-8 rounded-full bg-[#1f2a24]" style={{ height: w }} />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Mini previews for the templates menu (static SVG, no data). */
function TemplatePreview({ id }: { id: TemplateId }) {
  const box = (x: number, y: number, w: number, h: number, fill: string, stroke = "#94a3b8", rx = 4) => <rect x={x} y={y} width={w} height={h} rx={rx} fill={fill} stroke={stroke} strokeWidth="1.2" />;
  return (
    <svg viewBox="0 0 160 96" className="h-full w-full" aria-hidden="true">
      {id === "mindmap" && <g stroke="#64748b" strokeWidth="1.2">
        <line x1="80" y1="48" x2="30" y2="20" /><line x1="80" y1="48" x2="130" y2="20" /><line x1="80" y1="48" x2="30" y2="76" /><line x1="80" y1="48" x2="130" y2="76" />
        <ellipse cx="80" cy="48" rx="20" ry="11" fill="#e9d5ff" stroke="#7c3aed" />
        {box(10, 13, 38, 14, "#bfdbfe", "#2563eb")}{box(112, 13, 38, 14, "#bbf7d0", "#2f6b4f")}{box(10, 69, 38, 14, "#fed7aa", "#ea580c")}{box(112, 69, 38, 14, "#fecaca", "#db2777")}
      </g>}
      {id === "venn" && <g><circle cx="64" cy="50" r="30" fill="rgba(96,165,250,.35)" stroke="#2563eb" /><circle cx="96" cy="50" r="30" fill="rgba(244,114,182,.35)" stroke="#db2777" /></g>}
      {id === "brainstorm" && <g>{["#fde68a", "#fbcfe8", "#bfdbfe", "#bbf7d0", "#fed7aa", "#e9d5ff"].map((fill, i) => <g key={fill}>{box(34 + (i % 3) * 32, 18 + Math.floor(i / 3) * 32, 28, 28, fill, "transparent", 3)}</g>)}</g>}
      {id === "proscons" && <g>{box(22, 14, 56, 12, "#bbf7d0", "#2f6b4f")}{box(82, 14, 56, 12, "#fecaca", "#dc2626")}{box(22, 26, 56, 58, "#fff")}{box(82, 26, 56, 58, "#fff")}</g>}
      {id === "kwl" && <g>{[["#bfdbfe", "#2563eb"], ["#fed7aa", "#ea580c"], ["#bbf7d0", "#2f6b4f"]].map(([fill, stroke], i) => <g key={i}>{box(16 + i * 44, 14, 40, 11, fill, stroke)}{box(16 + i * 44, 25, 40, 58, "#fff")}</g>)}</g>}
      {id === "timeline" && <g><line x1="14" y1="52" x2="146" y2="52" stroke="#64748b" strokeWidth="2" />{[30, 64, 98, 132].map((x, i) => <g key={x}><circle cx={x} cy="52" r="4" fill="#2f6b4f" />{box(x - 14, i % 2 ? 60 : 28, 28, 14, "#fff")}</g>)}</g>}
    </svg>
  );
}

/** Top-right bar: templates, lesson dynamics, celebration, background, fullscreen and presentation. */
export function TopActions({ readOnly, onTemplate, onWidget, onConfetti, background, setBackground, fullscreen, onFullscreen, onPresent, compact = false }: {
  readOnly: boolean; onTemplate: (id: TemplateId) => void; onWidget: (kind: WidgetKind) => void; onConfetti: () => void;
  background: "dots" | "grid" | "plain"; setBackground: (bg: "dots" | "grid" | "plain") => void; fullscreen: boolean; onFullscreen: () => void; onPresent: () => void;
  /** Icon-only buttons (labels stay as accessible names and tooltips). */
  compact?: boolean;
}) {
  const { t } = useLanguage();
  const widgets: { kind: WidgetKind; icon: ReactNode }[] = [
    { kind: "timer", icon: <Timer /> }, { kind: "dice", icon: <Dices /> }, { kind: "picker", icon: <UserRound /> }, { kind: "score", icon: <Trophy /> },
  ];
  // Choosing a template or an activity closes its menu, so it never covers the board afterwards.
  const [menu, setMenu] = useState<"templates" | "dynamics" | null>(null);
  const menuProps = (id: "templates" | "dynamics") => ({ open: menu === id, onOpenChange: (open: boolean) => setMenu(open ? id : null) });
  const item = "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-[#1f2a24] hover:bg-[#eef3ef] [&_svg]:h-4 [&_svg]:w-4 [&_svg]:text-[#5b6b62]";
  return (
    <div className={cn(panel, "flex shrink-0 items-center gap-0.5", compact ? "p-1" : "p-1.5")}>
      <Popover>
        <PopoverTrigger asChild><button type="button" className={cn(labelBtn, compact && "w-9 justify-center px-0")} aria-label={t("whiteboard.background")} title={t("whiteboard.background")}><Grid3x3 />{!compact && t("whiteboard.background")}</button></PopoverTrigger>
        <PopoverContent align="end" className="w-48 rounded-2xl p-1.5">
          {(["dots", "grid", "plain"] as const).map((bg) => (
            <button key={bg} type="button" aria-pressed={background === bg} onClick={() => setBackground(bg)} className={cn(item, background === bg && "bg-[#eef3ef] font-semibold")}>
              {t(`whiteboard.backgrounds.${bg}`)}
            </button>
          ))}
        </PopoverContent>
      </Popover>
      {!readOnly && <Popover {...menuProps("templates")}>
        <PopoverTrigger asChild><button type="button" className={cn(labelBtn, compact && "w-9 justify-center px-0")} aria-label={t("whiteboard.templates")} title={t("whiteboard.templates")}><LayoutTemplate />{!compact && t("whiteboard.templates")}</button></PopoverTrigger>
        <PopoverContent align="end" className="w-[22rem] rounded-2xl p-3">
          <p className="mb-1 text-sm font-medium text-[#1f2a24]">{t("whiteboard.insertTemplate")}</p>
          <p className="mb-2 text-[0.6875rem] font-semibold uppercase tracking-wide text-[#5b6b62]">{t("whiteboard.organizeIdeas")}</p>
          <div className="grid max-h-[min(26rem,calc(var(--radix-popover-content-available-height,60vh)-5rem))] grid-cols-2 gap-2 overflow-y-auto pr-1">
            {TEMPLATE_IDS.map((id) => (
              <button key={id} type="button" onClick={() => { setMenu(null); onTemplate(id); }} data-template={id}
                className="group flex flex-col overflow-hidden rounded-xl border border-black/[0.08] bg-white text-left transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-primary">
                <span className="h-[4.5rem] border-b border-black/[0.05] bg-[radial-gradient(#d6ddd8_1px,transparent_1px)] [background-size:10px_10px] p-1.5"><TemplatePreview id={id} /></span>
                <span className="px-2.5 py-2 text-sm font-medium text-[#1f2a24]">{t(`whiteboard.templateNames.${id}`)}</span>
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>}
      <Popover {...menuProps("dynamics")}>
        <PopoverTrigger asChild><button type="button" className={cn(labelBtn, compact && "w-9 justify-center px-0")} aria-label={t("whiteboard.dynamics")} title={t("whiteboard.dynamics")}><Dices />{!compact && t("whiteboard.dynamics")}</button></PopoverTrigger>
        <PopoverContent align="end" className="max-h-[var(--radix-popover-content-available-height,80vh)] w-60 overflow-y-auto rounded-2xl p-1.5">
          <p className="px-3 pb-1 pt-2 text-xs font-medium text-[#5b6b62]">{t("whiteboard.lessonDynamics")}</p>
          {!readOnly && widgets.map(({ kind, icon }) => (
            <button key={kind} type="button" className={item} onClick={() => { setMenu(null); onWidget(kind); }} data-widget-option={kind}>{icon}{t(`whiteboard.widgets.${kind}`)}</button>
          ))}
          <button type="button" className={item} onClick={() => { setMenu(null); onConfetti(); }}><PartyPopper />{t("whiteboard.confetti")}</button>
        </PopoverContent>
      </Popover>
      <IconButton label={t("whiteboard.confetti")} onClick={onConfetti}><PartyPopper /></IconButton>
      <IconButton label={t(fullscreen ? "whiteboard.exitFullscreen" : "whiteboard.fullscreen")} onClick={onFullscreen}>{fullscreen ? <Minimize2 /> : <Maximize2 />}</IconButton>
      <button type="button" onClick={onPresent} aria-label={t("whiteboard.present")} title={t("whiteboard.present")}
        className={cn("ml-1 inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary text-sm font-semibold text-primary-foreground shadow-sm hover:bg-primary/90 [&_svg]:h-4 [&_svg]:w-4", compact ? "w-9 justify-center" : "px-3.5")}>
        <Presentation />{!compact && t("whiteboard.present")}
      </button>
    </div>
  );
}

export function ZoomBar({ scale, onZoom, onReset, onFit, canUndo, canRedo, onUndo, onRedo, readOnly, compact = false }: {
  scale: number; onZoom: (dir: 1 | -1) => void; onReset: () => void; onFit: () => void;
  canUndo: boolean; canRedo: boolean; onUndo: () => void; onRedo: () => void; readOnly: boolean; compact?: boolean;
}) {
  const { t } = useLanguage();
  return (
    <div className={cn("pointer-events-none absolute z-30 flex items-center", compact ? "bottom-2 right-2 gap-1.5" : "bottom-3 right-3 gap-2")}>
      {!readOnly && <div className={cn(panel, "flex items-center", compact ? "p-1" : "p-1.5")}>
        <IconButton label={t("whiteboard.undo")} shortcut="Ctrl+Z" disabled={!canUndo} onClick={onUndo}><Undo2 /></IconButton>
        <IconButton label={t("whiteboard.redo")} shortcut="Ctrl+Shift+Z" disabled={!canRedo} onClick={onRedo}><Redo2 /></IconButton>
      </div>}
      <div className={cn(panel, "flex items-center", compact ? "p-1" : "p-1.5")}>
        <IconButton label={t("whiteboard.zoomOut")} shortcut="−" onClick={() => onZoom(-1)}><Minus /></IconButton>
        <button type="button" onClick={onReset} title={t("whiteboard.zoomReset")} aria-label={`${t("whiteboard.zoomReset")} (${zoomLabel(scale)})`}
          data-testid="board-zoom" className="h-9 min-w-[3.75rem] rounded-xl px-2 text-sm font-medium tabular-nums text-[#3b4a42] hover:bg-[#eef3ef]">{zoomLabel(scale)}</button>
        <IconButton label={t("whiteboard.zoomIn")} shortcut="+" onClick={() => onZoom(1)}><Plus /></IconButton>
        <IconButton label={t("whiteboard.fit")} onClick={onFit}><Scan /></IconButton>
      </div>
    </div>
  );
}

export function HelpButton({ inline = false }: { inline?: boolean } = {}) {
  const { t } = useLanguage();
  const rows: [string, string][] = [
    ["V", t("whiteboard.tools.select")], ["H / " + t("whiteboard.keys.space"), t("whiteboard.tools.hand")], ["P", t("whiteboard.tools.pen")],
    ["E", t("whiteboard.tools.eraser")], ["K", t("whiteboard.tools.laser")], ["T", t("whiteboard.tools.text")], ["N", t("whiteboard.tools.note")],
    ["Ctrl + " + t("whiteboard.keys.wheel"), t("whiteboard.keys.zoom")], ["Ctrl+Z", t("whiteboard.undo")], ["Del", t("whiteboard.delete")], ["Ctrl+D", t("whiteboard.duplicate")],
  ];
  return (
    <div className={inline ? "contents" : "pointer-events-none absolute bottom-3 left-3 z-30"}>
      <Popover>
        <PopoverTrigger asChild><button type="button" aria-label={t("whiteboard.help")} title={t("whiteboard.help")} className={inline ? iconBtn : cn(panel, iconBtn, "h-11 w-11")}><CircleHelp /></button></PopoverTrigger>
        <PopoverContent side={inline ? "right" : "top"} align={inline ? "end" : "start"} className="max-h-[min(24rem,var(--radix-popover-content-available-height,80vh))] w-72 overflow-y-auto rounded-2xl p-3">
          <p className="mb-2 text-sm font-semibold">{t("whiteboard.shortcuts")}</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
            {rows.map(([key, label]) => <div key={key + label} className="contents"><dt><kbd className="rounded-md border border-black/10 bg-[#f6f8f7] px-1.5 py-0.5 text-xs">{key}</kbd></dt><dd className="text-[#3b4a42]">{label}</dd></div>)}
          </dl>
        </PopoverContent>
      </Popover>
    </div>
  );
}
