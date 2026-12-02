/*
 * Decorative art for the landing "Problem" section: one line illustration per problem (shown in
 * each card). Everything here is aria-hidden: the
 * section's text carries the meaning, the art only gives context.
 */
import type { SVGProps } from "react";

const INK = "#2f4114";
const LEAF = "#dfe7c3";
const MIST = "#eef2e4";
const TERRA = "oklch(0.66 0.14 45)";

const stroke = {
  stroke: INK,
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const satisfies SVGProps<SVGElement>;
const accent = {
  stroke: TERRA,
  strokeWidth: 1.5,
  strokeLinecap: "round",
} as const satisfies SVGProps<SVGElement>;

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 120 88"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className="block h-auto w-full overflow-visible"
    >
      {children}
    </svg>
  );
}

/* 01 — student cards and a contact scattered around */
function StudentsArt() {
  return (
    <Frame>
      <g transform="rotate(-9 38 46)">
        <rect x="12" y="22" width="50" height="38" rx="6" fill="#fff" {...stroke} />
        <circle cx="25" cy="36" r="5.5" fill={LEAF} {...stroke} />
        <path d="M35 33h18M35 40h12M19 50h34" {...stroke} opacity={0.55} />
      </g>
      <g transform="rotate(7 82 40)">
        <rect x="56" y="14" width="50" height="38" rx="6" fill="#fff" {...stroke} />
        <circle cx="69" cy="28" r="5.5" fill={LEAF} {...stroke} />
        <path d="M79 25h18M79 32h12M63 42h34" {...stroke} opacity={0.55} />
      </g>
      <g transform="rotate(-3 76 70)">
        <rect x="54" y="58" width="40" height="22" rx="5" fill={MIST} {...stroke} />
        <path d="M61 66h4M61 72h20" {...stroke} />
      </g>
      <circle cx="101" cy="66" r="7" fill="#fff" {...stroke} />
      <path d="M98.5 64.5c.5 2 1.5 3 3 3.5" {...accent} />
    </Frame>
  );
}

/* 02 — weekly calendar with two lessons clashing, and a clock */
function ScheduleArt() {
  return (
    <Frame>
      <rect x="14" y="14" width="74" height="62" rx="7" fill="#fff" {...stroke} />
      <path d="M14 28h74M32 9v9M70 9v9" {...stroke} />
      <path
        d="M32.5 28v48M51 28v48M69.5 28v48M14 44h74M14 60h74"
        stroke={INK}
        strokeWidth={1}
        opacity={0.25}
      />
      <rect x="34" y="30" width="15" height="12" rx="3" fill={LEAF} />
      <rect x="52.5" y="46" width="15" height="12" rx="3" fill={LEAF} />
      <rect
        x="55"
        y="48.5"
        width="15"
        height="12"
        rx="3"
        fill={TERRA}
        fillOpacity={0.18}
        stroke={TERRA}
        strokeWidth={1.3}
      />
      <rect x="16" y="62" width="15" height="12" rx="3" fill={LEAF} />
      <circle cx="92" cy="62" r="15" fill="#fff" {...stroke} />
      <path d="M92 54v8l5 3" {...stroke} />
    </Frame>
  );
}

/* 03 — folder with loose sheets escaping */
function MaterialsArt() {
  return (
    <Frame>
      <path
        d="M18 30a5 5 0 0 1 5-5h14l6 6h30a5 5 0 0 1 5 5v32a5 5 0 0 1-5 5H23a5 5 0 0 1-5-5z"
        fill={LEAF}
        {...stroke}
      />
      <path d="M24 38a4 4 0 0 1 4-4h50a4 4 0 0 1 4 4v30a5 5 0 0 1-5 5H23" fill={MIST} {...stroke} />
      <g transform="rotate(12 92 36)">
        <rect x="80" y="14" width="26" height="34" rx="3" fill="#fff" {...stroke} />
        <path d="M85 23h16M85 29h16M85 35h10" {...stroke} opacity={0.55} />
      </g>
      <g transform="rotate(-14 98 70)">
        <rect x="88" y="58" width="22" height="24" rx="3" fill="#fff" {...stroke} />
        <path d="M93 66h12M93 72h8" {...accent} />
      </g>
    </Frame>
  );
}

/* 04 — receipt checked line by line (one still pending) and a banknote */
function PaymentsArt() {
  return (
    <Frame>
      <path
        d="M24 10h46v66l-5.75-4-5.75 4-5.75-4-5.75 4-5.75-4-5.75 4-5.75-4L24 76z"
        fill="#fff"
        {...stroke}
      />
      <path d="M32 22h30" {...stroke} />
      <path d="M32 34h18M32 44h18M32 54h18" {...stroke} opacity={0.45} />
      <path d="M56 33.5l2 2 3.5-4M56 43.5l2 2 3.5-4" {...stroke} />
      <circle cx="58.5" cy="54" r="3" stroke={TERRA} strokeWidth={1.5} />
      <rect x="66" y="44" width="40" height="26" rx="5" fill={LEAF} {...stroke} />
      <circle cx="86" cy="57" r="5.5" fill={MIST} {...stroke} />
      <path d="M72 57h.01M100 57h.01" {...stroke} />
    </Frame>
  );
}

/* 05 — growth chart fading into dashed (uncertain) bars, under a magnifier */
function BusinessArt() {
  return (
    <Frame>
      <path d="M16 74h80" {...stroke} />
      <rect x="22" y="52" width="12" height="22" rx="3" fill={LEAF} {...stroke} />
      <rect x="42" y="40" width="12" height="34" rx="3" fill={LEAF} {...stroke} />
      <rect
        x="62"
        y="28"
        width="12"
        height="46"
        rx="3"
        stroke={INK}
        strokeWidth={1.5}
        strokeDasharray="3 3"
      />
      <rect
        x="82"
        y="18"
        width="12"
        height="56"
        rx="3"
        stroke={INK}
        strokeWidth={1.2}
        strokeDasharray="3 3"
        opacity={0.45}
      />
      <circle cx="92" cy="30" r="12" fill="#fff" fillOpacity={0.85} {...stroke} />
      <path d="M100.5 38.5 108 46" {...stroke} />
      <path d="M89 27.5a3.2 3.2 0 1 1 4.6 2.9c-1 .5-1.6 1.2-1.6 2.3M92 36.2h.01" {...accent} />
    </Frame>
  );
}

/** One illustration per problem item, in the same order as `landing.problem.items`. */
export const PROBLEM_ART = [
  StudentsArt,
  ScheduleArt,
  MaterialsArt,
  PaymentsArt,
  BusinessArt,
] as const;
