/**
 * Printable activities (pure). A printed activity is another rendering of the SAME blueprint: it
 * starts from the answer-free projection `toPlayData(draft, gameId)` that the players use (so the
 * order of shuffled sides/tokens/cards is deterministic per game and no answer key is printed),
 * and turns it into a self-contained A4 HTML document (preview iframe = print document; the
 * browser prints it or saves it as PDF). Nothing is stored and no content is invented: every
 * text comes from the blueprint, only fixed instructions come from i18n.
 */
import { BLOOM_MARK_PATH } from "@/components/bloom/logo-path";
import { toPlayData } from "./play";
import { letterList, tokens } from "./text";
import type { GameContent, GameDraft, GameKind, PlayData } from "./types";

export interface PrintOptions {
  name: boolean;
  date: boolean;
}

/** Fixed labels (already translated) used by the document. */
export interface PrintLabels {
  name: string;
  date: string;
  hint: string;
  across: string;
  down: string;
  words: string;
  trueShort: string;
  falseShort: string;
  /** One instruction per kind. */
  instructions: Record<GameKind, string>;
}

export type PrintUnavailable = "empty" | "layoutMissing";

/** Why a game cannot be printed (null = printable). Never produces empty or broken sheets. */
export function printUnavailable(kind: GameKind, data: PlayData): PrintUnavailable | null {
  switch (kind) {
    case "crossword": {
      const d = data as PlayData<"crossword">;
      if (!d.rows || !d.cols) return "layoutMissing";
      return d.words.length ? null : "empty";
    }
    case "wordsearch": {
      const d = data as PlayData<"wordsearch">;
      if (!d.rows.length) return "layoutMissing";
      return d.words.length ? null : "empty";
    }
    case "matching":
      return (data as PlayData<"matching">).left.length ? null : "empty";
    case "memory":
      return (data as PlayData<"memory">).cards.length ? null : "empty";
    case "quiz":
      return (data as PlayData<"quiz">).questions.length ? null : "empty";
    case "flashcards":
      return (data as PlayData<"flashcards">).cards.length ? null : "empty";
    case "wheel":
      return (data as PlayData<"wheel">).items.length ? null : "empty";
    case "anagram":
      return (data as PlayData<"anagram">).words.length ? null : "empty";
    case "word_order":
      return (data as PlayData<"word_order">).sentences.length ? null : "empty";
    case "cloze":
      return (data as PlayData<"cloze">).sentences.length ? null : "empty";
    case "groups": {
      const d = data as PlayData<"groups">;
      return d.groups.length && d.items.length ? null : "empty";
    }
    case "true_false":
      return (data as PlayData<"true_false">).statements.length ? null : "empty";
  }
}

export const escapeHtml = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** Only absolute http(s) images are printed (same URLs the players load; never data/js URLs). */
const safeImage = (url: string | null | undefined) =>
  url && /^https?:\/\//i.test(url) ? `<img class="pic" src="${escapeHtml(url)}" alt="" />` : "";

const letter = (i: number) =>
  i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(65 + Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26));

function body(kind: GameKind, data: PlayData, l: PrintLabels): string {
  const e = escapeHtml;
  switch (kind) {
    case "crossword": {
      const d = data as PlayData<"crossword">;
      const cells = new Map<string, number | true>();
      for (const w of d.words)
        for (let i = 0; i < w.length; i++) {
          const key = `${w.row + (w.dir === "down" ? i : 0)}:${w.col + (w.dir === "across" ? i : 0)}`;
          if (i === 0) cells.set(key, w.number);
          else if (!cells.has(key)) cells.set(key, true);
        }
      // Cell size: fill the printable width (182 mm) up to 9 mm per cell.
      const size = Math.min(9, Math.floor((182 / d.cols) * 10) / 10);
      let grid = `<table class="cw" style="--cell:${size}mm">`;
      for (let r = 0; r < d.rows; r++) {
        grid += "<tr>";
        for (let c = 0; c < d.cols; c++) {
          const v = cells.get(`${r}:${c}`);
          grid += v === undefined ? '<td class="off"></td>' : `<td>${typeof v === "number" ? `<span>${v}</span>` : ""}</td>`;
        }
        grid += "</tr>";
      }
      grid += "</table>";
      const clues = (dir: "across" | "down", title: string) => {
        const list = d.words.filter((w) => w.dir === dir);
        return list.length
          ? `<div class="clues"><h3>${e(title)}</h3><ol>${list
              .map((w) => `<li value="${w.number}">${e(w.clue)} <span class="muted">(${w.length})</span></li>`)
              .join("")}</ol></div>`
          : "";
      };
      return `<div class="center keep">${grid}</div><div class="cols2">${clues("across", l.across)}${clues("down", l.down)}</div>`;
    }
    case "wordsearch": {
      const d = data as PlayData<"wordsearch">;
      const n = Math.max(d.rows.length, ...d.rows.map((r) => r.length));
      const size = Math.min(9, Math.floor((170 / n) * 10) / 10);
      const grid = `<table class="ws" style="--cell:${size}mm">${d.rows
        .map((r) => `<tr>${r.map((ch) => `<td>${e(ch.toUpperCase())}</td>`).join("")}</tr>`)
        .join("")}</table>`;
      return `<div class="center keep">${grid}</div><h3>${e(l.words)}</h3><ul class="chips">${d.words
        .map((w) => `<li><span class="box"></span>${e(w)}</li>`)
        .join("")}</ul>`;
    }
    case "matching": {
      const d = data as PlayData<"matching">;
      const left = d.left
        .map((x, i) => `<li class="keep"><span class="num">${i + 1}.</span><span class="grow">${e(x.text)}</span><span class="ans"></span></li>`)
        .join("");
      const right = d.right
        .map((x, i) => `<li class="keep"><span class="num">${letter(i)}</span><span class="grow">${safeImage(x.image_url)}${e(x.text)}</span></li>`)
        .join("");
      return `<div class="cols2 match"><ol class="plain">${left}</ol><ol class="plain">${right}</ol></div>`;
    }
    case "memory": {
      const d = data as PlayData<"memory">;
      return `<div class="cards">${d.cards
        .map((c) => `<div class="card cut keep">${safeImage(c.image_url)}<span>${e(c.text)}</span></div>`)
        .join("")}</div>`;
    }
    case "quiz": {
      const d = data as PlayData<"quiz">;
      return `<ol class="qs">${d.questions
        .map(
          (q) =>
            `<li class="keep"><p class="q">${e(q.prompt)}</p><ul class="opts">${q.options
              .map((o, i) => `<li><span class="circle"></span><b>${letter(i).toLowerCase()})</b> ${e(o.text)}</li>`)
              .join("")}</ul></li>`,
        )
        .join("")}</ol>`;
    }
    case "flashcards": {
      const d = data as PlayData<"flashcards">;
      return `<div class="folds">${d.cards
        .map((c) => `<div class="fold cut keep"><div>${e(c.front)}</div><div>${e(c.back)}</div></div>`)
        .join("")}</div>`;
    }
    case "wheel": {
      const d = data as PlayData<"wheel">;
      return `<div class="slips">${d.items
        .map((x, i) => `<div class="slip cut keep"><span class="num">${i + 1}</span>${e(x.text)}</div>`)
        .join("")}</div>`;
    }
    case "anagram": {
      const d = data as PlayData<"anagram">;
      return `<ol class="qs">${d.words
        .map(
          (w) =>
            `<li class="keep"><div class="tiles">${w.letters.map((ch) => `<span>${e(ch.toUpperCase())}</span>`).join("")}</div>${
              w.hint ? `<p class="muted">${e(l.hint)}: ${e(w.hint)}</p>` : ""
            }<div class="line"></div></li>`,
        )
        .join("")}</ol>`;
    }
    case "word_order": {
      const d = data as PlayData<"word_order">;
      return `<ol class="qs">${d.sentences
        .map(
          (s) =>
            `<li class="keep"><div class="tiles words">${s.tokens.map((t) => `<span>${e(t)}</span>`).join("")}</div>${
              s.hint ? `<p class="muted">${e(l.hint)}: ${e(s.hint)}</p>` : ""
            }<div class="line"></div></li>`,
        )
        .join("")}</ol>`;
    }
    case "cloze": {
      const d = data as PlayData<"cloze">;
      return `<ol class="qs">${d.sentences
        .map((s) => `<li class="keep cloze">${s.texts.map(e).join('<span class="blank"></span>')}</li>`)
        .join("")}</ol>`;
    }
    case "groups": {
      const d = data as PlayData<"groups">;
      const lines = Math.max(3, Math.ceil(d.items.length / d.groups.length) + 1);
      return `<ul class="chips bank keep">${d.items.map((i) => `<li>${e(i.text)}</li>`).join("")}</ul><div class="groups">${d.groups
        .map((g) => `<div class="group keep"><h3>${e(g.name)}</h3>${'<div class="line"></div>'.repeat(lines)}</div>`)
        .join("")}</div>`;
    }
    case "true_false": {
      const d = data as PlayData<"true_false">;
      return `<ol class="qs tf">${d.statements
        .map(
          (s, i) =>
            `<li class="keep"><span class="num">${i + 1}.</span><span class="grow">${e(s.text)}</span><span class="vf"><span class="box"></span>${e(l.trueShort)}<span class="box"></span>${e(l.falseShort)}</span></li>`,
        )
        .join("")}</ol>`;
    }
  }
}

/** Print styles: white paper, dark text, thin lines (little ink), A4 portrait, no breaks inside items. */
export const PRINT_CSS = `
@page { size: A4 portrait; margin: 14mm; }
* { box-sizing: border-box; }
html, body { margin: 0; background: #e9e6df; }
body { font-family: Inter, "Segoe UI", Arial, sans-serif; color: #1c1f1a; font-size: 11.5pt; line-height: 1.45; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.sheet { width: 210mm; min-height: 297mm; margin: 0 auto; padding: 14mm; background: #fff; }
@media print { html, body { background: #fff; } .sheet { width: auto; min-height: 0; padding: 0; margin: 0; } }
.brand { display: flex; align-items: center; gap: 5px; color: #4b5a3c; font-size: 9pt; font-weight: 700; letter-spacing: .02em; }
.brand svg { width: 14px; height: 14px; }
.fields { display: flex; gap: 8mm; margin-top: 6mm; font-size: 11pt; }
.fields .f { display: flex; align-items: flex-end; gap: 2mm; white-space: nowrap; }
.fields .f.name { flex: 1; }
.fields .u { display: inline-block; border-bottom: 1px solid #333; height: 1.2em; }
.fields .name .u { flex: 1; min-width: 40mm; }
.fields .d { width: 12mm; } .fields .y { width: 18mm; }
h1 { font-size: 17pt; margin: 6mm 0 1mm; line-height: 1.2; }
.desc { margin: 0 0 1mm; color: #444; }
.instr { margin: 2mm 0 5mm; font-style: italic; color: #333; }
h3 { font-size: 11.5pt; margin: 4mm 0 2mm; }
.muted { color: #666; font-size: 10pt; margin: 1mm 0 0; }
.keep { break-inside: avoid; page-break-inside: avoid; }
.center { display: flex; justify-content: center; margin-bottom: 4mm; }
.cols2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8mm; }
.cw, .ws { border-collapse: collapse; }
.cw td, .ws td { width: var(--cell); height: var(--cell); padding: 0; text-align: center; vertical-align: middle; }
.cw td { border: 1px solid #333; position: relative; }
.cw td.off { border: none; }
.cw td span { position: absolute; top: 1px; left: 2px; font-size: 6.5pt; line-height: 1; }
.ws td { border: 1px solid #bbb; font-weight: 600; font-size: calc(var(--cell) * 0.55); }
.clues ol { margin: 0; padding-left: 7mm; } .clues li { margin-bottom: 1.5mm; }
ul.chips { list-style: none; padding: 0; margin: 0; display: flex; flex-wrap: wrap; gap: 2mm 6mm; }
ul.chips li { display: flex; align-items: center; gap: 2mm; }
ul.chips.bank li { border: 1px solid #999; border-radius: 3mm; padding: 1mm 3mm; }
.box { display: inline-block; width: 3.6mm; height: 3.6mm; border: 1px solid #333; border-radius: .6mm; }
ol.plain { list-style: none; margin: 0; padding: 0; }
.match li { display: flex; align-items: center; gap: 2mm; min-height: 11mm; border-bottom: 1px dotted #bbb; }
.match .num { font-weight: 700; min-width: 7mm; }
.match .ans { width: 12mm; border-bottom: 1px solid #333; height: 1.2em; }
.grow { flex: 1; display: flex; align-items: center; gap: 2mm; }
img.pic { max-height: 16mm; max-width: 24mm; object-fit: contain; }
.cards { display: grid; grid-template-columns: repeat(4, 1fr); gap: 0; }
.card { height: 38mm; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2mm; text-align: center; padding: 3mm; font-weight: 600; }
.card img.pic { max-height: 22mm; max-width: 34mm; }
.cut { border: 1px dashed #888; }
.folds { display: grid; grid-template-columns: 1fr 1fr; gap: 4mm; }
.fold { display: grid; grid-template-columns: 1fr 1fr; min-height: 26mm; }
.fold > div { display: flex; align-items: center; justify-content: center; text-align: center; padding: 3mm; }
.fold > div + div { border-left: 1px dotted #888; }
.slips { display: grid; grid-template-columns: 1fr 1fr; gap: 3mm; }
.slip { min-height: 18mm; padding: 3mm 4mm; display: flex; gap: 3mm; align-items: center; }
.slip .num { font-weight: 700; color: #555; }
ol.qs { margin: 0; padding-left: 7mm; }
ol.qs > li { margin-bottom: 4mm; }
.q { margin: 0 0 1.5mm; font-weight: 600; }
ul.opts { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(38mm, 1fr)); gap: 1mm 4mm; }
ul.opts li { display: flex; align-items: center; gap: 2mm; }
.circle { display: inline-block; width: 3.6mm; height: 3.6mm; border: 1px solid #333; border-radius: 50%; }
.tiles { display: flex; flex-wrap: wrap; gap: 1.5mm; }
.tiles span { border: 1px solid #888; border-radius: 1mm; min-width: 7mm; padding: .8mm 1.6mm; text-align: center; font-weight: 600; }
.line { border-bottom: 1px solid #333; height: 9mm; }
.cloze { line-height: 2.1; }
.blank { display: inline-block; width: 26mm; border-bottom: 1px solid #333; margin: 0 1mm; height: 1em; vertical-align: baseline; }
.groups { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6mm; margin-top: 5mm; }
.group { border: 1px solid #bbb; border-radius: 2mm; padding: 2mm 4mm 4mm; }
.group h3 { margin-top: 1mm; }
ol.tf { list-style: none; padding-left: 0; }
.tf li { display: flex; gap: 3mm; align-items: flex-start; }
.tf .num { font-weight: 700; min-width: 6mm; }
.vf { display: flex; gap: 1.5mm; align-items: center; white-space: nowrap; font-weight: 700; }
.vf .box + * { margin-right: 2mm; }
`;

const mark = `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="${BLOOM_MARK_PATH}" fill="currentColor"/></svg>`;

/**
 * Self-contained HTML document (A4) for one game. `data` must be the answer-free projection of the
 * game; `seedId` is the game id (same projection as the players).
 */
export function buildPrintDocument(input: {
  kind: GameKind;
  title: string;
  description: string;
  data: PlayData;
  options: PrintOptions;
  labels: PrintLabels;
  lang?: string;
}): string {
  const { kind, data, options, labels: l } = input;
  const e = escapeHtml;
  const fields =
    options.name || options.date
      ? `<div class="fields">${
          options.name ? `<div class="f name">${e(l.name)}: <span class="u"></span></div>` : ""
        }${
          options.date
            ? `<div class="f">${e(l.date)}: <span class="u d"></span> / <span class="u d"></span> / <span class="u y"></span></div>`
            : ""
        }</div>`
      : "";
  return `<!doctype html><html lang="${e(input.lang ?? "pt-BR")}"><head><meta charset="utf-8"><title>${e(input.title)}</title><style>${PRINT_CSS}</style></head><body><main class="sheet"><header><div class="brand">${mark}Bloom</div>${fields}</header><h1>${e(input.title)}</h1>${
    input.description ? `<p class="desc">${e(input.description)}</p>` : ""
  }<p class="instr">${e(l.instructions[kind])}</p>${body(kind, data, l)}</main></body></html>`;
}

/**
 * Moves the first element to the end when the neutral order happens to equal the answer (players
 * shuffle again on screen; paper cannot). Deterministic; never adds or removes anything.
 */
export function unsolvedOrder<T>(list: T[], answer: readonly unknown[]): T[] {
  const same = list.length === answer.length && list.every((x, i) => x === answer[i]);
  if (!same || list.length < 2 || list.every((x) => x === list[0])) return list;
  return [...list.slice(1), list[0]];
}

/**
 * Answer-free projection used for printing: the players' projection (`toPlayData`, same order
 * per game), with sides/tokens/letters never printed already in their answer order.
 */
export function printData(draft: GameDraft & { id?: string }): PlayData {
  const data = toPlayData(draft, draft.id ?? "print");
  switch (draft.kind) {
    case "word_order": {
      const d = data as PlayData<"word_order">;
      const src = draft.content as GameContent<"word_order">;
      return {
        sentences: d.sentences.map((s, i) => ({ ...s, tokens: unsolvedOrder(s.tokens, tokens(src.sentences[i]?.text ?? "")) })),
      };
    }
    case "anagram": {
      const d = data as PlayData<"anagram">;
      const src = draft.content as GameContent<"anagram">;
      return {
        words: d.words.map((w, i) => ({ ...w, letters: unsolvedOrder(w.letters, letterList(src.words[i]?.word ?? "")) })),
      };
    }
    case "matching": {
      const d = data as PlayData<"matching">;
      const src = draft.content as GameContent<"matching">;
      const right = unsolvedOrder(
        d.right,
        src.pairs.map((p) => d.right.find((r) => r.text === p.match && (r.image_url ?? null) === (p.image_url ?? null)) ?? null),
      );
      return { ...d, right };
    }
    default:
      return data;
  }
}
