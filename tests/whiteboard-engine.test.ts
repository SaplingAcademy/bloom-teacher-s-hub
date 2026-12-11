import { describe, expect, it } from "vitest";
import { applyChanges, deletionChanges, elementBox, erasedBy, nextZ, resolveLine, topHit, translate } from "../src/lib/whiteboard/geometry";
import { emptyHistory, record, redo, undo } from "../src/lib/whiteboard/history";
import { TEMPLATE_IDS, buildTemplate, type TemplateLabels } from "../src/lib/whiteboard/templates";
import { parseElement } from "../src/lib/whiteboard/data";
import { stepZoom, toScreen, toWorld, zoomAt } from "../src/lib/whiteboard/viewport";
import {
  addTeam, changeScore, drawName, formatClock, newWidgetState, parseNames, removeTeam, rollDice, timerDisplayMs, timerFinished, timerPause,
  timerReset, timerStart,
} from "../src/lib/whiteboard/widgets";
import type { BoardElement, DiceState, PickerState, ScoreState, TimerState } from "../src/lib/whiteboard/types";

const shape = (id: string, x: number, y: number, z = 1): BoardElement =>
  ({ id, z, kind: "shape", data: { shape: "rect", x, y, w: 100, h: 60, fill: "#fff", stroke: "#000" } });
const stroke = (id: string, points: number[], z = 1): BoardElement => ({ id, z, kind: "stroke", data: { points, color: "#000", width: 4 } });

describe("whiteboard viewport", () => {
  it("converts between screen and world and zooms around the cursor", () => {
    const view = { x: 100, y: 50, scale: 2 };
    expect(toWorld(view, toScreen(view, { x: 7, y: -3 }))).toEqual({ x: 7, y: -3 });
    const zoomed = zoomAt(view, 4, { x: 300, y: 250 });
    expect(toWorld(zoomed, { x: 300, y: 250 })).toEqual(toWorld(view, { x: 300, y: 250 }));
    expect(zoomAt(view, 99, { x: 0, y: 0 }).scale).toBe(4);
    expect(stepZoom(1, 1)).toBe(1.25);
    expect(stepZoom(1, -1)).toBe(0.9);
  });
});

describe("whiteboard geometry", () => {
  it("hits the top element and moves it", () => {
    const a = shape("a", 0, 0, 1), b = shape("b", 50, 20, 2);
    expect(topHit([a, b], { x: 60, y: 30 })?.id).toBe("b");
    expect(topHit([a, b], { x: 500, y: 500 })).toBeNull();
    expect(elementBox(translate(a, 10, 5))).toMatchObject({ x: 10, y: 5 });
    expect(nextZ([a, b])).toBe(3);
  });

  it("erases only ink touched by the eraser", () => {
    const ink = stroke("s", [0, 0, 100, 0]);
    expect(erasedBy([ink, shape("a", 0, 0)], [{ x: 50, y: 2 }], 6)).toEqual(["s"]);
    expect(erasedBy([ink], [{ x: 50, y: 40 }], 6)).toEqual([]);
  });

  it("bound connectors follow their elements and are removed with them", () => {
    const a = shape("a", 0, 0), b = shape("b", 300, 0);
    const line: BoardElement = { id: "l", z: 3, kind: "line", data: { x1: 0, y1: 0, x2: 0, y2: 0, color: "#000", width: 2, from: "a", to: "b" } };
    const resolved = resolveLine(line.kind === "line" ? line.data : (null as never), (id) => elementBox(id === "a" ? a : b));
    expect(resolved.x1).toBeGreaterThanOrEqual(100);
    expect(resolved.x2).toBeLessThanOrEqual(300);
    expect(deletionChanges([a, b, line], ["a"]).map((c) => c.id).sort()).toEqual(["a", "l"]);
  });
});

describe("whiteboard history", () => {
  it("undoes and redoes a step", () => {
    const a = shape("a", 0, 0);
    const moved = translate(a, 40, 0);
    let history = record(emptyHistory(), [{ id: "a", before: a, after: moved }]);
    let elements = [moved];
    const back = undo(history)!;
    elements = applyChanges(elements, back.changes);
    expect(elementBox(elements[0]).x).toBe(0);
    history = back.history;
    const again = redo(history)!;
    expect(elementBox(applyChanges(elements, again.changes)[0]).x).toBe(40);
    expect(undo(emptyHistory())).toBeNull();
  });
});

describe("whiteboard widgets", () => {
  it("timer starts, pauses, finishes and resets", () => {
    const timer = { ...(newWidgetState("timer", { team: "T" }) as TimerState), durationMs: 60_000 };
    const running = timerStart(timer, 1000);
    expect(timerDisplayMs(running, 31_000)).toBe(30_000);
    const paused = timerPause(running, 31_000);
    expect(timerDisplayMs(paused, 999_999)).toBe(30_000);
    expect(timerFinished(running, 61_000)).toBe(true);
    expect(timerDisplayMs(timerReset(paused), 0)).toBe(60_000);
    expect(formatClock(65_000)).toBe("01:05");
  });

  it("dice give values between 1 and 6", () => {
    const dice = { ...(newWidgetState("dice", { team: "T" }) as DiceState), count: 3 };
    expect(rollDice(dice, () => 0, 1).values).toEqual([1, 1, 1]);
    expect(rollDice(dice, () => 0.999, 1).values).toEqual([6, 6, 6]);
  });

  it("draws one name at a time without repeating until everyone was drawn", () => {
    const pool = parseNames("Ana\nBruno, Carla\nana");
    expect(pool).toEqual(["Ana", "Bruno", "Carla"]);
    let state = newWidgetState("picker", { team: "T" }) as PickerState;
    const seen = new Set<string>();
    for (let i = 0; i < 3; i++) { state = drawName(state, pool, () => 0); seen.add(state.current!); }
    expect(seen.size).toBe(3);
    state = drawName(state, pool, () => 0);
    expect(state.picked).toHaveLength(1);
  });

  it("scoreboard adds, removes and changes points", () => {
    let score = newWidgetState("score", { team: "Equipe" }) as ScoreState;
    score = addTeam(score, "B");
    score = changeScore(score, 1, 3);
    score = changeScore(score, 1, -1);
    expect(score.teams[1].score).toBe(2);
    expect(removeTeam({ teams: [score.teams[0]] }, 0).teams).toHaveLength(1);
  });
});

describe("whiteboard templates and stored rows", () => {
  const labels = new Proxy({}, { get: (_, key) => String(key) }) as TemplateLabels;
  it.each(TEMPLATE_IDS)("%s builds valid elements around the centre", (id) => {
    let n = 0;
    const els = buildTemplate(id, { x: 500, y: 400 }, labels, () => `id-${n++}`, 10);
    expect(els.length).toBeGreaterThan(1);
    for (const el of els) expect(parseElement(el)).not.toBeNull();
    expect(new Set(els.map((el) => el.id)).size).toBe(els.length);
  });

  it("rejects malformed rows and non-image data URLs", () => {
    expect(parseElement({ id: "x", kind: "nope", data: {}, z: 1 })).toBeNull();
    expect(parseElement({ id: "x", kind: "image", data: { x: 0, y: 0, w: 10, h: 10, src: "javascript:alert(1)" }, z: 1 })).toBeNull();
    expect(parseElement({ id: "x", kind: "image", data: { x: 0, y: 0, w: 10, h: 10, src: "data:image/png;base64,AAAA" }, z: 1 })).not.toBeNull();
  });
});
