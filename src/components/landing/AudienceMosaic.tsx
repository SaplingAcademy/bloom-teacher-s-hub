/*
 * Landing "Para quem" section (approved prototype, version A "mosaico de rotinas"): a mosaic of four
 * illustrated cards for teachers of any subject, followed by a dark-green closing band.
 *
 * Every motion is decorative CSS (floating doubts, chats, chart line, the flower's gentle sway); the only
 * script is the five tabs cycling to the front, which does not run under prefers-reduced-motion. All
 * names and numbers in the illustrations are examples, never real data.
 */
import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useLanguage } from "@/hooks/use-language";

const TAB_COLORS = ["#c9dd6a", "oklch(0.66 0.14 45)", "#7aa33a", "#b9a3d6", "#f2b58f"];
const TAB_STEP_MS = 1800;
const AVATARS: ReadonlyArray<[string, string]> = [
  ["AS", "#dfe7c3"],
  ["MR", "#f9dcc8"],
  ["JP", "#eef2e4"],
  ["LC", "#e3d7f0"],
  ["+", "#c9dd6a"],
];

/** Front-to-back order of the five tabs after `step` rotations (the last one is in front). */
export const audienceTabOrder = (step: number, count = 5) =>
  Array.from({ length: count }, (_, pos) => (((pos - step) % count) + count) % count);

function CardHead({ i }: { i: number }) {
  const { t } = useLanguage();
  return (
    <>
      <h3>{t(`landing.audience.items.${i}.title`)}</h3>
      <p>{t(`landing.audience.items.${i}.text`)}</p>
    </>
  );
}

function DeskScene() {
  return (
    <svg viewBox="0 0 420 300" fill="none">
      <ellipse cx="230" cy="286" rx="190" ry="14" fill="#2f4114" opacity=".08" />
      <rect x="40" y="200" width="360" height="14" rx="6" fill="#c9b48e" />
      <rect x="60" y="214" width="10" height="76" rx="4" fill="#a8916b" />
      <rect x="370" y="214" width="10" height="76" rx="4" fill="#a8916b" />
      <path d="M118 200l-6-108" stroke="#2f4114" strokeWidth="5" strokeLinecap="round" />
      <path d="M112 92l58-26" stroke="#2f4114" strokeWidth="5" strokeLinecap="round" />
      <path d="M160 50c18-6 36 4 40 22l-44 18c-8-14-6-34 4-40z" fill="#2f4114" />
      <path d="M156 92l40-16 60 118H130z" fill="#f6e3a8" opacity=".55" />
      <ellipse cx="118" cy="200" rx="22" ry="5" fill="#2f4114" />
      <rect x="200" y="140" width="110" height="60" rx="6" fill="#3c5418" transform="skewX(-12)" />
      <rect x="206" y="146" width="98" height="48" rx="3" fill="#eef2e4" transform="skewX(-12)" />
      <path
        d="M218 158h52M218 168h38M218 178h46"
        stroke="#2f4114"
        strokeWidth="3"
        strokeLinecap="round"
        opacity=".45"
        transform="skewX(-12)"
      />
      <rect x="170" y="198" width="150" height="6" rx="3" fill="#2f4114" />
      <g transform="rotate(-6 336 186)">
        <rect
          x="300"
          y="168"
          width="72"
          height="12"
          rx="2"
          fill="#fff"
          stroke="#2f4114"
          strokeWidth="2"
        />
        <rect
          x="304"
          y="156"
          width="66"
          height="12"
          rx="2"
          fill="#dfe7c3"
          stroke="#2f4114"
          strokeWidth="2"
        />
        <rect
          x="298"
          y="144"
          width="70"
          height="12"
          rx="2"
          fill="#fff"
          stroke="#2f4114"
          strokeWidth="2"
        />
        <rect
          x="306"
          y="132"
          width="62"
          height="12"
          rx="2"
          fill="#f9dcc8"
          stroke="#2f4114"
          strokeWidth="2"
        />
      </g>
      <path
        d="M60 186h26v14a10 10 0 0 1-10 10h-6a10 10 0 0 1-10-10z"
        fill="#fff"
        stroke="#2f4114"
        strokeWidth="2.5"
      />
      <path d="M86 190c8 0 8 12 0 12" stroke="#2f4114" strokeWidth="2.5" />
      <path
        d="M68 176c0-6 6-6 6-12M78 176c0-6 6-6 6-12"
        stroke="#2f4114"
        strokeWidth="2"
        strokeLinecap="round"
        opacity=".35"
      />
      <circle cx="380" cy="60" r="16" fill="#f6e3a8" opacity=".9" />
      <circle cx="374" cy="56" r="14" fill="#e6ecd3" />
    </svg>
  );
}

function TabStack() {
  const { t } = useLanguage();
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setInterval(() => setStep((s) => s + 1), TAB_STEP_MS);
    return () => window.clearInterval(id);
  }, []);
  const order = audienceTabOrder(step, TAB_COLORS.length);
  return (
    <div className="pq-stack" aria-hidden="true">
      {TAB_COLORS.map((color, idx) => {
        const pos = order.indexOf(idx);
        return (
          <div
            key={idx}
            className="pq-tabwin"
            data-front={pos === TAB_COLORS.length - 1 ? "" : undefined}
            style={{
              zIndex: 10 + pos,
              transform: `translate(${(4 - pos) * 10}px, ${pos * 7}px) scale(${1 - (4 - pos) * 0.035})`,
              opacity: 0.55 + pos * 0.11,
            }}
          >
            <div className="pq-bar">
              <b style={{ background: color }} />
              {t(`landing.audience.tabs.${idx}`)}
            </div>
            <div className="pq-body">
              <i style={{ width: "80%" }} />
              <i style={{ width: "56%" }} />
              <i style={{ width: "68%" }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

const PATH = "M150 0C120 50 190 80 160 130s-80 70-40 120 70 30 60 60";

export function AudienceMosaic() {
  const { t } = useLanguage();
  return (
    <section id="para-quem" aria-labelledby="para-quem-titulo" className="pq landing-anchor">
      <div className="pq-wrap">
        <div className="pq-head">
          <h2 id="para-quem-titulo">
            {t("landing.audience.titleA")} <span>{t("landing.audience.titleB")}</span>
          </h2>
          {/* the supporting line as a teacher's aside, not a subtitle */}
          <p className="pq-callout">
            <span className="pq-callout-faces" aria-hidden="true">
              {AVATARS.slice(0, 3).map(([label, bg]) => (
                <i key={label} style={{ background: bg }} />
              ))}
            </span>
            {t("landing.audience.lead")}
          </p>
        </div>

        <ul className="pq-mosaic">
          <li className="pq-card pq-solo">
            <div className="pq-copy">
              <CardHead i={0} />
            </div>
            <div className="pq-scene" aria-hidden="true">
              <DeskScene />
            </div>
            {[0, 1, 2].map((k) => (
              <span key={k} className={`pq-doubt pq-doubt-${k + 1}`} aria-hidden="true">
                {t(`landing.audience.doubts.${k}`)}
              </span>
            ))}
          </li>

          <li className="pq-card pq-tabs">
            <CardHead i={1} />
            <span className="pq-notif" aria-hidden="true">
              12
            </span>
            <TabStack />
          </li>

          <li className="pq-card pq-comm">
            <CardHead i={2} />
            <div className="pq-avatars" aria-hidden="true">
              {AVATARS.map(([label, bg]) => (
                <span key={label} style={{ background: bg }}>
                  {label}
                </span>
              ))}
              <em>{t("landing.audience.teachersNow")}</em>
            </div>
            <div className="pq-valley" aria-hidden="true">
              <div className="pq-pattern" />
              <svg className="pq-path" viewBox="0 0 300 300" preserveAspectRatio="none">
                <path
                  d={PATH}
                  stroke="#f8f5ec"
                  strokeWidth="14"
                  strokeLinecap="round"
                  fill="none"
                  opacity=".92"
                />
                <path
                  d={PATH}
                  stroke="#c9b48e"
                  strokeWidth="3"
                  strokeDasharray="2 9"
                  strokeLinecap="round"
                  fill="none"
                />
              </svg>
              {[0, 1, 2].map((k) => (
                <div key={k} className={`pq-chat pq-chat-${k + 1}`}>
                  <b>{t(`landing.audience.chats.${k}.who`)}</b>
                  {t(`landing.audience.chats.${k}.text`)}
                </div>
              ))}
            </div>
          </li>

          <li className="pq-card pq-grow">
            <CardHead i={3} />
            <div className="pq-tablet" aria-hidden="true">
              <div className="pq-screen">
                <div className="pq-screen-top">
                  {t("landing.audience.chart.title")}
                  <span>{t("landing.audience.chart.example")}</span>
                </div>
                <div className="pq-kpis">
                  <div>
                    24<small>{t("landing.audience.chart.students")}</small>
                  </div>
                  <div>
                    86%<small>{t("landing.audience.chart.schedule")}</small>
                  </div>
                  <div>
                    +3<small>{t("landing.audience.chart.newStudents")}</small>
                  </div>
                </div>
                <svg viewBox="0 0 260 64" preserveAspectRatio="none">
                  <path
                    d="M0 58C30 54 40 46 70 44s50 6 80-8 50-18 70-26 30-6 40-8V64H0z"
                    fill="#dfe7c3"
                    opacity=".6"
                  />
                  <path
                    className="pq-line"
                    d="M0 58C30 54 40 46 70 44s50 6 80-8 50-18 70-26 30-6 40-8"
                    stroke="#3c5418"
                    strokeWidth="3"
                    fill="none"
                    strokeLinecap="round"
                  />
                  <circle cx="258" cy="2" r="4" fill="oklch(0.66 0.14 45)" />
                </svg>
              </div>
            </div>
          </li>
        </ul>
      </div>

      <div className="pq-closing">
        <div className="pq-wrap">
          <img
            className="pq-flower"
            src="/auth/bloom-flower.png"
            alt=""
            aria-hidden="true"
            width={659}
            height={650}
          />
          <p className="pq-quote">
            {t("landing.audience.closingA")} <em>{t("landing.audience.closingB")}</em>
          </p>
          <Link to="/auth" search={{ mode: "signup" }} className="pq-cta">
            {t("landing.audience.cta")}
            <span aria-hidden="true">→</span>
          </Link>
        </div>
      </div>
    </section>
  );
}
