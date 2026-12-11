/**
 * Whiteboard engine (pure). Free elements of ONE board — the personal "Meu Mural" (projectId null)
 * or a project's board — stored in public.workspace_board_elements
 * (docs/migrations/20261227120000_workspace_board_elements_manual.sql). Post-its stay in
 * workspace_notes (with their connections and images) and are drawn by the same canvas.
 * Coordinates are world units (1 unit = 1 CSS px at 100% zoom); the notes share the same space.
 */
export type ShapeKind = "rect" | "ellipse" | "diamond" | "triangle";
export type WidgetKind = "timer" | "dice" | "picker" | "score";

export interface StrokeData { points: number[]; color: string; width: number; opacity?: number }
export interface ShapeData {
  shape: ShapeKind; x: number; y: number; w: number; h: number;
  fill: string; stroke: string; text?: string; textColor?: string; fontSize?: number;
}
export interface LineData {
  x1: number; y1: number; x2: number; y2: number; color: string; width: number;
  arrowEnd?: boolean; arrowStart?: boolean; dashed?: boolean;
  /** Connector ends bound to other elements: the line follows them when they move. */
  from?: string; to?: string;
}
export interface TextData { x: number; y: number; w: number; text: string; color: string; fontSize: number; hand?: boolean }
export interface ImageData { x: number; y: number; w: number; h: number; src: string }
export interface TimerState { mode: "countdown" | "stopwatch"; durationMs: number; elapsedMs: number; startedAt: number | null }
export interface DiceState { count: number; values: number[]; rolledAt: number | null }
export interface PickerState { names: string[]; useStudents: boolean; picked: string[]; current: string | null }
export interface ScoreState { teams: { name: string; score: number; color: string }[] }
export type WidgetState = TimerState | DiceState | PickerState | ScoreState;
export interface WidgetData { widget: WidgetKind; x: number; y: number; w: number; h: number; state: WidgetState }

export type BoardElement =
  | { id: string; z: number; kind: "stroke"; data: StrokeData }
  | { id: string; z: number; kind: "shape"; data: ShapeData }
  | { id: string; z: number; kind: "line"; data: LineData }
  | { id: string; z: number; kind: "text"; data: TextData }
  | { id: string; z: number; kind: "image"; data: ImageData }
  | { id: string; z: number; kind: "widget"; data: WidgetData };
export type ElementKind = BoardElement["kind"];
export const ELEMENT_KINDS: readonly ElementKind[] = ["stroke", "shape", "line", "text", "image", "widget"];

/** One element change: before null = created, after null = deleted. Undo applies `before`. */
export interface ElementChange { id: string; before: BoardElement | null; after: BoardElement | null }

export interface Point { x: number; y: number }
export interface Box { x: number; y: number; w: number; h: number }

export type Tool =
  | "select" | "hand" | "pen" | "highlighter" | "eraser" | "laser"
  | "shape" | "line" | "arrow" | "connector" | "text" | "note" | "image" | "sticker";

/** Bloom-friendly palette for ink and shapes (soft fills, readable strokes). */
export const INK_COLORS = ["#1f2a24", "#2f6b4f", "#2563eb", "#7c3aed", "#db2777", "#ea580c", "#eab308"] as const;
export const FILL_COLORS = ["#fde68a", "#fecaca", "#bbf7d0", "#bfdbfe", "#e9d5ff", "#fbcfe8", "#fed7aa", "#ffffff"] as const;
export const STICKERS = ["👍", "❤️", "⭐", "💯", "🎉", "✅", "💡", "😊"] as const;
