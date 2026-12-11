import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { toast } from "sonner";
import { ArrowDownToLine, ArrowUpToLine, Copy, Loader2, Plus, StickyNote, Trash2 } from "lucide-react";
import { useLanguage } from "@/hooks/use-language";
import { useBoardElements } from "@/hooks/use-board-elements";
import { cn } from "@/lib/utils";
import { imageFileToDataUrl } from "@/lib/whiteboard/data";
import {
  deletionChanges, elementBox, erasedBy, nextZ, resizeTo, resolveLine, simplifyPoints, strokePath, topHit, translate, unionBox,
} from "@/lib/whiteboard/geometry";
import { emptyHistory, record, redo, undo, type History } from "@/lib/whiteboard/history";
import { buildTemplate, type TemplateId, type TemplateLabels } from "@/lib/whiteboard/templates";
import type { BoardElement, Box, ElementChange, LineData, Point, ShapeData, Tool, WidgetKind } from "@/lib/whiteboard/types";
import { FILL_COLORS, INK_COLORS } from "@/lib/whiteboard/types";
import { clampZoom, fitBox, stepZoom, toScreen, toWorld, zoomAt, type Viewport } from "@/lib/whiteboard/viewport";
import { WIDGET_SIZE, newWidgetState } from "@/lib/whiteboard/widgets";
import { BoardWidget, ConfettiBurst } from "./BoardWidgets";
import { HelpButton, IconButton, TopActions, ToolBar, ZoomBar, panel, type ToolOptions } from "./BoardPanels";

/** World width given to the post-its layer (their saved positions are 0–20000, clamped to this width). */
export const NOTES_WORLD_WIDTH = 2880;
const LASER_LIFE_MS = 2200;
const DRAG_THRESHOLD = 3;
/** A finger wobbles more than a mouse: below this travel a touch stays a tap (select), never a move. */
const TOUCH_DRAG_THRESHOLD = 8;
const DOUBLE_TAP_MS = 350;

type Gesture =
  | { type: "pan"; start: Point; view: Viewport }
  | { type: "draw"; points: number[] }
  | { type: "erase"; ids: Set<string> }
  | { type: "laser" }
  | { type: "create"; start: Point; current: Point }
  | { type: "connect"; from: { kind: "note" | "element"; id: string }; current: Point }
  | { type: "move"; origin: BoardElement; start: Point; moved: boolean }
  | { type: "resize"; origin: BoardElement; start: Point }
  /** Two fingers: zoom around their midpoint and pan with it (any tool; cancels a stroke in progress). */
  | { type: "pinch"; dist: number; mid: Point; view: Viewport };

interface Editing { element: BoardElement; isNew: boolean }

export interface WhiteboardNotesContext { scale: number; tool: Tool }
export interface WhiteboardProps {
  projectId?: string | null;
  readOnly?: boolean;
  title: string;
  /** The existing post-its layer (NotesCanvas), drawn in the same world coordinates. */
  renderNotes?: (context: WhiteboardNotesContext) => ReactNode;
  notesEnabled?: boolean;
  onCreateNote?: (at: Point) => void;
  onConnectNotes?: (from: string, to: string) => void;
  /** Extra status line (e.g. note connect mode). */
  banner?: ReactNode;
  /** Phone in landscape: icon-only bars, scrollable tool column, board fitted to the visible height. */
  compact?: boolean;
}

const arrowHead = (d: { x1: number; y1: number; x2: number; y2: number }, size: number, atStart = false) => {
  const [tx, ty, fx, fy] = atStart ? [d.x1, d.y1, d.x2, d.y2] : [d.x2, d.y2, d.x1, d.y1];
  const angle = Math.atan2(ty - fy, tx - fx);
  const a1 = angle + Math.PI - 0.45, a2 = angle + Math.PI + 0.45;
  return `${tx},${ty} ${tx + size * Math.cos(a1)},${ty + size * Math.sin(a1)} ${tx + size * Math.cos(a2)},${ty + size * Math.sin(a2)}`;
};

function ShapeView({ data }: { data: ShapeData }) {
  const { w, h } = data;
  const common = { fill: data.fill, stroke: data.stroke === "transparent" ? "none" : data.stroke, strokeWidth: 2 };
  return (
    <>
      <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
        {data.shape === "rect" && <rect x={1} y={1} width={Math.max(0, w - 2)} height={Math.max(0, h - 2)} rx={Math.min(14, w / 6, h / 6)} {...common} />}
        {data.shape === "ellipse" && <ellipse cx={w / 2} cy={h / 2} rx={Math.max(0, w / 2 - 1)} ry={Math.max(0, h / 2 - 1)} {...common} />}
        {data.shape === "diamond" && <polygon points={`${w / 2},1 ${w - 1},${h / 2} ${w / 2},${h - 1} 1,${h / 2}`} {...common} />}
        {data.shape === "triangle" && <polygon points={`${w / 2},1 ${w - 1},${h - 1} 1,${h - 1}`} {...common} />}
      </svg>
      {data.text ? (
        <div className="absolute inset-0 flex items-center justify-center overflow-hidden p-3 text-center font-display font-semibold leading-tight [overflow-wrap:anywhere]"
          style={{ fontSize: data.fontSize ?? 20, color: data.textColor ?? "#1f2a24", whiteSpace: "pre-wrap" }}>{data.text}</div>
      ) : null}
    </>
  );
}

export function Whiteboard({ projectId = null, readOnly = false, title, renderNotes, notesEnabled = true, onCreateNote, onConnectNotes, banner, compact = false }: WhiteboardProps) {
  const { t } = useLanguage();
  const board = useBoardElements(projectId, { readOnly });
  const outerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const laserRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<Viewport>({ x: 48, y: 96, scale: 1 });
  const [tool, setToolState] = useState<Tool>("select");
  const [options, setOptions] = useState<ToolOptions>({ ink: INK_COLORS[0], width: 4, highlight: "#fde047", shape: "rect", fill: FILL_COLORS[0] });
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [history, setHistory] = useState<History>(emptyHistory);
  const [live, setLive] = useState<{ draft?: BoardElement; override?: BoardElement; hidden?: Set<string>; connect?: { from: Point; to: Point } }>({});
  const [background, setBackground] = useState<"dots" | "grid" | "plain">("dots");
  const [fullscreen, setFullscreen] = useState(false);
  const [confetti, setConfetti] = useState(0);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const gesture = useRef<Gesture | null>(null);
  const laserTrail = useRef<{ x: number; y: number; t: number; gap?: boolean }[]>([]);
  const laserFrame = useRef(0);
  const hovered = useRef(false);
  /** Fingers currently on the board (screen points), for pinch zoom. */
  const touches = useRef(new Map<number, Point>());
  const lastTap = useRef<{ id: string; at: number } | null>(null);
  const nativeFullscreen = useRef(false);
  const [fitHeight, setFitHeight] = useState<number | null>(null);
  const fitted = useRef(false);
  const viewRefState = useRef(view);
  viewRefState.current = view;

  const elements = board.elements;
  const editable = !readOnly && Boolean(board.mode);
  const setTool = (next: Tool) => { setToolState(next); if (next !== "select") setSelected(null); };

  // ---------- element list as drawn (live overrides, hidden while erasing, bound connectors resolved)
  const displayed = useMemo(() => {
    let list = elements;
    if (live.override) list = list.map((el) => el.id === live.override!.id ? live.override! : el);
    if (live.hidden?.size) list = list.filter((el) => !live.hidden!.has(el.id));
    const boxes = new Map(list.filter((el) => el.kind !== "line").map((el) => [el.id, elementBox(el)]));
    return list.map((el) => el.kind === "line" && (el.data.from || el.data.to)
      ? { ...el, data: resolveLine(el.data, (id) => boxes.get(id) ?? null) } : el);
  }, [elements, live.override, live.hidden]);
  const selectedEl = displayed.find((el) => el.id === selected) ?? null;

  // ---------- changes + history
  const commit = useCallback((changes: ElementChange[]) => {
    if (!editable || changes.length === 0) return;
    board.apply(changes);
    setHistory((h) => record(h, changes));
  }, [board, editable]);
  const doUndo = () => { const step = undo(history); if (step) { board.apply(step.changes); setHistory(step.history); setSelected(null); } };
  const doRedo = () => { const step = redo(history); if (step) { board.apply(step.changes); setHistory(step.history); } };
  const newEl = (el: Omit<BoardElement, "id" | "z">): BoardElement => ({ ...el, id: crypto.randomUUID(), z: nextZ(elements) } as BoardElement);
  const addElements = (list: BoardElement[]) => commit(list.map((el) => ({ id: el.id, before: null, after: el })));

  // ---------- coordinates
  const screenPoint = (event: { clientX: number; clientY: number }): Point => {
    const rect = viewRef.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const center = (): Point => {
    const rect = viewRef.current?.getBoundingClientRect();
    return toWorld(view, { x: (rect?.width ?? 800) / 2, y: (rect?.height ?? 600) / 2 });
  };
  const noteBoxes = (): Box[] => {
    const rect = viewRef.current?.getBoundingClientRect();
    if (!rect) return [];
    return [...(viewRef.current?.querySelectorAll<HTMLElement>("[data-board-note]") ?? [])].map((node) => {
      const r = node.getBoundingClientRect();
      const a = toWorld(viewRefState.current, { x: r.left - rect.left, y: r.top - rect.top });
      return { x: a.x, y: a.y, w: r.width / viewRefState.current.scale, h: r.height / viewRefState.current.scale };
    });
  };
  const fit = () => {
    const rect = viewRef.current?.getBoundingClientRect();
    if (!rect) return;
    const box = unionBox([...displayed.map(elementBox), ...noteBoxes()]);
    setView(fitBox(box, { w: rect.width, h: rect.height }, 96));
  };
  const zoomBy = (direction: 1 | -1) => {
    const rect = viewRef.current?.getBoundingClientRect();
    setView((v) => zoomAt(v, stepZoom(v.scale, direction), { x: (rect?.width ?? 0) / 2, y: (rect?.height ?? 0) / 2 }));
  };
  const resetZoom = () => {
    const rect = viewRef.current?.getBoundingClientRect();
    setView((v) => zoomAt(v, 1, { x: (rect?.width ?? 0) / 2, y: (rect?.height ?? 0) / 2 }));
  };

  // First load: frame the existing content once (notes + elements).
  useLayoutEffect(() => {
    if (fitted.current || board.isLoading) return;
    fitted.current = true;
    const id = requestAnimationFrame(() => {
      const box = unionBox([...elements.map(elementBox), ...noteBoxes()]);
      const rect = viewRef.current?.getBoundingClientRect();
      if (box && rect) setView(fitBox(box, { w: rect.width, h: rect.height }, 96));
    });
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board.isLoading]);

  // ---------- wheel: Ctrl/⌘ + wheel zooms at the cursor, plain wheel/trackpad pans
  useEffect(() => {
    const node = viewRef.current;
    if (!node) return;
    const onWheel = (event: WheelEvent) => {
      if ((event.target as HTMLElement).closest("[data-widget-control], textarea")) return;
      event.preventDefault();
      const rect = node.getBoundingClientRect();
      const anchor = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      if (event.ctrlKey || event.metaKey) setView((v) => zoomAt(v, v.scale * Math.exp(-event.deltaY * 0.0015 * (event.deltaMode === 1 ? 16 : 1)), anchor));
      else setView((v) => ({ ...v, x: v.x - event.deltaX, y: v.y - event.deltaY }));
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, []);

  // ---------- fullscreen
  // The whole document goes fullscreen and the board covers it (fixed): dialogs, menus and toasts are
  // portaled to <body>, so they stay visible. Without the Fullscreen API (iPhone) the board still covers
  // the screen. The browser's own exit (Esc, back gesture) leaves the mode too.
  useEffect(() => {
    const onChange = () => {
      if (document.fullscreenElement) return;
      if (nativeFullscreen.current) { nativeFullscreen.current = false; setFullscreen(false); }
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  useEffect(() => {
    if (!fullscreen) return;
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => { root.style.overflow = previous; };
  }, [fullscreen]);
  const enterFullscreen = () => {
    setFullscreen(true);
    const request = document.documentElement.requestFullscreen?.bind(document.documentElement);
    if (!request || document.fullscreenElement) return;
    try {
      void Promise.resolve(request({ navigationUI: "hide" })).then(() => { nativeFullscreen.current = true; }, () => {});
    } catch { /* CSS fullscreen only */ }
  };
  const exitFullscreen = () => {
    setFullscreen(false);
    if (document.fullscreenElement) { nativeFullscreen.current = false; void document.exitFullscreen?.().catch(() => {}); }
  };
  const toggleFullscreen = () => (fullscreen ? exitFullscreen() : enterFullscreen());
  const present = () => {
    if (!fullscreen) enterFullscreen();
    setTool("laser");
  };

  // ---------- phone in landscape: fit the board to the visible part of the scrolling page and bring it
  // into view on rotation (the page header stays reachable by scrolling above the board).
  useLayoutEffect(() => {
    if (!compact) { setFitHeight(null); return; }
    const node = outerRef.current;
    if (!node) return;
    const area = (node.closest("main") as HTMLElement | null) ?? null;
    // Leaves room for the app menu tab that hangs below the top bar (scroll-margin-top below).
    const measure = () => setFitHeight(Math.max(240, Math.floor((area?.clientHeight ?? window.innerHeight) - 36)));
    measure();
    const frame = requestAnimationFrame(() => node.scrollIntoView?.({ block: "start", behavior: "auto" }));
    window.addEventListener("resize", measure);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("resize", measure); };
  }, [compact]);

  // ---------- laser: temporary trail that fades out by itself (never saved)
  const drawLaser = useCallback(() => {
    const canvas = laserRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const now = performance.now();
    laserTrail.current = laserTrail.current.filter((p) => now - p.t < LASER_LIFE_MS);
    const { width, height } = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * dpr)) { canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const pts = laserTrail.current;
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    for (let i = 1; i < pts.length; i++) {
      if (pts[i].gap) continue;
      const alpha = Math.max(0, 1 - (now - pts[i].t) / LASER_LIFE_MS);
      ctx.strokeStyle = `rgba(239, 68, 68, ${alpha})`;
      ctx.shadowColor = `rgba(239, 68, 68, ${alpha * 0.8})`;
      ctx.shadowBlur = 12;
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(pts[i - 1].x, pts[i - 1].y); ctx.lineTo(pts[i].x, pts[i].y); ctx.stroke();
    }
    const last = pts[pts.length - 1];
    if (last && gesture.current?.type === "laser") {
      ctx.fillStyle = "rgba(239, 68, 68, 0.95)"; ctx.shadowBlur = 16;
      ctx.beginPath(); ctx.arc(last.x, last.y, 5, 0, Math.PI * 2); ctx.fill();
    }
    laserFrame.current = pts.length > 0 ? requestAnimationFrame(drawLaser) : 0;
  }, []);
  const pushLaser = (p: Point, gap = false) => {
    laserTrail.current.push({ ...p, t: performance.now(), gap });
    if (!laserFrame.current) laserFrame.current = requestAnimationFrame(drawLaser);
  };
  useEffect(() => () => cancelAnimationFrame(laserFrame.current), []);

  // ---------- pointer gestures
  const elementAt = (world: Point, exceptLines = false, touch = false) =>
    topHit(exceptLines ? displayed.filter((el) => el.kind !== "line") : displayed, world, (touch ? 12 : 6) / view.scale);
  const noteIdAt = (clientX: number, clientY: number): string | null => {
    const node = document.elementFromPoint?.(clientX, clientY) as HTMLElement | null;
    return node?.closest<HTMLElement>("[data-board-note]")?.dataset.boardNote ?? null;
  };

  const startEditing = (element: BoardElement, isNew: boolean) => { setEditing({ element, isNew }); setSelected(element.id); };

  const startPinch = () => {
    const [a, b] = [...touches.current.values()];
    // Whatever one finger had started (stroke, shape, move, connector…) is dropped, never saved.
    gesture.current = { type: "pinch", dist: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, view: viewRefState.current };
    setLive({});
  };

  // Fingers are tracked in the capture phase, so a pinch also starts over widgets and post-its (whose
  // own handlers stop the event); the second finger never presses a widget button.
  const onTouchDownCapture = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "touch" || editing) return;
    touches.current.set(event.pointerId, screenPoint(event));
    if (touches.current.size < 2) return;
    event.stopPropagation();
    viewRef.current?.setPointerCapture?.(event.pointerId);
    startPinch();
  };
  const pinchEnded = useRef(false);
  const onTouchEndCapture = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "touch") return;
    touches.current.delete(event.pointerId);
    if (gesture.current?.type === "pinch") { pinchEnded.current = true; if (touches.current.size < 2) gesture.current = null; }
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    pinchEnded.current = false;
    if (editing || gesture.current?.type === "pinch") return;
    if (target.closest("[data-widget-control]")) return;
    const screen = screenPoint(event);
    const world = toWorld(view, screen);
    const capture = () => viewRef.current?.setPointerCapture?.(event.pointerId);
    if (event.button === 1 || spaceHeld || tool === "hand" || (event.button === 0 && tool === "select" && readOnly && !target.closest("[data-board-note]"))) {
      gesture.current = { type: "pan", start: screen, view };
      capture();
      return;
    }
    if (event.button !== 0) return;
    if (tool === "laser") { gesture.current = { type: "laser" }; pushLaser(screen, true); capture(); return; }
    if (tool === "select") {
      if (target.closest("[data-board-note]")) return; // post-its keep their own drag, menus and editor
      if (target.closest("[data-resize-handle]") && selectedEl && editable) {
        gesture.current = { type: "resize", origin: selectedEl, start: world };
        capture();
        return;
      }
      // Widgets are real DOM targets (above post-its): the one under the pointer wins over geometry.
      const domId = target.closest<HTMLElement>("[data-element]")?.dataset.element;
      const hit = (domId && displayed.find((el) => el.id === domId)) || elementAt(world, false, event.pointerType === "touch");
      if (hit) {
        setSelected(hit.id);
        if (editable) { gesture.current = { type: "move", origin: hit, start: world, moved: false }; capture(); }
        return;
      }
      setSelected(null);
      gesture.current = { type: "pan", start: screen, view };
      capture();
      return;
    }
    if (!editable) return;
    if (tool === "pen" || tool === "highlighter") {
      gesture.current = { type: "draw", points: [world.x, world.y] };
      capture();
      return;
    }
    if (tool === "eraser") { gesture.current = { type: "erase", ids: new Set(erasedBy(displayed, [world], 8 / view.scale)) }; setLive({ hidden: new Set((gesture.current as { ids: Set<string> }).ids) }); capture(); return; }
    if (tool === "shape" || tool === "line" || tool === "arrow") { gesture.current = { type: "create", start: world, current: world }; capture(); return; }
    if (tool === "connector") {
      const noteId = noteIdAt(event.clientX, event.clientY);
      const hit = noteId ? null : elementAt(world, true);
      if (!noteId && !hit) return;
      gesture.current = { type: "connect", from: noteId ? { kind: "note", id: noteId } : { kind: "element", id: hit!.id }, current: world };
      capture();
      return;
    }
    if (tool === "text") {
      const hit = elementAt(world);
      if (hit && (hit.kind === "text" || hit.kind === "shape")) { startEditing(hit, false); return; }
      startEditing(newEl({ kind: "text", data: { x: world.x, y: world.y - 14, w: 280, text: "", color: options.ink, fontSize: 24 } }), true);
      setTool("select");
      return;
    }
    if (tool === "note") { onCreateNote?.({ x: world.x, y: world.y }); setTool("select"); }
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "touch" && touches.current.has(event.pointerId)) touches.current.set(event.pointerId, screenPoint(event));
    const g = gesture.current;
    if (!g) return;
    const screen = screenPoint(event);
    const world = toWorld(view, screen);
    switch (g.type) {
      case "pinch": {
        const [a, b] = [...touches.current.values()];
        if (!a || !b) return;
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const scale = clampZoom(g.view.scale * Math.hypot(b.x - a.x, b.y - a.y) / g.dist);
        const anchor = toWorld(g.view, g.mid);
        setView({ scale, x: mid.x - anchor.x * scale, y: mid.y - anchor.y * scale });
        break;
      }
      case "pan": setView({ ...g.view, x: g.view.x + screen.x - g.start.x, y: g.view.y + screen.y - g.start.y }); break;
      case "laser": pushLaser(screen); break;
      case "draw": {
        g.points.push(world.x, world.y);
        const highlight = tool === "highlighter";
        setLive({ draft: { id: "draft", z: 1e9, kind: "stroke", data: { points: [...g.points], color: highlight ? options.highlight : options.ink, width: highlight ? 18 : options.width, opacity: highlight ? 0.4 : 1 } } });
        break;
      }
      case "erase": {
        for (const id of erasedBy(displayed, [world], 8 / view.scale)) g.ids.add(id);
        setLive({ hidden: new Set(g.ids) });
        break;
      }
      case "create": {
        g.current = world;
        setLive({ draft: draftFromCreate(g.start, world, false) });
        break;
      }
      case "connect": {
        g.current = world;
        const fromBox = g.from.kind === "element" ? displayed.find((el) => el.id === g.from.id) : null;
        const from = fromBox ? elementBox(fromBox) : noteBoxFor(g.from.id);
        if (from) setLive({ connect: { from: { x: from.x + from.w / 2, y: from.y + from.h / 2 }, to: world } });
        break;
      }
      case "move": {
        const dx = world.x - g.start.x, dy = world.y - g.start.y;
        if (!g.moved && Math.hypot(dx * view.scale, dy * view.scale) < (event.pointerType === "touch" ? TOUCH_DRAG_THRESHOLD : DRAG_THRESHOLD)) return;
        g.moved = true;
        setLive({ override: translate(g.origin, dx, dy) });
        break;
      }
      case "resize": {
        const box = elementBox(g.origin);
        setLive({ override: resizeTo(g.origin, box.w + world.x - g.start.x, box.h + world.y - g.start.y, g.origin.kind === "image" || event.shiftKey) });
        break;
      }
    }
  };

  const noteBoxFor = (id: string): Box | null => {
    const node = viewRef.current?.querySelector<HTMLElement>(`[data-board-note="${CSS.escape(id)}"]`);
    const rect = viewRef.current?.getBoundingClientRect();
    if (!node || !rect) return null;
    const r = node.getBoundingClientRect();
    const a = toWorld(view, { x: r.left - rect.left, y: r.top - rect.top });
    return { x: a.x, y: a.y, w: r.width / view.scale, h: r.height / view.scale };
  };

  const draftFromCreate = (start: Point, end: Point, final: boolean): BoardElement => {
    const tiny = Math.hypot(end.x - start.x, end.y - start.y) < 8 / view.scale;
    if (tool === "shape") {
      const box = tiny && final ? { x: start.x - 80, y: start.y - 50, w: 160, h: 100 }
        : { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), w: Math.abs(end.x - start.x), h: Math.abs(end.y - start.y) };
      return { id: "draft", z: 1e9, kind: "shape", data: { shape: options.shape, ...box, fill: options.fill, stroke: "#5b6b62", text: "", textColor: "#1f2a24", fontSize: 20 } };
    }
    const to = tiny && final ? { x: start.x + 160, y: start.y } : end;
    return { id: "draft", z: 1e9, kind: "line", data: { x1: start.x, y1: start.y, x2: to.x, y2: to.y, color: options.ink, width: options.width, arrowEnd: tool === "arrow" } };
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    // A pinch ends when a finger lifts (onTouchEndCapture); the finger left on the board does nothing
    // until it lifts too.
    if (pinchEnded.current) { pinchEnded.current = false; return; }
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    const world = toWorld(view, screenPoint(event));
    setLive({});
    switch (g.type) {
      case "laser": pushLaser(screenPoint(event)); break;
      case "draw": {
        const highlight = tool === "highlighter";
        const points = simplifyPoints(g.points.length === 2 ? [...g.points, g.points[0] + 0.1, g.points[1] + 0.1] : g.points);
        addElements([newEl({ kind: "stroke", data: { points, color: highlight ? options.highlight : options.ink, width: highlight ? 18 : options.width, opacity: highlight ? 0.4 : 1 } })]);
        break;
      }
      case "erase": if (g.ids.size) commit(deletionChanges(elements, [...g.ids])); break;
      case "create": {
        const draft = draftFromCreate(g.start, world, true);
        const el = { ...draft, id: crypto.randomUUID(), z: nextZ(elements) } as BoardElement;
        addElements([el]);
        setTool("select");
        setSelected(el.id);
        if (el.kind === "shape") startEditing(el, false);
        break;
      }
      case "connect": {
        const noteId = noteIdAt(event.clientX, event.clientY);
        const hit = noteId ? null : elementAt(world, true);
        if (g.from.kind === "note" && noteId && noteId !== g.from.id) { onConnectNotes?.(g.from.id, noteId); break; }
        if (g.from.kind === "element" && hit && hit.id !== g.from.id) {
          addElements([newEl({ kind: "line", data: { x1: 0, y1: 0, x2: 0, y2: 0, color: options.ink, width: Math.max(2, options.width - 1), arrowEnd: true, from: g.from.id, to: hit.id } as LineData })]);
          break;
        }
        if ((g.from.kind === "note" && hit) || (g.from.kind === "element" && noteId)) toast.info(t("whiteboard.connectMixed"), { id: "whiteboard-feedback" });
        break;
      }
      case "move": {
        if (g.moved && live.override) { commit([{ id: g.origin.id, before: g.origin, after: live.override }]); break; }
        // Touch has no reliable dblclick: a second tap on the same text/shape edits it.
        if (event.pointerType !== "touch" || !editable || (g.origin.kind !== "text" && g.origin.kind !== "shape")) break;
        const now = Date.now();
        if (lastTap.current?.id === g.origin.id && now - lastTap.current.at < DOUBLE_TAP_MS) { lastTap.current = null; startEditing(g.origin, false); }
        else lastTap.current = { id: g.origin.id, at: now };
        break;
      }
      case "resize": if (live.override) commit([{ id: g.origin.id, before: g.origin, after: live.override }]); break;
    }
  };

  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!editable || tool !== "select" || (event.target as HTMLElement).closest("[data-board-note], [data-widget-control]")) return;
    const world = toWorld(view, screenPoint(event));
    const hit = elementAt(world);
    if (hit && (hit.kind === "text" || hit.kind === "shape")) startEditing(hit, false);
    else if (!hit) startEditing(newEl({ kind: "text", data: { x: world.x, y: world.y - 14, w: 280, text: "", color: options.ink, fontSize: 24 } }), true);
  };

  // ---------- text editing
  // Focus after the pointer press finishes: the browser's own mousedown focus would otherwise blur
  // (and discard) a text box created by that same press.
  const focusEditor = useCallback((node: HTMLTextAreaElement | null) => {
    if (node) window.setTimeout(() => { node.focus(); node.setSelectionRange(node.value.length, node.value.length); }, 0);
  }, []);
  const finishEditing = (value: string | null) => {
    const current = editing;
    setEditing(null);
    if (!current || value === null) return;
    const el = current.element;
    const text = value.replace(/\s+$/, "");
    if (el.kind === "text") {
      if (current.isNew) { if (text) addElements([{ ...el, data: { ...el.data, text } }]); return; }
      if (!text) { commit(deletionChanges(elements, [el.id])); return; }
      if (text !== el.data.text) commit([{ id: el.id, before: el, after: { ...el, data: { ...el.data, text } } }]);
    } else if (el.kind === "shape" && text !== (el.data.text ?? "")) {
      const before = elements.find((e) => e.id === el.id) ?? el;
      commit([{ id: el.id, before, after: { ...before, data: { ...(before.data as ShapeData), text } } as BoardElement }]);
    }
  };

  // ---------- insert actions
  const insertWidget = (kind: WidgetKind) => {
    if (!editable) return;
    const c = center(), size = WIDGET_SIZE[kind];
    const el = newEl({ kind: "widget", data: { widget: kind, x: c.x - size.w / 2, y: c.y - size.h / 2, ...size, state: newWidgetState(kind, { team: t("whiteboard.widgets.team") }) } });
    addElements([el]);
    setTool("select");
    setSelected(el.id);
  };
  const labels: TemplateLabels = {
    topic: t("whiteboard.tpl.topic"), idea: t("whiteboard.tpl.idea"), vennA: "A", vennB: "B", both: t("whiteboard.tpl.both"),
    brainstorm: t("whiteboard.templateNames.brainstorm"), pros: t("whiteboard.tpl.pros"), cons: t("whiteboard.tpl.cons"),
    prosConsTitle: t("whiteboard.templateNames.proscons"), know: t("whiteboard.tpl.know"), want: t("whiteboard.tpl.want"),
    learned: t("whiteboard.tpl.learned"), kwlTitle: t("whiteboard.templateNames.kwl"), timelineTitle: t("whiteboard.templateNames.timeline"), step: t("whiteboard.tpl.step"),
  };
  const insertTemplate = (id: TemplateId) => {
    if (!editable) return;
    addElements(buildTemplate(id, center(), labels, () => crypto.randomUUID(), nextZ(elements)));
    setTool("select");
  };
  const insertSticker = (emoji: string) => {
    const c = center();
    addElements([newEl({ kind: "text", data: { x: c.x - 40, y: c.y - 40, w: 96, text: emoji, color: "#1f2a24", fontSize: 64 } })]);
  };
  const onImageFile = async (file: File | undefined) => {
    if (!file || !editable) return;
    try {
      const { src, w, h } = await imageFileToDataUrl(file);
      const scale = Math.min(1, 480 / w);
      const c = center();
      const el = newEl({ kind: "image", data: { x: c.x - (w * scale) / 2, y: c.y - (h * scale) / 2, w: w * scale, h: h * scale, src } });
      addElements([el]);
      setTool("select");
      setSelected(el.id);
    } catch (error) {
      toast.error(t((error as Error).message === "image_too_large" ? "whiteboard.imageTooLarge" : "whiteboard.imageError"), { id: "whiteboard-feedback" });
    }
  };

  // ---------- selection actions
  const updateSelected = (patch: (el: BoardElement) => BoardElement) => {
    const el = elements.find((e) => e.id === selected);
    if (el) commit([{ id: el.id, before: el, after: patch(el) }]);
  };
  const removeSelected = () => { if (selected) { commit(deletionChanges(elements, [selected])); setSelected(null); } };
  const duplicateSelected = () => {
    const el = elements.find((e) => e.id === selected);
    if (!el || (el.kind === "line" && (el.data.from || el.data.to))) return;
    const copy = { ...translate(el, 24, 24), id: crypto.randomUUID(), z: nextZ(elements) } as BoardElement;
    addElements([copy]);
    setSelected(copy.id);
  };
  const layer = (to: "front" | "back") => updateSelected((el) => ({ ...el, z: to === "front" ? nextZ(elements) : Math.min(0, ...elements.map((e) => e.z)) - 1 }));
  const recolor = (color: string) => updateSelected((el) => el.kind === "shape" ? { ...el, data: { ...el.data, fill: color } }
    : el.kind === "stroke" || el.kind === "line" || el.kind === "text" ? { ...el, data: { ...el.data, color } } as BoardElement : el);

  // ---------- keyboard (only while the pointer is over the board or focus is inside it)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (target.closest?.("input, textarea, [contenteditable=true], [role=dialog], [role=alertdialog]")) return;
      if (!hovered.current && !outerRef.current?.contains(document.activeElement)) return;
      const mod = event.ctrlKey || event.metaKey;
      if (event.key === " " && !event.repeat) { setSpaceHeld(true); event.preventDefault(); return; }
      if (mod && event.key.toLowerCase() === "z") { event.preventDefault(); if (event.shiftKey) doRedo(); else doUndo(); return; }
      if (mod && event.key.toLowerCase() === "y") { event.preventDefault(); doRedo(); return; }
      if (mod && event.key.toLowerCase() === "d") { event.preventDefault(); duplicateSelected(); return; }
      if (mod && (event.key === "=" || event.key === "+")) { event.preventDefault(); zoomBy(1); return; }
      if (mod && event.key === "-") { event.preventDefault(); zoomBy(-1); return; }
      if (mod && event.key === "0") { event.preventDefault(); resetZoom(); return; }
      if (mod) return;
      if ((event.key === "Delete" || event.key === "Backspace") && selected) { event.preventDefault(); removeSelected(); return; }
      if (event.key === "Escape") { setSelected(null); setTool("select"); return; }
      const map: Record<string, Tool> = { v: "select", h: "hand", p: "pen", m: "highlighter", e: "eraser", k: "laser", r: "shape", a: "arrow", l: "line", c: "connector", t: "text", n: "note" };
      const next = map[event.key.toLowerCase()];
      if (next && (editable || next === "select" || next === "hand" || next === "laser") && (next !== "note" || notesEnabled)) setTool(next);
    };
    const onKeyUp = (event: KeyboardEvent) => { if (event.key === " ") setSpaceHeld(false); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("keyup", onKeyUp); };
  });

  // ---------- rendering
  const gridSize = 24 * view.scale;
  const backgroundStyle: CSSProperties = background === "dots"
    ? { backgroundImage: `radial-gradient(circle, #c9d1cc ${Math.max(0.8, 1.3 * Math.min(1.4, view.scale))}px, transparent ${Math.max(0.9, 1.4 * Math.min(1.4, view.scale))}px)`, backgroundSize: `${gridSize}px ${gridSize}px`, backgroundPosition: `${view.x}px ${view.y}px` }
    : background === "grid"
      ? { backgroundImage: "linear-gradient(to right, rgba(91,107,98,0.12) 1px, transparent 1px), linear-gradient(to bottom, rgba(91,107,98,0.12) 1px, transparent 1px)", backgroundSize: `${gridSize}px ${gridSize}px`, backgroundPosition: `${view.x}px ${view.y}px` }
      : {};
  const cursor = spaceHeld || tool === "hand" ? (gesture.current?.type === "pan" ? "grabbing" : "grab")
    : tool === "pen" || tool === "highlighter" || tool === "shape" || tool === "line" || tool === "arrow" || tool === "connector" ? "crosshair"
    : tool === "text" ? "text" : tool === "eraser" ? "cell" : tool === "laser" ? "crosshair" : tool === "note" ? "copy" : "default";
  const boxed = displayed.filter((el) => el.kind === "shape" || el.kind === "text" || el.kind === "image" || el.kind === "widget");
  const ink = [...displayed.filter((el) => el.kind === "stroke" || el.kind === "line"), ...(live.draft ? [live.draft] : [])];
  const notesInteractive = tool === "select" || tool === "connector";
  const saveLabel = board.error ? t("whiteboard.loadError") : board.isLoading ? t("whiteboard.loading")
    : board.saveState === "local" ? t("whiteboard.localOnly") : board.saveState === "saving" ? t("whiteboard.saving")
    : board.saveState === "error" ? t("whiteboard.saveFailed") : t("whiteboard.saved");
  const selBox = selectedEl ? elementBox(selectedEl) : null;
  const selScreen = selBox ? { a: toScreen(view, { x: selBox.x, y: selBox.y }), b: toScreen(view, { x: selBox.x + selBox.w, y: selBox.y + selBox.h }) } : null;
  const editBox = editing ? elementBox(editing.element) : null;

  return (
    <div ref={outerRef} data-testid="whiteboard" aria-label={title} role="region"
      className={cn("relative w-full select-none overflow-clip bg-[#f8f9f8] text-[#1f2a24]",
        fullscreen ? "fixed inset-0 z-50 h-dvh rounded-none" : compact ? "scroll-mt-7 rounded-xl border border-border/60" : "h-[calc(100dvh-12.5rem)] min-h-[34rem] rounded-2xl border border-border/60")}
      style={!fullscreen && compact ? { height: fitHeight ?? 320 } : undefined} data-compact={compact || undefined}
      onPointerEnter={() => { hovered.current = true; }} onPointerLeave={() => { hovered.current = false; }}>
      <div ref={viewRef} data-testid="whiteboard-viewport" className="absolute inset-0 touch-none overflow-clip outline-none [-webkit-touch-callout:none] [&_*]:touch-none [&_textarea]:touch-auto" style={{ ...backgroundStyle, cursor }}
        onPointerDownCapture={onTouchDownCapture} onPointerUpCapture={onTouchEndCapture} onPointerCancelCapture={onTouchEndCapture}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onDoubleClick={onDoubleClick}>
        <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}>
          {boxed.map((el) => {
            const box = elementBox(el);
            return (
              <div key={el.id} data-element={el.id} data-kind={el.kind} className={cn("absolute", el.kind !== "widget" && "pointer-events-none")}
                style={{ left: box.x, top: box.y, width: box.w, height: el.kind === "text" ? "auto" : box.h, zIndex: el.kind === "widget" ? 15 : 1 }}>
                {el.kind === "shape" && <ShapeView data={el.data} />}
                {el.kind === "text" && editing?.element.id !== el.id && (
                  <div className="whitespace-pre-wrap font-display font-medium leading-snug [overflow-wrap:anywhere]" style={{ fontSize: el.data.fontSize, color: el.data.color }}>{el.data.text}</div>
                )}
                {el.kind === "image" && <img src={el.data.src} alt="" draggable={false} className="h-full w-full rounded-lg object-cover shadow-[0_6px_20px_rgba(31,42,36,0.12)]" />}
                {el.kind === "widget" && <BoardWidget data={el.data} readOnly={!editable}
                  onState={(state) => { const before = elements.find((e) => e.id === el.id); if (before && editable) board.apply([{ id: el.id, before, after: { ...before, data: { ...(before.data as typeof el.data), state } } as BoardElement }]); }} />}
              </div>
            );
          })}
          {renderNotes && (
            // Only the post-its themselves take the pointer: the layer's empty area never covers shapes or widgets.
            <div className={cn("pointer-events-none absolute left-0 top-0", notesInteractive && "[&_[data-board-note]]:pointer-events-auto")} style={{ width: NOTES_WORLD_WIDTH, zIndex: 10 }}
              onClickCapture={(event) => { if (tool !== "select") { event.preventDefault(); event.stopPropagation(); } }}>
              {renderNotes({ scale: view.scale, tool })}
            </div>
          )}
          <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width="1" height="1" style={{ zIndex: 20 }} aria-hidden="true" data-testid="whiteboard-ink">
            {ink.map((el) => el.kind === "stroke" ? (
              <path key={el.id} d={strokePath(el.data.points)} fill="none" stroke={el.data.color} strokeWidth={el.data.width} strokeOpacity={el.data.opacity ?? 1}
                strokeLinecap="round" strokeLinejoin="round" style={el.data.opacity && el.data.opacity < 1 ? { mixBlendMode: "multiply" } : undefined} />
            ) : el.kind === "line" ? (
              <g key={el.id} stroke={el.data.color} fill={el.data.color}>
                <line x1={el.data.x1} y1={el.data.y1} x2={el.data.x2} y2={el.data.y2} strokeWidth={el.data.width} strokeLinecap="round" strokeDasharray={el.data.dashed ? "8 8" : undefined} />
                {el.data.arrowEnd && <polygon points={arrowHead(el.data, 10 + el.data.width * 2)} strokeWidth={1} strokeLinejoin="round" />}
                {el.data.arrowStart && <polygon points={arrowHead(el.data, 10 + el.data.width * 2, true)} strokeWidth={1} strokeLinejoin="round" />}
              </g>
            ) : el.kind === "shape" ? (
              <rect key={el.id} x={el.data.x} y={el.data.y} width={el.data.w} height={el.data.h} rx={el.data.shape === "ellipse" ? Math.min(el.data.w, el.data.h) / 2 : 12}
                fill={el.data.fill} fillOpacity={0.5} stroke="#5b6b62" strokeDasharray="6 4" strokeWidth={1.5 / view.scale} />
            ) : null)}
            {live.connect && <line x1={live.connect.from.x} y1={live.connect.from.y} x2={live.connect.to.x} y2={live.connect.to.y} stroke="hsl(var(--primary))" strokeWidth={2 / view.scale} strokeDasharray="6 6" />}
          </svg>
        </div>
      </div>

      {/* Selection frame (screen space) */}
      {selScreen && !editing && (
        <div className="pointer-events-none absolute z-20 rounded-md border-2 border-primary/70" data-testid="whiteboard-selection"
          style={{ left: selScreen.a.x - 4, top: selScreen.a.y - 4, width: selScreen.b.x - selScreen.a.x + 8, height: selScreen.b.y - selScreen.a.y + 8 }}>
          {editable && selectedEl && selectedEl.kind !== "stroke" && selectedEl.kind !== "line" && (
            <span data-resize-handle className="pointer-events-auto absolute -bottom-2 -right-2 h-3.5 w-3.5 cursor-nwse-resize rounded-sm border-2 border-primary bg-white before:absolute before:-inset-3 before:content-['']"
              onPointerDown={(event) => { event.stopPropagation(); gesture.current = { type: "resize", origin: selectedEl, start: toWorld(view, screenPoint(event)) }; viewRef.current?.setPointerCapture?.(event.pointerId); }} />
          )}
        </div>
      )}
      {selScreen && selectedEl && editable && !editing && !gesture.current && (
        <div className={cn(panel, "absolute z-30 flex items-center gap-0.5 p-1")} data-testid="whiteboard-selection-bar"
          style={{ left: Math.max(8, Math.min((selScreen.a.x + selScreen.b.x) / 2 - 150, (viewRef.current?.clientWidth ?? 800) - 308)), top: Math.max(compact ? 52 : 64, selScreen.a.y - 56) }}>
          {selectedEl.kind !== "image" && selectedEl.kind !== "widget" && (selectedEl.kind === "shape" ? FILL_COLORS.slice(0, 6) : INK_COLORS.slice(0, 6)).map((color) => (
            <button key={color} type="button" aria-label={color} onClick={() => recolor(color)} className="mx-0.5 h-5 w-5 rounded-full border border-black/10" style={{ backgroundColor: color }} />
          ))}
          <IconButton label={t("whiteboard.bringFront")} onClick={() => layer("front")}><ArrowUpToLine /></IconButton>
          <IconButton label={t("whiteboard.sendBack")} onClick={() => layer("back")}><ArrowDownToLine /></IconButton>
          <IconButton label={t("whiteboard.duplicate")} onClick={duplicateSelected}><Copy /></IconButton>
          <IconButton label={t("whiteboard.delete")} onClick={removeSelected}><Trash2 /></IconButton>
        </div>
      )}

      {/* Inline text editor */}
      {editing && editBox && (() => {
        const p = toScreen(view, { x: editBox.x, y: editBox.y });
        const el = editing.element;
        const isShape = el.kind === "shape";
        const fontSize = (el.kind === "text" ? el.data.fontSize : el.kind === "shape" ? el.data.fontSize ?? 20 : 20) * view.scale;
        return (
          <textarea ref={focusEditor} aria-label={t("whiteboard.editText")} data-testid="whiteboard-text-editor"
            defaultValue={el.kind === "text" ? el.data.text : el.kind === "shape" ? el.data.text ?? "" : ""}
            onBlur={(e) => finishEditing(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === "Escape") finishEditing(null); if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.blur(); }}
            className={cn("absolute z-40 resize-none overflow-hidden rounded-md bg-white/80 p-1 font-display font-medium leading-snug outline-none ring-2 ring-primary/60", isShape && "text-center")}
            style={{ left: p.x, top: p.y + (isShape ? Math.max(0, editBox.h * view.scale / 2 - fontSize) : 0), width: Math.max(120, editBox.w * view.scale),
              height: isShape ? fontSize * 2.6 : Math.max(fontSize * 1.6, editBox.h * view.scale + 8), fontSize, color: el.kind === "text" ? el.data.color : "#1f2a24" }} />
        );
      })()}

      <canvas ref={laserRef} aria-hidden="true" className="pointer-events-none absolute inset-0 z-30 h-full w-full" />
      <ConfettiBurst trigger={confetti} />

      {/* Floating panels, kept clear of the notch and system bars (safe areas; 0 on desktop). */}
      <div className="pointer-events-none absolute inset-0 z-30 pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)]">
      <div className="relative h-full w-full">
      <div className={cn("pointer-events-none absolute z-30 flex items-start justify-between", compact ? "inset-x-2 top-2 gap-2" : "inset-x-3 top-3 gap-3")}>
        <div className={cn(panel, "flex min-w-0 items-center gap-2 py-1.5 pr-1.5", compact ? "pl-2.5" : "pl-3")}>
          <StickyNote className="h-4 w-4 shrink-0 text-primary" aria-hidden />
          <h2 className={cn("truncate font-display font-semibold tracking-normal", compact ? "max-w-[9rem] text-sm" : "text-base")}>{title}</h2>
          <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs", board.saveState === "error" || board.error ? "bg-rose-50 text-rose-700" : board.saveState === "local" ? "bg-amber-50 text-amber-800" : "bg-[#eef3ef] text-[#5b6b62]")}
            role="status" title={board.saveState === "local" ? t("whiteboard.localHint") : undefined}>
            {board.saveState === "saving" && <Loader2 className="mr-1 inline h-3 w-3 animate-spin" aria-hidden />}{saveLabel}
          </span>
          {board.error && <button type="button" className="shrink-0 rounded-lg px-2 py-1 text-xs font-semibold text-primary hover:bg-[#eef3ef]" onClick={() => void board.refetch()}>{t("whiteboard.retry")}</button>}
          {notesEnabled && !readOnly && onCreateNote && (
            <button type="button" onClick={() => { const c = center(); onCreateNote({ x: c.x - 144, y: c.y - 80 }); }}
              aria-label={t("workspace.mural.newNote")} title={t("workspace.mural.newNote")}
              className={cn("ml-1 inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#fde68a] text-sm font-semibold text-[#5a4a10] hover:bg-[#fcd34d]", compact ? "h-9 w-9 justify-center" : "h-8 px-2.5")}>
              <Plus className="h-4 w-4" aria-hidden />{!compact && t("workspace.mural.newNote")}
            </button>
          )}
        </div>
        <TopActions readOnly={!editable} onTemplate={insertTemplate} onWidget={insertWidget} onConfetti={() => setConfetti((n) => n + 1)}
          background={background} setBackground={setBackground} fullscreen={fullscreen} onFullscreen={toggleFullscreen} onPresent={present} compact={compact} />
      </div>
      {banner && <div className="pointer-events-auto absolute left-1/2 top-[4.25rem] z-30 w-[min(40rem,calc(100%-2rem))] -translate-x-1/2">{banner}</div>}

      <ToolBar tool={tool} setTool={setTool} options={options} setOptions={setOptions} readOnly={!editable} notesEnabled={notesEnabled && Boolean(onCreateNote)}
        onImage={() => fileRef.current?.click()} onSticker={insertSticker} compact={compact} />
      <ZoomBar scale={view.scale} onZoom={zoomBy} onReset={resetZoom} onFit={fit} canUndo={history.past.length > 0} canRedo={history.future.length > 0}
        onUndo={doUndo} onRedo={doRedo} readOnly={!editable} compact={compact} />
      {!compact && <HelpButton />}
      </div>
      </div>
      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" aria-hidden="true" tabIndex={-1}
        onChange={(e) => { void onImageFile(e.target.files?.[0]); e.target.value = ""; }} />
    </div>
  );
}
