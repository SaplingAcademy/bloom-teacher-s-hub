import { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { randomInt } from "@/lib/games/random";
import { EmptyGame, useGamesText, type PlayerProps } from "../shared";

const COLORS = [
  "#2F4114",
  "#C9A15B",
  "#24476B",
  "#8A2E22",
  "#1D5C52",
  "#553173",
  "#7A5410",
  "#36561C",
];

/** Real spin: a random winner is chosen, then the wheel animates so that slice stops under the pointer. */
export function WheelPlayer({ data, settings, onRestart }: PlayerProps<"wheel">) {
  const { g } = useGamesText();
  const [items, setItems] = useState(() => data.items.slice());
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [winner, setWinner] = useState<{ id: string; text: string } | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!data.items.length) return <EmptyGame />;
  const reduce =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const duration = reduce ? 600 : 4200;
  const n = items.length;
  const slice = 360 / Math.max(n, 1);

  const spin = () => {
    if (spinning) return;
    // "remove drawn items": the previous winner leaves the wheel before the next spin
    const list =
      winner && settings.remove_after_spin ? items.filter((i) => i.id !== winner.id) : items;
    if (list !== items) setItems(list);
    setWinner(null);
    if (!list.length) return;
    const pick = randomInt(list.length);
    const size = 360 / list.length;
    // slice `pick` spans [pick*size, (pick+1)*size) clockwise from the top; the pointer is at the top
    const target = 360 - (pick * size + size * (0.2 + Math.random() * 0.6));
    const base = rotation - (rotation % 360);
    setRotation(base + 360 * (5 + randomInt(3)) + target);
    setSpinning(true);
    timer.current = setTimeout(() => {
      setSpinning(false);
      setWinner(list[pick]);
      setHistory((h) => [list[pick].text, ...h].slice(0, 8));
    }, duration);
  };

  const r = 140;
  const path = (i: number) => {
    const a0 = ((i * slice - 90) * Math.PI) / 180;
    const a1 = (((i + 1) * slice - 90) * Math.PI) / 180;
    const large = slice > 180 ? 1 : 0;
    return `M150,150 L${150 + r * Math.cos(a0)},${150 + r * Math.sin(a0)} A${r},${r} 0 ${large} 1 ${150 + r * Math.cos(a1)},${150 + r * Math.sin(a1)} Z`;
  };

  return (
    <div className="mx-auto flex max-w-xl flex-col items-center gap-5">
      <div className="relative w-full max-w-[22rem]">
        <div
          className="absolute left-1/2 top-0 z-10 -translate-x-1/2 -translate-y-1 border-x-[14px] border-t-[24px] border-x-transparent border-t-[#163020] drop-shadow"
          aria-hidden
        />
        {n ? (
          <svg
            viewBox="0 0 300 300"
            className="w-full drop-shadow-md"
            role="img"
            aria-label={items.map((i) => i.text).join(", ")}
          >
            <g
              style={{
                transform: `rotate(${rotation}deg)`,
                transformOrigin: "150px 150px",
                transition: spinning
                  ? `transform ${duration}ms cubic-bezier(0.12, 0.7, 0.12, 1)`
                  : "none",
              }}
            >
              {n === 1 ? (
                <circle cx="150" cy="150" r={r} fill={COLORS[0]} />
              ) : (
                items.map((item, i) => (
                  <path
                    key={item.id}
                    d={path(i)}
                    fill={COLORS[i % COLORS.length]}
                    stroke="#fff"
                    strokeWidth="2"
                  />
                ))
              )}
              {items.map((item, i) => {
                const mid = i * slice + slice / 2;
                const label = item.text.length > 16 ? `${item.text.slice(0, 15)}…` : item.text;
                return (
                  <text
                    key={item.id}
                    x="150"
                    y="150"
                    fill="#fff"
                    fontSize={n > 12 ? 9 : 12}
                    fontWeight="700"
                    textAnchor="end"
                    dominantBaseline="middle"
                    transform={`rotate(${mid - 90} 150 150) translate(${r - 12} 0)`}
                  >
                    {label}
                  </text>
                );
              })}
            </g>
            <circle cx="150" cy="150" r="18" fill="#fff" stroke="#163020" strokeWidth="4" />
          </svg>
        ) : (
          <p className="rounded-3xl border border-dashed p-10 text-center text-sm text-muted-foreground">
            {g("play.wheelEmpty")}
          </p>
        )}
      </div>
      <div aria-live="polite" className="min-h-[4rem] text-center">
        {winner && (
          <div className="rounded-2xl bg-amber-50 px-6 py-3 motion-safe:animate-in motion-safe:zoom-in-95">
            <p className="text-xs font-bold uppercase tracking-wide text-amber-700">
              {g("play.drawn")}
            </p>
            <p className="font-outfit text-2xl font-extrabold text-[#163020]">{winner.text}</p>
          </div>
        )}
      </div>
      <div className="flex gap-2">
        <Button size="lg" className="rounded-full px-8" onClick={spin} disabled={spinning || !n}>
          {spinning ? g("play.spinning") : g("play.spin")}
        </Button>
        {(items.length !== data.items.length || history.length > 0) && (
          <Button
            size="lg"
            variant="outline"
            className="rounded-full"
            onClick={onRestart}
            disabled={spinning}
          >
            <RotateCcw className="mr-1.5 h-4 w-4" aria-hidden />
            {g("play.resetWheel")}
          </Button>
        )}
      </div>
    </div>
  );
}
