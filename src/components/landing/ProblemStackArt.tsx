/*
 * Corner illustrations of the landing problem section (approved scroll prototype): four per problem,
 * Bloom-green strokes, light-green fills and terracotta details. Decorative only (aria-hidden).
 * Placement: [x %, y %, width px, edge dx, edge dy, depth, shown on mobile].
 */
import type { ReactNode } from "react";

export type ProblemStackDeco = {
  art: ReactNode;
  x: number;
  y: number;
  w: number;
  dx: number;
  dy: number;
  depth: number;
  mobile: boolean;
};

export const PROBLEM_STACK_DECOS: ProblemStackDeco[][] = [
  [
    {
      x: 4,
      y: 16,
      w: 210,
      dx: -1,
      dy: -0.4,
      depth: 1,
      mobile: true,
      art: (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 200 150"
          fill="none"
          style={{ transform: "rotate(-6deg)" }}
        >
          <rect
            x="4"
            y="4"
            width="192"
            height="142"
            rx="18"
            fill="#fff"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle
            cx="48"
            cy="56"
            r="22"
            fill="#dfe7c3"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M28 98c4-14 12-20 20-20s16 6 20 20"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M88 46h80M88 62h56"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity=".55"
          />
          <rect
            x="88"
            y="84"
            width="40"
            height="18"
            rx="9"
            fill="#eef2e4"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect
            x="134"
            y="84"
            width="40"
            height="18"
            rx="9"
            fill="#fff"
            stroke="oklch(0.66 0.14 45)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M28 122h140"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity=".25"
          />
        </svg>
      ),
    },
    {
      x: 81,
      y: 14,
      w: 150,
      dx: 1,
      dy: -0.6,
      depth: 1.25,
      mobile: true,
      art: (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 150 120"
          fill="none"
          style={{ transform: "rotate(5deg)" }}
        >
          <path
            d="M8 22a16 16 0 0 1 16-16h102a16 16 0 0 1 16 16v54a16 16 0 0 1-16 16H52l-26 22V92h-2A16 16 0 0 1 8 76z"
            fill="#eef2e4"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="46" cy="49" r="5" fill="#2f4114" />
          <circle cx="75" cy="49" r="5" fill="#2f4114" />
          <circle cx="104" cy="49" r="5" fill="oklch(0.66 0.14 45)" />
        </svg>
      ),
    },
    {
      x: 7,
      y: 66,
      w: 130,
      dx: -1,
      dy: 0.6,
      depth: 0.85,
      mobile: false,
      art: (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 130 130"
          fill="none"
          style={{ transform: "rotate(8deg)" }}
        >
          <path
            d="M8 8h114v86l-28 28H8z"
            fill="#f8f0c9"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M94 122V94h28"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M26 36h72M26 56h56M26 76h40"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity=".5"
          />
          <path
            d="M84 30l12 12M96 30L84 42"
            stroke="oklch(0.66 0.14 45)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ),
    },
    {
      x: 82,
      y: 64,
      w: 175,
      dx: 1,
      dy: 0.5,
      depth: 1.1,
      mobile: false,
      art: (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 170 130"
          fill="none"
          style={{ transform: "rotate(-5deg)" }}
        >
          <rect
            x="30"
            y="10"
            width="110"
            height="80"
            rx="12"
            fill="#fff"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            transform="rotate(8 85 50)"
          />
          <rect
            x="14"
            y="30"
            width="120"
            height="86"
            rx="12"
            fill="#fff"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle
            cx="44"
            cy="62"
            r="14"
            fill="#dfe7c3"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M68 56h48M68 72h32"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity=".5"
          />
          <path
            d="M30 98h84"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity=".25"
          />
        </svg>
      ),
    },
  ],
  [
    {
      x: 3,
      y: 18,
      w: 215,
      dx: -1,
      dy: -0.3,
      depth: 1,
      mobile: true,
      art: (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 210 190"
          fill="none"
          style={{ transform: "rotate(-6deg)" }}
        >
          <rect
            x="6"
            y="18"
            width="198"
            height="166"
            rx="18"
            fill="#fff"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M6 56h198M52 6v26M158 6v26"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M55 56v128M105 56v128M155 56v128M6 98h198M6 140h198"
            stroke="#2f4114"
            strokeWidth="1.4"
            opacity=".2"
          />
          <rect x="10" y="60" width="41" height="34" rx="7" fill="#dfe7c3" />
          <rect x="109" y="60" width="42" height="76" rx="7" fill="#dfe7c3" />
          <rect
            x="59"
            y="102"
            width="42"
            height="34"
            rx="7"
            fill="#eef2e4"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect
            x="118"
            y="108"
            width="42"
            height="34"
            rx="7"
            fill="oklch(0.66 0.14 45)"
            fillOpacity=".16"
            stroke="oklch(0.66 0.14 45)"
            strokeWidth="2"
          />
          <rect x="10" y="144" width="41" height="34" rx="7" fill="#dfe7c3" />
        </svg>
      ),
    },
    {
      x: 83,
      y: 15,
      w: 140,
      dx: 1,
      dy: -0.6,
      depth: 1.3,
      mobile: true,
      art: (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 140 140"
          fill="none"
          style={{ transform: "rotate(5deg)" }}
        >
          <circle
            cx="70"
            cy="70"
            r="62"
            fill="#fff"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="70" cy="70" r="50" fill="#eef2e4" />
          <path
            d="M70 36v34l22 14"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M70 14v8M70 118v8M14 70h8M118 70h8"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity=".5"
          />
          <circle cx="70" cy="70" r="4" fill="oklch(0.66 0.14 45)" />
        </svg>
      ),
    },
    {
      x: 5,
      y: 70,
      w: 165,
      dx: -1,
      dy: 0.6,
      depth: 0.85,
      mobile: false,
      art: (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 160 100"
          fill="none"
          style={{ transform: "rotate(8deg)" }}
        >
          <rect
            x="6"
            y="6"
            width="148"
            height="88"
            rx="16"
            fill="#fff"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M34 40h52"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity=".5"
          />
          <path
            d="M34 60h70"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeDasharray="2 7"
          />
          <path
            d="M112 34c14 4 18 22 6 32"
            stroke="oklch(0.66 0.14 45)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M112 72l6-6 7 4"
            stroke="oklch(0.66 0.14 45)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ),
    },
    {
      x: 82,
      y: 66,
      w: 155,
      dx: 1,
      dy: 0.5,
      depth: 1.1,
      mobile: false,
      art: (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 150 110"
          fill="none"
          style={{ transform: "rotate(-5deg)" }}
        >
          <rect
            x="6"
            y="6"
            width="138"
            height="98"
            rx="16"
            fill="#eef2e4"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle
            cx="44"
            cy="44"
            r="12"
            fill="#fff"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle
            cx="74"
            cy="44"
            r="12"
            fill="#dfe7c3"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle
            cx="104"
            cy="44"
            r="12"
            fill="#fff"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M30 80h90"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity=".4"
          />
          <circle cx="120" cy="22" r="6" fill="oklch(0.66 0.14 45)" />
        </svg>
      ),
    },
  ],
  [
    {
      x: 2,
      y: 17,
      w: 225,
      dx: -1,
      dy: -0.3,
      depth: 1,
      mobile: true,
      art: (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 220 170"
          fill="none"
          style={{ transform: "rotate(-6deg)" }}
        >
          <path
            d="M8 40a14 14 0 0 1 14-14h50l16 16h110a14 14 0 0 1 14 14v94a14 14 0 0 1-14 14H22a14 14 0 0 1-14-14z"
            fill="#dfe7c3"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M22 64a12 12 0 0 1 12-12h162a12 12 0 0 1 12 12v86a14 14 0 0 1-14 14H22"
            fill="#eef2e4"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M60 100h100"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity=".35"
          />
        </svg>
      ),
    },
    {
      x: 84,
      y: 13,
      w: 120,
      dx: 1,
      dy: -0.7,
      depth: 1.3,
      mobile: true,
      art: (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 120 150"
          fill="none"
          style={{ transform: "rotate(5deg)" }}
        >
          <path
            d="M8 8h76l28 28v106H8z"
            fill="#fff"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M84 8v28h28"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M24 58h70M24 76h70M24 94h50"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity=".5"
          />
          <path
            d="M24 118h40"
            stroke="oklch(0.66 0.14 45)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ),
    },
    {
      x: 13,
      y: 66,
      w: 66,
      dx: -0.6,
      dy: 1,
      depth: 0.9,
      mobile: false,
      art: (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 70 130"
          fill="none"
          style={{ transform: "rotate(8deg)" }}
        >
          <path
            d="M22 112V30a14 14 0 0 1 28 0v74a22 22 0 0 1-44 0V40"
            stroke="oklch(0.66 0.14 45)"
            strokeWidth="4.5"
            strokeLinecap="round"
            fill="none"
          />
        </svg>
      ),
    },
    {
      x: 81,
      y: 66,
      w: 155,
      dx: 1,
      dy: 0.5,
      depth: 1.1,
      mobile: false,
      art: (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 150 120"
          fill="none"
          style={{ transform: "rotate(-5deg)" }}
        >
          <rect
            x="6"
            y="6"
            width="138"
            height="108"
            rx="14"
            fill="#fff"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect
            x="22"
            y="24"
            width="18"
            height="18"
            rx="4"
            fill="#dfe7c3"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M50 33h70"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity=".5"
          />
          <rect
            x="22"
            y="56"
            width="18"
            height="18"
            rx="4"
            fill="#fff"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M50 65h56"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity=".5"
          />
          <path
            d="M26 90l6 6 10-12"
            stroke="oklch(0.66 0.14 45)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M50 92h64"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity=".5"
          />
        </svg>
      ),
    },
  ],
  [
    {
      x: 5,
      y: 15,
      w: 150,
      dx: -1,
      dy: -0.5,
      depth: 1,
      mobile: true,
      art: (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 150 200"
          fill="none"
          style={{ transform: "rotate(-6deg)" }}
        >
          <path
            d="M10 8h130v176l-16-10-16 10-16-10-16 10-16-10-16 10-16-10-18 10z"
            fill="#fff"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M30 36h90"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M30 66h56M30 92h56M30 118h56"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity=".45"
          />
          <path
            d="M100 64l6 6 10-12M100 90l6 6 10-12"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="108" cy="118" r="7" stroke="oklch(0.66 0.14 45)" strokeWidth="2.4" />
          <path
            d="M30 150h90"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity=".25"
          />
        </svg>
      ),
    },
    {
      x: 79,
      y: 17,
      w: 200,
      dx: 1,
      dy: -0.4,
      depth: 1.2,
      mobile: true,
      art: (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 200 110"
          fill="none"
          style={{ transform: "rotate(5deg)" }}
        >
          <rect
            x="6"
            y="6"
            width="188"
            height="98"
            rx="14"
            fill="#dfe7c3"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect
            x="20"
            y="20"
            width="160"
            height="70"
            rx="10"
            stroke="#2f4114"
            strokeWidth="1.6"
            opacity=".4"
          />
          <circle
            cx="100"
            cy="55"
            r="22"
            fill="#eef2e4"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M100 42v26M93 48c0-4 14-4 14 2s-14 4-14 10 14 6 14 2"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="44" cy="55" r="4" fill="#2f4114" />
          <circle cx="156" cy="55" r="4" fill="#2f4114" />
        </svg>
      ),
    },
    {
      x: 7,
      y: 68,
      w: 120,
      dx: -1,
      dy: 0.6,
      depth: 0.85,
      mobile: false,
      art: (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 120 120"
          fill="none"
          style={{ transform: "rotate(8deg)" }}
        >
          <ellipse
            cx="60"
            cy="98"
            rx="46"
            ry="14"
            fill="#dfe7c3"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M14 80v18M106 80v18"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <ellipse
            cx="60"
            cy="80"
            rx="46"
            ry="14"
            fill="#dfe7c3"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M14 62v18M106 62v18"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <ellipse
            cx="60"
            cy="62"
            rx="46"
            ry="14"
            fill="#fff"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M50 60h20"
            stroke="oklch(0.66 0.14 45)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ),
    },
    {
      x: 84,
      y: 64,
      w: 120,
      dx: 1,
      dy: 0.6,
      depth: 1.1,
      mobile: false,
      art: (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 120 150"
          fill="none"
          style={{ transform: "rotate(-5deg)" }}
        >
          <rect
            x="6"
            y="6"
            width="108"
            height="138"
            rx="16"
            fill="#fff"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect
            x="20"
            y="20"
            width="80"
            height="30"
            rx="7"
            fill="#eef2e4"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M70 35h18"
            stroke="oklch(0.66 0.14 45)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect x="22" y="62" width="20" height="18" rx="5" fill="#dfe7c3" />
          <rect x="50" y="62" width="20" height="18" rx="5" fill="#dfe7c3" />
          <rect x="78" y="62" width="20" height="18" rx="5" fill="#dfe7c3" />
          <rect x="22" y="88" width="20" height="18" rx="5" fill="#dfe7c3" />
          <rect x="50" y="88" width="20" height="18" rx="5" fill="#dfe7c3" />
          <rect x="78" y="88" width="20" height="18" rx="5" fill="#dfe7c3" />
          <rect x="22" y="114" width="20" height="18" rx="5" fill="#dfe7c3" />
          <rect x="50" y="114" width="20" height="18" rx="5" fill="#dfe7c3" />
          <rect x="78" y="114" width="20" height="18" rx="5" fill="oklch(0.66 0.14 45)" />
        </svg>
      ),
    },
  ],
  [
    {
      x: 2,
      y: 17,
      w: 225,
      dx: -1,
      dy: -0.3,
      depth: 1,
      mobile: true,
      art: (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 220 170"
          fill="none"
          style={{ transform: "rotate(-6deg)" }}
        >
          <rect
            x="6"
            y="6"
            width="208"
            height="158"
            rx="18"
            fill="#fff"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M30 138h160"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect
            x="40"
            y="96"
            width="24"
            height="42"
            rx="5"
            fill="#dfe7c3"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect
            x="78"
            y="74"
            width="24"
            height="64"
            rx="5"
            fill="#dfe7c3"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect
            x="116"
            y="56"
            width="24"
            height="82"
            rx="5"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeDasharray="4 5"
          />
          <rect
            x="154"
            y="34"
            width="24"
            height="104"
            rx="5"
            stroke="#2f4114"
            strokeWidth="1.8"
            strokeDasharray="4 5"
            opacity=".4"
          />
        </svg>
      ),
    },
    {
      x: 83,
      y: 13,
      w: 150,
      dx: 1,
      dy: -0.6,
      depth: 1.3,
      mobile: true,
      art: (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 150 150"
          fill="none"
          style={{ transform: "rotate(5deg)" }}
        >
          <circle
            cx="62"
            cy="62"
            r="46"
            fill="#fff"
            fillOpacity=".9"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="62" cy="62" r="34" fill="#eef2e4" />
          <path d="M96 96l40 40" stroke="#2f4114" strokeWidth="9" strokeLinecap="round" />
          <path
            d="M52 52a11 11 0 1 1 16 10c-4 2-6 4-6 8M62 82h.01"
            stroke="oklch(0.66 0.14 45)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ),
    },
    {
      x: 8,
      y: 68,
      w: 110,
      dx: -1,
      dy: 0.6,
      depth: 0.9,
      mobile: false,
      art: (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 110 100"
          fill="none"
          style={{ transform: "rotate(8deg)" }}
        >
          <path
            d="M8 22a14 14 0 0 1 14-14h66a14 14 0 0 1 14 14v40a14 14 0 0 1-14 14H44l-20 18V76h-2A14 14 0 0 1 8 62z"
            fill="#f8f0c9"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M46 34a9 9 0 1 1 13 8c-3 2-4 3-4 6M55 60h.01"
            stroke="oklch(0.66 0.14 45)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ),
    },
    {
      x: 80,
      y: 67,
      w: 185,
      dx: 1,
      dy: 0.5,
      depth: 1.1,
      mobile: false,
      art: (
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 180 110"
          fill="none"
          style={{ transform: "rotate(-5deg)" }}
        >
          <rect
            x="6"
            y="6"
            width="168"
            height="98"
            rx="16"
            fill="#eef2e4"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M24 80l30-22 26 14 30-30 24 10"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M134 52l20-14"
            stroke="#2f4114"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeDasharray="3 6"
          />
          <circle cx="110" cy="42" r="5" fill="oklch(0.66 0.14 45)" />
        </svg>
      ),
    },
  ],
];
