import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Minimal illustrations for the Recursos e Modelos cards (approved "Galeria de capas" study).
 * Plain inline SVG in the Bloom color tokens — same approach as the Community covers: no images,
 * no dependencies, decorative only (hidden from assistive technology, never a click target).
 * Each artwork shows what the tool does (a signed document, level steps, a progress chart...).
 */
export type ResourceArtKey = "contract" | "placement" | "report" | "certificate" | "contracts" | "receipts" | "communication" | "policies";

const fill = (color: string, opacity = 1): CSSProperties => ({ fill: `var(--${color})`, fillOpacity: opacity });
const stroke = (color: string, opacity = 1, width = 2, dash?: string): CSSProperties => ({
  fill: "none", stroke: `var(--${color})`, strokeOpacity: opacity, strokeWidth: width, strokeLinecap: "round", strokeLinejoin: "round", strokeDasharray: dash,
});
const paper: CSSProperties = { fill: "var(--card)", stroke: "var(--foreground)", strokeOpacity: 0.12, strokeWidth: 1.5 };
const dot: CSSProperties = { ...paper, stroke: "var(--primary)", strokeOpacity: 0.85, strokeWidth: 2.5 };

const Petal = ({ color, opacity, transform }: { color: string; opacity: number; transform: string }) => (
  <path d="M0 0 C 12 -14 12 -36 0 -50 C -12 -36 -12 -14 0 0 Z" style={fill(color, opacity)} transform={transform} />
);

/** Card cover tone behind each artwork (soft Bloom tokens). */
export const RESOURCE_ART_TONE: Record<ResourceArtKey, string> = {
  contract: "var(--note-mint)",
  placement: "var(--note-peach)",
  report: "var(--note-lavender)",
  certificate: "var(--note-yellow)",
  contracts: "var(--primary-soft)",
  receipts: "var(--accent-soft)",
  communication: "var(--note-sky)",
  policies: "var(--note-neutral)",
};

const ART: Record<ResourceArtKey, ReactNode> = {
  // Novo Contrato: a document being signed, a pen, a calm leaf.
  contract: (
    <>
      <path d="M0 128 C 60 104 120 150 190 126 S 290 100 320 114 V160 H0 Z" style={fill("primary", 0.1)} />
      <Petal color="primary" opacity={0.2} transform="translate(232 142) rotate(28)" />
      <Petal color="primary" opacity={0.3} transform="translate(246 146) rotate(58)" />
      <g transform="rotate(-5 160 86)">
        <rect x="112" y="26" width="96" height="120" rx="10" style={paper} />
        <rect x="126" y="44" width="50" height="7" rx="3.5" style={fill("primary", 0.35)} />
        <rect x="126" y="60" width="68" height="5" rx="2.5" style={fill("foreground", 0.12)} />
        <rect x="126" y="72" width="62" height="5" rx="2.5" style={fill("foreground", 0.12)} />
        <rect x="126" y="84" width="48" height="5" rx="2.5" style={fill("foreground", 0.12)} />
        <path d="M128 118 c 6 -12 12 6 18 -4 s 9 -10 14 2 s 8 4 14 -3" style={stroke("accent", 0.9, 2.6)} />
        <path d="M126 128 H190" style={stroke("foreground", 0.16, 1.5)} />
      </g>
      <g transform="translate(206 104) rotate(38)">
        <rect x="-5" y="-50" width="10" height="46" rx="5" style={fill("primary", 0.75)} />
        <path d="M-5 -6 L0 6 L5 -6 Z" style={fill("foreground", 0.55)} />
      </g>
      <circle cx="62" cy="44" r="7" style={fill("accent", 0.45)} />
      <circle cx="84" cy="30" r="3.5" style={fill("primary", 0.35)} />
      <circle cx="270" cy="40" r="9" style={fill("lilac", 0.35)} />
    </>
  ),
  // Novo Teste de Nivelamento: an open book, rising level steps and a checked goal.
  placement: (
    <>
      <path d="M0 132 C 70 112 140 152 210 128 S 300 110 320 120 V160 H0 Z" style={fill("accent", 0.1)} />
      <path d="M44 132 C 64 122 88 122 110 132 V 88 C 88 78 64 78 44 88 Z" style={paper} />
      <path d="M110 132 C 132 122 156 122 176 132 V 88 C 156 78 132 78 110 88 Z" style={paper} />
      <path d="M58 98 C 70 94 82 94 96 98 M58 108 C 70 104 82 104 96 108 M124 98 C 136 94 148 94 162 98 M124 108 C 136 104 148 104 162 108" style={stroke("foreground", 0.16, 1.6)} />
      <rect x="192" y="110" width="16" height="22" rx="5" style={fill("primary", 0.2)} />
      <rect x="214" y="94" width="16" height="38" rx="5" style={fill("primary", 0.3)} />
      <rect x="236" y="76" width="16" height="56" rx="5" style={fill("primary", 0.42)} />
      <rect x="258" y="56" width="16" height="76" rx="5" style={fill("primary", 0.58)} />
      <path d="M96 70 C 130 34 196 26 250 34" style={stroke("accent", 0.45, 2.6, "1 7")} />
      <circle cx="266" cy="36" r="14" style={fill("accent", 0.92)} />
      <path d="M259 36 l5 5 l9 -10" style={stroke("card", 1, 3)} />
      <circle cx="32" cy="40" r="5" style={fill("lilac", 0.45)} />
      <circle cx="150" cy="30" r="3.5" style={fill("primary", 0.35)} />
    </>
  ),
  // Novo Relatório de Progresso: a report panel with a rising line and growing bars.
  report: (
    <>
      <path d="M0 136 C 80 116 150 154 230 132 S 300 118 320 126 V160 H0 Z" style={fill("lilac", 0.12)} />
      <Petal color="lilac" opacity={0.3} transform="translate(52 146) rotate(-35)" />
      <Petal color="lilac" opacity={0.2} transform="translate(40 148) rotate(-65)" />
      <rect x="78" y="26" width="164" height="112" rx="14" style={paper} />
      <rect x="96" y="40" width="44" height="7" rx="3.5" style={fill("lilac-strong", 0.35)} />
      <rect x="98" y="104" width="14" height="22" rx="4" style={fill("lilac", 0.25)} />
      <rect x="120" y="96" width="14" height="30" rx="4" style={fill("lilac", 0.3)} />
      <rect x="142" y="100" width="14" height="26" rx="4" style={fill("lilac", 0.3)} />
      <rect x="164" y="86" width="14" height="40" rx="4" style={fill("lilac", 0.38)} />
      <rect x="186" y="74" width="14" height="52" rx="4" style={fill("lilac", 0.45)} />
      <path d="M100 92 C 124 88 132 72 154 74 S 192 56 222 48" style={stroke("primary", 0.85, 3)} />
      <circle cx="100" cy="92" r="4.5" style={dot} />
      <circle cx="154" cy="74" r="4.5" style={dot} />
      <path d="M214 42 L226 46 L218 56 Z" style={fill("primary", 0.85)} />
      <circle cx="270" cy="40" r="8" style={fill("accent", 0.45)} />
      <circle cx="286" cy="62" r="3.5" style={fill("lilac-strong", 0.35)} />
    </>
  ),
  // Novo Certificado: a framed certificate, a ribbon rosette and a laurel.
  certificate: (
    <>
      <path d="M0 134 C 60 118 130 150 200 130 S 296 112 320 122 V160 H0 Z" style={fill("warning", 0.12)} />
      {[0, 1, 2, 3].map((i) => (
        <Petal key={i} color="primary" opacity={0.28} transform={`translate(${54 + i * 2} ${118 - i * 22}) rotate(${-60 + i * 22}) scale(.55)`} />
      ))}
      <rect x="72" y="28" width="156" height="104" rx="10" style={paper} />
      <rect x="80" y="36" width="140" height="88" rx="6" style={stroke("warning", 0.45, 1.4)} />
      <rect x="114" y="52" width="72" height="8" rx="4" style={fill("warning", 0.55)} />
      <rect x="102" y="70" width="96" height="5" rx="2.5" style={fill("foreground", 0.12)} />
      <rect x="116" y="82" width="68" height="5" rx="2.5" style={fill("foreground", 0.12)} />
      <path d="M200 128 l-9 24 l9 -5 l6 8 l3 -24 Z" style={fill("accent", 0.7)} />
      <path d="M218 128 l9 24 l-9 -5 l-6 8 l-3 -24 Z" style={fill("accent", 0.7)} />
      <circle cx="209" cy="118" r="18" style={fill("accent", 0.9)} />
      <circle cx="209" cy="118" r="11" style={stroke("card", 0.8, 2)} />
      <path d="M262 30 l3.5 7.5 l8 1 l-6 5.5 l1.6 8 l-7.1 -4 l-7.1 4 l1.6 -8 l-6 -5.5 l8 -1 Z" style={fill("warning", 0.75)} />
      <circle cx="286" cy="64" r="4" style={fill("accent", 0.5)} />
    </>
  ),
  // Contratos: organized files in a folder, with a paperclip.
  contracts: (
    <>
      <path d="M0 136 C 70 120 150 152 220 132 S 300 120 320 126 V160 H0 Z" style={fill("primary", 0.1)} />
      <path d="M96 50 h40 l10 12 h78 a10 10 0 0 1 10 10 v62 a10 10 0 0 1 -10 10 h-128 a10 10 0 0 1 -10 -10 v-74 a10 10 0 0 1 10 -10 z" style={fill("primary", 0.28)} />
      <g transform="rotate(-7 156 76)">
        <rect x="110" y="40" width="88" height="70" rx="7" style={paper} />
        <rect x="124" y="54" width="40" height="6" rx="3" style={fill("primary", 0.35)} />
        <rect x="124" y="68" width="58" height="5" rx="2.5" style={fill("foreground", 0.12)} />
      </g>
      <g transform="rotate(5 170 72)">
        <rect x="126" y="36" width="88" height="70" rx="7" style={paper} />
        <rect x="140" y="50" width="46" height="6" rx="3" style={fill("accent", 0.5)} />
        <rect x="140" y="64" width="56" height="5" rx="2.5" style={fill("foreground", 0.12)} />
        <rect x="140" y="76" width="44" height="5" rx="2.5" style={fill("foreground", 0.12)} />
      </g>
      <path d="M86 86 h148 a10 10 0 0 1 10 11 l-6 40 a10 10 0 0 1 -10 9 h-136 a10 10 0 0 1 -10 -9 l-6 -40 a10 10 0 0 1 10 -11 z" style={fill("card", 1)} />
      <path d="M86 86 h148 a10 10 0 0 1 10 11 l-6 40 a10 10 0 0 1 -10 9 h-136 a10 10 0 0 1 -10 -9 l-6 -40 a10 10 0 0 1 10 -11 z" style={fill("primary", 0.55)} />
      <rect x="138" y="104" width="44" height="6" rx="3" style={fill("card", 0.7)} />
      <path d="M200 30 v22 a7 7 0 0 0 14 0 v-26 a4.5 4.5 0 0 0 -9 0 v22" style={stroke("foreground", 0.4, 2.2)} />
      <circle cx="56" cy="46" r="7" style={fill("accent", 0.4)} />
      <circle cx="272" cy="44" r="9" style={fill("lilac", 0.35)} />
    </>
  ),
  // Gerador de Recibos: a receipt with a torn edge, a total line and a stack of coins.
  receipts: (
    <>
      <path d="M0 136 C 70 118 140 150 210 130 S 300 116 320 124 V160 H0 Z" style={fill("accent", 0.1)} />
      <path d="M120 22 h80 a8 8 0 0 1 8 8 v102 l-8 6 l-8 -6 l-8 6 l-8 -6 l-8 6 l-8 -6 l-8 6 l-8 -6 l-8 6 l-8 -6 l-8 6 l-8 -6 v-102 a8 8 0 0 1 8 -8 z" style={paper} />
      <rect x="128" y="38" width="48" height="7" rx="3.5" style={fill("accent", 0.5)} />
      {[56, 68, 80].map((y, i) => (
        <g key={y}>
          <rect x="128" y={y} width={[44, 36, 40][i]} height="5" rx="2.5" style={fill("foreground", 0.12)} />
          <rect x="184" y={y} width="12" height="5" rx="2.5" style={fill("foreground", 0.18)} />
        </g>
      ))}
      <path d="M128 96 H196" style={stroke("foreground", 0.2, 1.5, "3 4")} />
      <rect x="128" y="106" width="30" height="8" rx="4" style={fill("primary", 0.45)} />
      <rect x="176" y="106" width="20" height="8" rx="4" style={fill("primary", 0.6)} />
      <ellipse cx="244" cy="134" rx="22" ry="8" style={fill("warning", 0.5)} />
      <ellipse cx="244" cy="126" rx="22" ry="8" style={fill("warning", 0.6)} />
      <ellipse cx="244" cy="118" rx="22" ry="8" style={fill("warning", 0.7)} />
      <circle cx="244" cy="96" r="18" style={fill("warning", 0.8)} />
      <circle cx="244" cy="96" r="11" style={stroke("card", 0.85, 2)} />
      <circle cx="84" cy="56" r="15" style={stroke("primary", 0.55, 2.4)} />
      <path d="M77 56 l5 5 l9 -10" style={stroke("primary", 0.7, 2.6)} />
      <circle cx="52" cy="106" r="4" style={fill("lilac", 0.45)} />
    </>
  ),
  // Comunicação: an envelope with a letter and two conversation bubbles.
  communication: (
    <>
      <path d="M0 136 C 70 118 150 152 220 130 S 300 118 320 124 V160 H0 Z" style={fill("primary", 0.08)} />
      <rect x="92" y="62" width="114" height="76" rx="10" style={fill("primary", 0.22)} />
      <rect x="106" y="38" width="86" height="62" rx="7" style={paper} />
      <rect x="118" y="52" width="40" height="6" rx="3" style={fill("primary", 0.35)} />
      <rect x="118" y="66" width="60" height="5" rx="2.5" style={fill("foreground", 0.12)} />
      <rect x="118" y="78" width="50" height="5" rx="2.5" style={fill("foreground", 0.12)} />
      <path d="M92 76 L149 110 L206 76 V128 a10 10 0 0 1 -10 10 H102 a10 10 0 0 1 -10 -10 Z" style={fill("card", 1)} />
      <path d="M92 76 L149 110 L206 76" style={stroke("primary", 0.35, 2)} />
      <path d="M92 76 V128 a10 10 0 0 0 10 10 H196 a10 10 0 0 0 10 -10 V76" style={stroke("foreground", 0.12, 1.5)} />
      <path d="M214 28 h56 a16 16 0 0 1 16 16 v6 a16 16 0 0 1 -16 16 h-34 l-12 10 v-10 h-10 a16 16 0 0 1 -16 -16 v-6 a16 16 0 0 1 16 -16 z" style={fill("primary", 0.5)} />
      <circle cx="232" cy="47" r="3.2" style={fill("card", 0.95)} />
      <circle cx="244" cy="47" r="3.2" style={fill("card", 0.95)} />
      <circle cx="256" cy="47" r="3.2" style={fill("card", 0.95)} />
      <path d="M40 46 h40 a13 13 0 0 1 13 13 a13 13 0 0 1 -13 13 h-8 l-10 8 v-8 h-22 a13 13 0 0 1 -13 -13 a13 13 0 0 1 13 -13 z" style={fill("lilac", 0.5)} />
      <circle cx="278" cy="106" r="7" style={fill("accent", 0.4)} />
    </>
  ),
  // Políticas Comerciais: a clipboard with checked rules and a small briefcase.
  policies: (
    <>
      <path d="M0 136 C 70 118 140 152 210 130 S 300 116 320 124 V160 H0 Z" style={fill("lilac", 0.12)} />
      <rect x="104" y="30" width="104" height="114" rx="12" style={paper} />
      <rect x="134" y="20" width="44" height="18" rx="7" style={fill("lilac-strong", 0.5)} />
      {[58, 82, 106].map((y, i) => (
        <g key={y}>
          <rect x="120" y={y - 7} width="14" height="14" rx="4" style={fill("primary", 0.2)} />
          {i < 2 && <path d={`M123 ${y} l3 3 l6 -7`} style={stroke("primary", 0.85, 2.2)} />}
          <rect x="142" y={y - 3} width={[50, 42, 46][i]} height="6" rx="3" style={fill("foreground", 0.14)} />
        </g>
      ))}
      <rect x="202" y="104" width="60" height="42" rx="9" style={fill("accent", 0.62)} />
      <path d="M220 104 v-8 a5 5 0 0 1 5 -5 h14 a5 5 0 0 1 5 5 v8" style={stroke("accent", 0.8, 3)} />
      <path d="M202 122 H262" style={stroke("card", 0.7, 2)} />
      <rect x="226" y="117" width="12" height="10" rx="3" style={fill("card", 0.85)} />
      <Petal color="primary" opacity={0.25} transform="translate(64 144) rotate(-30)" />
      <circle cx="64" cy="48" r="6" style={fill("accent", 0.4)} />
      <circle cx="272" cy="48" r="8" style={fill("primary", 0.3)} />
    </>
  ),
};

/**
 * One artwork on its soft tone, filling its box. The 320×160 artboard keeps the main motif in the
 * center, so covers and small thumbnails crop from the middle ("slice") without losing it.
 */
export function ResourceArt({ art, className }: { art: ResourceArtKey; className?: string }) {
  return (
    <div aria-hidden="true" data-resource-art={art} className={cn("overflow-hidden", className)} style={{ background: RESOURCE_ART_TONE[art] }}>
      <svg viewBox="0 0 320 160" preserveAspectRatio="xMidYMid slice" focusable="false" className="block h-full w-full">
        {ART[art]}
      </svg>
    </div>
  );
}
