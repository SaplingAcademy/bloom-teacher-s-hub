import type { BoardElement, Point } from "./types";

/** Ready-made structures inserted as ordinary, editable elements (shapes, texts and connectors). */
export const TEMPLATE_IDS = ["mindmap", "venn", "brainstorm", "proscons", "kwl", "timeline"] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

export interface TemplateLabels {
  topic: string; idea: string; vennA: string; vennB: string; both: string; brainstorm: string;
  pros: string; cons: string; prosConsTitle: string; know: string; want: string; learned: string; kwlTitle: string;
  timelineTitle: string; step: string;
}

const INK = "#1f2a24";
type NewId = () => string;

/**
 * Elements of a template centred on `center`. z starts at `z0` (above everything on the board).
 * Mind-map arrows are bound connectors, so moving a box keeps it connected.
 */
export function buildTemplate(id: TemplateId, center: Point, labels: TemplateLabels, newId: NewId, z0: number): BoardElement[] {
  let z = z0;
  const out: BoardElement[] = [];
  const shape = (shape: "rect" | "ellipse", x: number, y: number, w: number, h: number, fill: string, stroke: string, text = "", fontSize = 20) => {
    const el: BoardElement = { id: newId(), z: z++, kind: "shape", data: { shape, x: center.x + x, y: center.y + y, w, h, fill, stroke, text, textColor: INK, fontSize } };
    out.push(el);
    return el;
  };
  const text = (x: number, y: number, w: number, value: string, fontSize = 28) =>
    out.push({ id: newId(), z: z++, kind: "text", data: { x: center.x + x, y: center.y + y, w, text: value, color: INK, fontSize } });
  const connect = (from: BoardElement, to: BoardElement) =>
    out.push({ id: newId(), z: z++, kind: "line", data: { x1: 0, y1: 0, x2: 0, y2: 0, color: "#5b6b62", width: 2.5, arrowEnd: true, from: from.id, to: to.id } });
  const line = (x1: number, y1: number, x2: number, y2: number, width = 2) =>
    out.push({ id: newId(), z: z++, kind: "line", data: { x1: center.x + x1, y1: center.y + y1, x2: center.x + x2, y2: center.y + y2, color: "#5b6b62", width } });

  switch (id) {
    case "mindmap": {
      const hub = shape("ellipse", -110, -55, 220, 110, "#e9d5ff", "#7c3aed", labels.topic, 24);
      const spots: [number, number, string, string][] = [[-420, -230, "#bfdbfe", "#2563eb"], [220, -230, "#bbf7d0", "#2f6b4f"], [-420, 140, "#fed7aa", "#ea580c"], [220, 140, "#fecaca", "#db2777"]];
      for (const [x, y, fill, stroke] of spots) connect(hub, shape("rect", x, y, 200, 90, fill, stroke, labels.idea));
      break;
    }
    case "venn": {
      text(-200, -300, 400, labels.vennA + " × " + labels.vennB, 30);
      shape("ellipse", -330, -200, 400, 400, "rgba(96,165,250,0.35)", "#2563eb");
      shape("ellipse", -70, -200, 400, 400, "rgba(244,114,182,0.35)", "#db2777");
      text(-280, -20, 160, labels.vennA, 26);
      text(150, -20, 160, labels.vennB, 26);
      text(-60, -20, 120, labels.both, 22);
      break;
    }
    case "brainstorm": {
      text(-300, -260, 600, labels.brainstorm, 32);
      const fills = ["#fde68a", "#fbcfe8", "#bfdbfe", "#bbf7d0", "#fed7aa", "#e9d5ff"];
      fills.forEach((fill, i) => shape("rect", -330 + (i % 3) * 230, -170 + Math.floor(i / 3) * 230, 200, 200, fill, "transparent", "", 20));
      break;
    }
    case "proscons": {
      text(-300, -300, 600, labels.prosConsTitle, 32);
      shape("rect", -360, -230, 350, 60, "#bbf7d0", "#2f6b4f", labels.pros, 22);
      shape("rect", 10, -230, 350, 60, "#fecaca", "#dc2626", labels.cons, 22);
      shape("rect", -360, -170, 350, 420, "#ffffff", "#cbd5cf");
      shape("rect", 10, -170, 350, 420, "#ffffff", "#cbd5cf");
      break;
    }
    case "kwl": {
      text(-300, -300, 600, labels.kwlTitle, 32);
      const cols: [string, string, string][] = [[labels.know, "#bfdbfe", "#2563eb"], [labels.want, "#fed7aa", "#ea580c"], [labels.learned, "#bbf7d0", "#2f6b4f"]];
      cols.forEach(([label, fill, stroke], i) => {
        shape("rect", -450 + i * 305, -230, 290, 60, fill, stroke, label, 20);
        shape("rect", -450 + i * 305, -170, 290, 420, "#ffffff", "#cbd5cf");
      });
      break;
    }
    case "timeline": {
      text(-300, -200, 600, labels.timelineTitle, 32);
      line(-500, 0, 500, 0, 3);
      [-450, -150, 150, 450].forEach((x, i) => {
        shape("ellipse", x - 14, -14, 28, 28, "#2f6b4f", "#2f6b4f");
        shape("rect", x - 100, i % 2 ? 40 : -130, 200, 90, "#ffffff", "#cbd5cf", `${labels.step} ${i + 1}`, 18);
      });
      break;
    }
  }
  return out;
}
