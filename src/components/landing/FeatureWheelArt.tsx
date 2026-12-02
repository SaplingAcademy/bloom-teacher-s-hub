/*
 * Illustrations of the landing "Recursos" wheel (approved v2 prototype): Bloom-green strokes,
 * light-green fills and one terracotta detail each. Purely decorative (aria-hidden).
 */
import type { ReactNode, SVGProps } from "react";

const INK = "#2f4114";
const LEAF = "#dfe7c3";
const MIST = "#eef2e4";
const TERRA = "oklch(0.66 0.14 45)";

const s = {
  stroke: INK,
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const satisfies SVGProps<SVGElement>;
const a = {
  stroke: TERRA,
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const satisfies SVGProps<SVGElement>;

function Art({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 120 120" fill="none" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

const Students = () => (
  <Art>
    <g transform="rotate(-6 45 65)">
      <rect x="16" y="30" width="58" height="70" rx="9" fill="#fff" {...s} />
      <circle cx="44" cy="54" r="10" fill={LEAF} {...s} />
      <path d="M30 80h28M30 89h18" {...s} opacity={0.5} />
    </g>
    <circle cx="84" cy="44" r="11" fill={MIST} {...s} />
    <circle cx="98" cy="62" r="9" fill={LEAF} {...s} />
    <path d="M68 92c2-11 9-17 16-17s14 6 16 17" fill="#fff" {...s} />
    <path d="M92 82c2-6 6-9 10-9" {...s} />
    <circle cx="84" cy="44" r="2.4" fill={TERRA} />
  </Art>
);

const Agenda = () => (
  <Art>
    <rect x="14" y="20" width="92" height="84" rx="10" fill="#fff" {...s} />
    <path d="M14 40h92M38 13v14M82 13v14" {...s} />
    <path
      d="M37 40v64M60 40v64M83 40v64M14 61h92M14 82h92"
      stroke={INK}
      strokeWidth={1.2}
      opacity={0.22}
    />
    <rect x="17" y="43" width="18" height="15" rx="4" fill={LEAF} />
    <rect x="62" y="43" width="19" height="36" rx="4" fill={LEAF} />
    <rect x="39" y="64" width="19" height="15" rx="4" fill={MIST} {...s} strokeWidth={1.4} />
    <path d="M85 88h17" {...a} />
    <path d="M85 64.5c4 0 9 2 12 6" {...a} />
    <path d="M93 66.5l4 4 1-5" {...a} />
  </Art>
);

const Leads = () => (
  <Art>
    <path
      d="M30 42c14 0 18 18 30 18s16-18 30-18"
      stroke={INK}
      strokeWidth={1.6}
      strokeDasharray="3 5"
      strokeLinecap="round"
    />
    <path
      d="M30 80c14 0 18-20 30-20"
      stroke={INK}
      strokeWidth={1.6}
      strokeDasharray="3 5"
      strokeLinecap="round"
      opacity={0.5}
    />
    <path
      d="M14 30a8 8 0 0 1 8-8h20a8 8 0 0 1 8 8v10a8 8 0 0 1-8 8H28l-8 6v-6.5A8 8 0 0 1 14 40z"
      fill="#fff"
      {...s}
    />
    <path d="M23 33h18" {...s} opacity={0.5} />
    <circle cx="60" cy="60" r="13" fill={LEAF} {...s} />
    <path d="M56 54.5v11l9-5.5z" fill={INK} />
    <circle cx="94" cy="42" r="15" fill="#fff" {...s} />
    <path d="M87 42l5 5 9-10" {...a} />
    <circle cx="26" cy="86" r="8" fill={MIST} {...s} />
  </Art>
);

const Finance = () => (
  <Art>
    <path d="M22 14h46l16 16v76H22z" fill="#fff" {...s} />
    <path d="M68 14v16h16" {...s} />
    <path d="M32 40h28M32 50h40M32 60h34" {...s} opacity={0.45} />
    <path d="M32 88c5-6 8 4 12-1s6-5 9 0" {...a} />
    <path d="M32 96h30" {...s} opacity={0.3} />
    <ellipse cx="90" cy="96" rx="18" ry="6" fill={LEAF} {...s} />
    <path d="M72 88v8M108 88v8" {...s} />
    <ellipse cx="90" cy="88" rx="18" ry="6" fill={LEAF} {...s} />
    <path d="M72 80v8M108 80v8" {...s} />
    <ellipse cx="90" cy="80" rx="18" ry="6" fill={MIST} {...s} />
  </Art>
);

const Workspace = () => (
  <Art>
    <rect x="12" y="18" width="96" height="76" rx="9" fill="#f8f5ec" {...s} />
    <path d="M36 94l-6 14M84 94l6 14" {...s} />
    <rect
      x="22"
      y="28"
      width="26"
      height="24"
      rx="3"
      fill={LEAF}
      {...s}
      transform="rotate(-4 35 40)"
    />
    <rect
      x="56"
      y="26"
      width="26"
      height="24"
      rx="3"
      fill="#fff"
      {...s}
      transform="rotate(3 69 38)"
    />
    <rect
      x="30"
      y="60"
      width="26"
      height="24"
      rx="3"
      fill="#fff"
      {...s}
      transform="rotate(2 43 72)"
    />
    <rect
      x="66"
      y="58"
      width="30"
      height="26"
      rx="3"
      fill={MIST}
      {...s}
      transform="rotate(-3 81 71)"
    />
    <path d="M27 38h14M61 35h14M35 70h12M71 68h18M71 75h11" {...s} opacity={0.5} />
    <circle cx="69" cy="27" r="3.4" fill={TERRA} />
  </Art>
);

const Growth = () => (
  <Art>
    <circle cx="60" cy="62" r="42" fill="#fff" {...s} />
    <circle cx="60" cy="62" r="29" fill={MIST} {...s} />
    <circle cx="60" cy="62" r="15" fill={LEAF} {...s} />
    <path d="M60 62l34-34" {...a} />
    <path d="M84 26h12v12" {...a} />
    <circle cx="60" cy="62" r="3.4" fill={INK} />
    <path d="M22 100h18M30 92v8" {...s} opacity={0.35} />
  </Art>
);

const LibraryArt = () => (
  <Art>
    <path d="M14 96h92" {...s} />
    <rect x="20" y="40" width="14" height="56" rx="3" fill={LEAF} {...s} />
    <rect x="36" y="30" width="14" height="66" rx="3" fill="#fff" {...s} />
    <rect x="52" y="44" width="12" height="52" rx="3" fill={MIST} {...s} />
    <rect
      x="66"
      y="36"
      width="14"
      height="60"
      rx="3"
      fill="#fff"
      {...s}
      transform="rotate(12 73 66)"
    />
    <path d="M24 52h6M40 42h6M40 50h6" {...s} opacity={0.5} />
    <path d="M84 72c6-3 12-3 18 0v24c-6-3-12-3-18 0z" fill="#fff" {...s} />
    <path d="M88 80h10" {...a} />
  </Art>
);

const Community = () => (
  <Art>
    <path
      d="M12 34a10 10 0 0 1 10-10h40a10 10 0 0 1 10 10v20a10 10 0 0 1-10 10H34l-12 10V63.6A10 10 0 0 1 12 54z"
      fill="#fff"
      {...s}
    />
    <path
      d="M108 60a10 10 0 0 0-10-10H60a10 10 0 0 0-10 10v18a10 10 0 0 0 10 10h26l12 10v-10.4A10 10 0 0 0 108 78z"
      fill={LEAF}
      {...s}
    />
    <path d="M24 39h34M24 48h22" {...s} opacity={0.5} />
    <circle cx="68" cy="69" r="2.6" fill={INK} />
    <circle cx="79" cy="69" r="2.6" fill={INK} />
    <circle cx="90" cy="69" r="2.6" fill={TERRA} />
  </Art>
);

const Academy = () => (
  <Art>
    <rect x="16" y="46" width="88" height="56" rx="8" fill="#fff" {...s} />
    <path d="M48 112h24M60 102v10" {...s} />
    <path d="M53 64v20l17-10z" fill={LEAF} {...s} />
    <path d="M60 12l38 15-38 15-38-15z" fill={MIST} {...s} />
    <path d="M36 33v9c0 5 11 9 24 9s24-4 24-9v-9" {...s} />
    <path d="M98 27v14" {...a} />
    <circle cx="98" cy="44" r="3" fill={TERRA} />
  </Art>
);

const Market = () => (
  <Art>
    <path d="M16 46l8-24h72l8 24" fill="#fff" {...s} />
    <path
      d="M16 46h88v6a11 11 0 0 1-22 0 11 11 0 0 1-22 0 11 11 0 0 1-22 0 11 11 0 0 1-22 0z"
      fill={LEAF}
      {...s}
    />
    <path d="M22 62v40h76V62" {...s} />
    <rect x="32" y="72" width="22" height="30" rx="2" fill={MIST} {...s} />
    <path d="M66 74h24l4 4-4 4H66z" fill="#fff" {...s} />
    <circle cx="70" cy="78" r="1.8" fill={TERRA} />
    <path d="M64 92h28" {...s} opacity={0.4} />
  </Art>
);

/** One illustration per feature, in the order of `landing.features.groups` (5 · 2 · 3). */
export const FEATURE_WHEEL_ART = [
  Students,
  Agenda,
  Leads,
  Finance,
  Workspace,
  Growth,
  LibraryArt,
  Community,
  Academy,
  Market,
] as const;
