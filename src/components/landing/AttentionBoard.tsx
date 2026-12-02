/*
 * Landing section "A Bloom organiza o que precisa da sua atenção." (approved "palco verde" prototype).
 *
 * Deep-green stage, a cream board of example tasks that appear, rise when they need attention and
 * settle when done (a scripted loop — illustrative content, not live data), a tilted "Atenções do dia"
 * card over the board and Financeiro / Comunidade cards beside the title. The loop only runs while the
 * section is on screen, steps every 2.2s (React re-renders once per step), and rows glide via CSS
 * transitions. Reduced motion: a static, already organised board.
 */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useLanguage } from "@/hooks/use-language";
import { cn } from "@/lib/utils";
import {
  applyAttentionStep,
  ATTENTION_SCRIPT,
  ATTENTION_STEP_MS,
  ATTENTION_TASKS,
  attentionBoardAfter,
  attentionSummary,
  emptyAttentionBoard,
  type AttentionBoard as Board,
  type AttentionTaskId,
} from "@/lib/attention-board";

const ICONS: Record<string, string> = {
  contract: "M6 3h9l4 4v14H6z M15 3v4h4 M9 12h6 M9 16h3 M14.5 17.5l1.5 1.5 3-3",
  plan: "M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5 M9 8h7 M9 11.5h5",
  finance:
    "M5 6h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z M12 9.4a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2z M7 12h.01 M17 12h.01",
  lesson:
    "M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M3 9h18 M8 2v4 M16 2v4 M9 15l2 2 4-4",
  workspace:
    "M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M8 21h8 M12 17v4 M7 9h4v4H7z M14 9h3 M14 12h3",
  material:
    "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M12 11v5 M9.5 13.5L12 16l2.5-2.5",
  community:
    "M4 6a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9l-4 3v-3a2 2 0 0 1-1-2z M19 9a2 2 0 0 1 2 2v8l-3-2h-6",
  sign: "M4 20h16 M6 16c3-6 5-9 7-9 1.5 0 1 3-1 6s-1 3 1 1.5S16 12 17 13s0 3 3 2",
  attendance:
    "M9 4.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z M3 20c.8-3.5 3.2-5.5 6-5.5 M15 15h6 M18 12v6",
  review: "M4 19V5 M4 19h16 M8 15l3-4 3 2 5-6",
  alert:
    "M12 9v4 M12 17h.01 M10.3 3.9L2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
};
const WARM = "oklch(0.5 0.13 45)";

function Icon({ name, warm = false }: { name: string; warm?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke={warm ? WARM : "#2f4114"}
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={ICONS[name]} />
    </svg>
  );
}

const STATIC_STEPS = 15; // reduced motion: the board as it looks mid-story

export function AttentionBoard() {
  const { t } = useLanguage();
  const sectionRef = useRef<HTMLElement | null>(null);
  const [board, setBoard] = useState<Board>(emptyAttentionBoard);
  const [entering, setEntering] = useState<ReadonlySet<AttentionTaskId>>(new Set());
  const [leaving, setLeaving] = useState<{ id: AttentionTaskId; index: number; state: string }[]>(
    [],
  );
  const boardRef = useRef(board);
  boardRef.current = board;

  useEffect(() => {
    const section = sectionRef.current;
    if (!section || typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setBoard(attentionBoardAfter(STATIC_STEPS));
      return;
    }
    let step = 0;
    let timer: ReturnType<typeof setInterval> | undefined;
    const timeouts = new Set<ReturnType<typeof setTimeout>>();
    let raf = 0;
    const tick = () => {
      const prev = boardRef.current;
      const next = applyAttentionStep(prev, ATTENTION_SCRIPT[step++ % ATTENTION_SCRIPT.length]);
      const kept = new Set(next.tasks.map((x) => x.id));
      const gone = prev.tasks.map((x, index) => ({ ...x, index })).filter((x) => !kept.has(x.id));
      if (gone.length) {
        setLeaving((l) => [
          ...l,
          ...gone.map((g) => ({ id: g.id, index: g.index, state: g.state })),
        ]);
        const to = setTimeout(() => {
          setLeaving((l) => l.filter((x) => !gone.some((g) => g.id === x.id)));
          timeouts.delete(to);
        }, 800);
        timeouts.add(to);
      }
      const had = new Set(prev.tasks.map((x) => x.id));
      const fresh = next.tasks.filter((x) => !had.has(x.id)).map((x) => x.id);
      setEntering(new Set(fresh));
      setBoard(next);
      // let the new rows render in their entry pose, then glide in
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(
        () => (raf = requestAnimationFrame(() => setEntering(new Set()))),
      );
    };
    const start = () => {
      if (timer) return;
      tick();
      timer = setInterval(tick, ATTENTION_STEP_MS);
    };
    const stop = () => {
      clearInterval(timer);
      timer = undefined;
    };
    const io =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            (entries) => (entries.some((e) => e.isIntersecting) ? start() : stop()),
            { threshold: 0.15 },
          );
    if (io) io.observe(section);
    else start();
    return () => {
      stop();
      io?.disconnect();
      cancelAnimationFrame(raf);
      timeouts.forEach(clearTimeout);
    };
  }, []);

  const summary = attentionSummary(board);
  const row = (id: AttentionTaskId, state: string, index: number, extra: string) => {
    const task = ATTENTION_TASKS.find((x) => x.id === id)!;
    return (
      <div
        key={id}
        className={cn("ab-row", `is-${state}`, extra)}
        style={{ "--i": index } as CSSProperties}
        data-task={id}
        data-state={state}
      >
        <div className="ab-ic">
          <Icon name={task.icon} warm={state === "attention"} />
        </div>
        <div className="ab-txt">
          <div className="ab-tt">{t(`landing.attention.tasks.${id}.title`)}</div>
          <div className="ab-mm">{t(`landing.attention.tasks.${id}.meta`)}</div>
        </div>
        <span className="ab-pill">{t(`landing.attention.states.${state}`)}</span>
      </div>
    );
  };

  return (
    <section ref={sectionRef} aria-labelledby="atencao-titulo" className="ab">
      <div className="ab-wrap">
        <div className="ab-stack">
          {/* Illustrative example of a routine — not live data */}
          <div className="ab-board" role="img" aria-label={t("landing.attention.boardAria")}>
            <div className="ab-head">
              <div>
                <div className="ab-head-t">{t("landing.attention.boardTitle")}</div>
                <div className="ab-head-d">{t("landing.attention.boardSub")}</div>
              </div>
              <span className="ab-sync">
                <i />
                {t("landing.attention.badge")}
              </span>
            </div>
            <div className="ab-rows" aria-hidden="true">
              {/* one keyed list, so a task keeps its element while entering, moving and leaving */}
              {[
                ...board.tasks.map((x, i) =>
                  row(x.id, x.state, i, entering.has(x.id) ? "is-entering" : "is-in"),
                ),
                ...leaving
                  .filter((x) => !board.tasks.some((b) => b.id === x.id))
                  .map((x) => row(x.id, x.state, x.index, "is-leaving")),
              ]}
            </div>
            <div className="ab-foot" aria-hidden="true">
              <span>{t("landing.attention.done")}</span>
              <div className="ab-bar">
                <i
                  style={{
                    width: `${summary.total ? Math.round((summary.done / summary.total) * 100) : 0}%`,
                  }}
                />
              </div>
              <b>
                {t("landing.attention.doneOf")
                  .replace("{done}", String(summary.done))
                  .replace("{total}", String(summary.total))}
              </b>
            </div>
          </div>
          <div className="ab-floating">
            <div className="ab-mini is-warm">
              <div className="ab-k">
                <i>
                  <Icon name="alert" warm />
                </i>
                {t("landing.attention.cards.attention.label")}
              </div>
              <div className="ab-big">
                <b key={summary.attention} className="ab-bump">
                  {summary.attention}
                </b>
                <span>{t("landing.attention.cards.attention.text")}</span>
              </div>
              <div className="ab-chips">
                <span className="is-hot">{t("landing.attention.cards.attention.chips.0")}</span>
                <span className="is-hot">{t("landing.attention.cards.attention.chips.1")}</span>
                <span>{t("landing.attention.cards.attention.chips.2")}</span>
              </div>
            </div>
          </div>
        </div>
        <div className="ab-copy">
          <p className="ab-eyebrow">{t("landing.attention.eyebrow")}</p>
          <h2 id="atencao-titulo" className="ab-title">
            {t("landing.attention.title")}
          </h2>
          <p className="ab-sub">{t("landing.attention.sub")}</p>
          <div className="ab-side">
            <div className="ab-mini">
              <div className="ab-k">
                <i>
                  <Icon name="finance" />
                </i>
                {t("landing.attention.cards.finance.label")}
              </div>
              <div className="ab-big">
                <b key={summary.finance} className="ab-bump">
                  {summary.finance}
                </b>
                <span>{t("landing.attention.cards.finance.text")}</span>
              </div>
              <div className="ab-spark" aria-hidden="true">
                {[40, 62, 48, 80, 70, 92, 30].map((h, i) => (
                  <i
                    key={i}
                    className={cn(i === 5 && "is-hot", i === 6 && "is-faint")}
                    style={{ height: `${h}%` }}
                  />
                ))}
              </div>
            </div>
            <div className="ab-mini">
              <div className="ab-k">
                <i>
                  <Icon name="community" />
                </i>
                {t("landing.attention.cards.community.label")}
              </div>
              <div className="ab-msg">
                {t("landing.attention.cards.community.quote")}
                <small>{t("landing.attention.cards.community.meta")}</small>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
