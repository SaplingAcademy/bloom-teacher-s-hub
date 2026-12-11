import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Dices, Minus, Pause, Play, Plus, RotateCcw, Shuffle, Timer, Trophy, UserRound, X } from "lucide-react";
import { useLanguage } from "@/hooks/use-language";
import { useAuth } from "@/hooks/use-auth";
import { useStudentsQuery } from "@/hooks/use-students-query";
import { cn } from "@/lib/utils";
import {
  DICE_PIPS, addTeam, changeScore, drawName, formatClock, parseNames, removeTeam, renameTeam, resetDraw, resetScores, rollDice,
  setDiceCount, timerDisplayMs, timerFinished, timerPause, timerReset, timerSetDuration, timerStart,
} from "@/lib/whiteboard/widgets";
import type { DiceState, PickerState, ScoreState, TimerState, WidgetData } from "@/lib/whiteboard/types";

type OnState = (state: WidgetData["state"]) => void;

/** Controls inside a widget never start a board drag. */
const control = { "data-widget-control": true, onPointerDown: (e: React.PointerEvent) => e.stopPropagation() } as const;
const btn = "inline-flex items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-semibold transition-colors disabled:opacity-40";

function Card({ icon, title, children, readOnly }: { icon: ReactNode; title: string; children: ReactNode; readOnly?: boolean }) {
  return (
    <div className={cn("flex h-full w-full flex-col overflow-hidden rounded-2xl border border-black/5 bg-white text-[#1f2a24] shadow-[0_10px_30px_rgba(31,42,36,0.12)]", readOnly && "opacity-95")}>
      <div className="flex items-center gap-2 px-4 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-[#5b6b62]">
        <span className="text-primary [&_svg]:h-4 [&_svg]:w-4">{icon}</span>{title}
      </div>
      <div className="flex min-h-0 flex-1 flex-col px-4 pb-4">{children}</div>
    </div>
  );
}

function TimerWidget({ state, onState, readOnly }: { state: TimerState; onState: OnState; readOnly?: boolean }) {
  const { t } = useLanguage();
  const [now, setNow] = useState(() => Date.now());
  const running = state.startedAt !== null;
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [running]);
  const current = running ? now : Date.now();
  const done = timerFinished(state, current);
  // A countdown that reached zero stops itself (saved once).
  useEffect(() => { if (running && done) onState(timerPause(state, Date.now())); }, [running, done, state, onState]);
  const minutes = Math.round(state.durationMs / 60_000);
  return (
    <Card icon={<Timer />} title={t("whiteboard.widgets.timer")} readOnly={readOnly}>
      <div className={cn("flex flex-1 items-center justify-center font-display text-5xl font-bold tabular-nums tracking-tight", done && "animate-pulse text-rose-600")}
        role="timer" aria-live="off">{formatClock(timerDisplayMs(state, current))}</div>
      {done && <p className="-mt-1 mb-2 text-center text-sm font-semibold text-rose-600" role="status">{t("whiteboard.widgets.timeUp")}</p>}
      {!readOnly && <div className="flex items-center justify-center gap-2">
        <button {...control} type="button" className={cn(btn, "h-9 w-9 bg-[#f1f4f2] px-0 hover:bg-[#e5ebe7]")} disabled={running || minutes <= 1}
          aria-label={t("whiteboard.widgets.lessTime")} onClick={() => onState(timerSetDuration(state, minutes - 1))}><Minus className="h-4 w-4" /></button>
        <button {...control} type="button" className={cn(btn, "h-9 min-w-[6.5rem] bg-primary text-primary-foreground hover:bg-primary/90")}
          disabled={done} onClick={() => onState(running ? timerPause(state, Date.now()) : timerStart(state, Date.now()))}>
          {running ? <><Pause className="h-4 w-4" />{t("whiteboard.widgets.pause")}</> : <><Play className="h-4 w-4" />{t("whiteboard.widgets.start")}</>}
        </button>
        <button {...control} type="button" className={cn(btn, "h-9 w-9 bg-[#f1f4f2] px-0 hover:bg-[#e5ebe7]")} disabled={running || minutes >= 180}
          aria-label={t("whiteboard.widgets.moreTime")} onClick={() => onState(timerSetDuration(state, minutes + 1))}><Plus className="h-4 w-4" /></button>
        <button {...control} type="button" className={cn(btn, "h-9 w-9 bg-[#f1f4f2] px-0 hover:bg-[#e5ebe7]")}
          aria-label={t("whiteboard.widgets.reset")} title={t("whiteboard.widgets.reset")} onClick={() => onState(timerReset(state))}><RotateCcw className="h-4 w-4" /></button>
      </div>}
    </Card>
  );
}

function Die({ value, rolling }: { value: number; rolling: boolean }) {
  const pips = DICE_PIPS[value] ?? [];
  return (
    <div className={cn("grid h-16 w-16 grid-cols-3 grid-rows-3 gap-1 rounded-2xl border-2 border-[#1f2a24]/15 bg-white p-2.5 shadow-sm", rolling && "animate-spin [animation-duration:0.5s]")}
      role="img" aria-label={String(value)}>
      {Array.from({ length: 9 }, (_, i) => <span key={i} className={cn("rounded-full", pips.includes(i) ? "bg-[#1f2a24]" : "bg-transparent")} />)}
    </div>
  );
}

function DiceWidget({ state, onState, readOnly }: { state: DiceState; onState: OnState; readOnly?: boolean }) {
  const { t } = useLanguage();
  const [rolling, setRolling] = useState(false);
  const total = state.values.reduce((sum, v) => sum + v, 0);
  const roll = () => {
    setRolling(true);
    window.setTimeout(() => { setRolling(false); onState(rollDice(state, Math.random, Date.now())); }, 500);
  };
  return (
    <Card icon={<Dices />} title={t("whiteboard.widgets.dice")} readOnly={readOnly}>
      <div className="flex flex-1 items-center justify-center gap-3" aria-live="polite">
        {state.values.map((value, i) => <Die key={i} value={value} rolling={rolling} />)}
      </div>
      {state.count > 1 && state.rolledAt && !rolling && <p className="mb-2 text-center text-sm text-[#5b6b62]">{t("whiteboard.widgets.total").replace("{n}", String(total))}</p>}
      {!readOnly && <div className="flex items-center justify-center gap-2">
        <div className="flex rounded-xl bg-[#f1f4f2] p-0.5" role="group" aria-label={t("whiteboard.widgets.diceCount")}>
          {[1, 2, 3].map((n) => (
            <button key={n} {...control} type="button" aria-pressed={state.count === n} onClick={() => onState(setDiceCount(state, n))}
              className={cn("h-8 w-8 rounded-lg text-sm font-semibold", state.count === n ? "bg-white shadow-sm" : "text-[#5b6b62]")}>{n}</button>
          ))}
        </div>
        <button {...control} type="button" disabled={rolling} onClick={roll} className={cn(btn, "h-9 bg-primary text-primary-foreground hover:bg-primary/90")}>
          <Dices className="h-4 w-4" />{t("whiteboard.widgets.roll")}
        </button>
      </div>}
    </Card>
  );
}

function PickerWidget({ state, onState, readOnly }: { state: PickerState; onState: OnState; readOnly?: boolean }) {
  const { t, lang } = useLanguage();
  const { user } = useAuth();
  // Real data: the teacher's own active students (same cache as Alunos). A custom list is the fallback.
  const students = useStudentsQuery(state.useStudents ? user?.id : undefined, lang === "en" ? "en" : "pt");
  const studentNames = useMemo(() => (students.students ?? [])
    .filter((s) => s.status === "Active" && s.type !== "Group").map((s) => s.name).filter(Boolean), [students.students]);
  const pool = state.useStudents ? studentNames : state.names;
  const [shuffling, setShuffling] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(state.names.join("\n"));
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current) window.clearInterval(timer.current); }, []);
  const draw = () => {
    if (pool.length === 0) return;
    let ticks = 0;
    timer.current = window.setInterval(() => {
      setShuffling(pool[Math.floor(Math.random() * pool.length)]);
      if (++ticks >= 10) {
        window.clearInterval(timer.current!);
        timer.current = null;
        setShuffling(null);
        onState(drawName(state, pool, Math.random));
      }
    }, 70);
  };
  const shown = shuffling ?? state.current;
  const drawnCount = state.picked.filter((name) => pool.includes(name)).length;
  return (
    <Card icon={<UserRound />} title={t("whiteboard.widgets.picker")} readOnly={readOnly}>
      {editing ? (
        <div className="flex flex-1 flex-col gap-2">
          <textarea {...control} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={t("whiteboard.widgets.namesPlaceholder")}
            aria-label={t("whiteboard.widgets.namesLabel")} className="min-h-0 flex-1 resize-none rounded-xl border border-black/10 p-2 text-sm outline-none focus:ring-2 focus:ring-primary/40" />
          <div className="flex justify-end gap-2">
            <button {...control} type="button" className={cn(btn, "h-8 hover:bg-[#f1f4f2]")} onClick={() => setEditing(false)}>{t("whiteboard.cancel")}</button>
            <button {...control} type="button" className={cn(btn, "h-8 bg-primary text-primary-foreground")}
              onClick={() => { onState({ ...state, useStudents: false, names: parseNames(draft), picked: [], current: null }); setEditing(false); }}>{t("whiteboard.save")}</button>
          </div>
        </div>
      ) : <>
        <div className="flex flex-1 flex-col items-center justify-center text-center" aria-live="polite">
          {shown ? <span className={cn("font-display text-3xl font-bold leading-tight", shuffling && "text-[#5b6b62]")}>{shown}</span>
            : <span className="text-sm text-[#5b6b62]">{pool.length === 0
              ? t(state.useStudents ? (students.isLoading ? "whiteboard.widgets.loadingStudents" : "whiteboard.widgets.noStudents") : "whiteboard.widgets.noNames")
              : t("whiteboard.widgets.pickHint")}</span>}
          {pool.length > 0 && <span className="mt-1 text-xs text-[#5b6b62]">{t("whiteboard.widgets.drawn").replace("{n}", String(drawnCount)).replace("{total}", String(pool.length))}</span>}
        </div>
        {!readOnly && <div className="flex flex-wrap items-center justify-center gap-2">
          <button {...control} type="button" disabled={pool.length === 0 || Boolean(shuffling)} onClick={draw} className={cn(btn, "h-9 bg-primary text-primary-foreground hover:bg-primary/90")}>
            <Shuffle className="h-4 w-4" />{t("whiteboard.widgets.pick")}
          </button>
          <button {...control} type="button" className={cn(btn, "h-9 w-9 bg-[#f1f4f2] px-0")} aria-label={t("whiteboard.widgets.reset")} title={t("whiteboard.widgets.reset")}
            onClick={() => onState(resetDraw(state))}><RotateCcw className="h-4 w-4" /></button>
          <button {...control} type="button" className={cn(btn, "h-9 bg-[#f1f4f2] text-xs")}
            onClick={() => state.useStudents ? (setDraft(state.names.join("\n")), setEditing(true)) : onState({ ...state, useStudents: true, picked: [], current: null })}>
            {t(state.useStudents ? "whiteboard.widgets.customList" : "whiteboard.widgets.useStudents")}
          </button>
        </div>}
      </>}
    </Card>
  );
}

function ScoreWidget({ state, onState, readOnly }: { state: ScoreState; onState: OnState; readOnly?: boolean }) {
  const { t } = useLanguage();
  return (
    <Card icon={<Trophy />} title={t("whiteboard.widgets.score")} readOnly={readOnly}>
      <div className="flex flex-1 items-stretch gap-2">
        {state.teams.map((team, i) => (
          <div key={i} className="flex min-w-0 flex-1 flex-col items-center justify-between rounded-xl p-2" style={{ backgroundColor: `${team.color}14` }}>
            <div className="flex w-full items-center gap-1">
              <input {...control} value={team.name} readOnly={readOnly} aria-label={t("whiteboard.widgets.teamName")}
                onChange={(e) => onState(renameTeam(state, i, e.target.value))}
                className="min-w-0 flex-1 bg-transparent text-center text-xs font-semibold outline-none" style={{ color: team.color }} />
              {!readOnly && state.teams.length > 1 && <button {...control} type="button" aria-label={t("whiteboard.widgets.removeTeam")}
                className="rounded p-0.5 text-[#5b6b62] hover:bg-black/5" onClick={() => onState(removeTeam(state, i))}><X className="h-3 w-3" /></button>}
            </div>
            <span className="font-display text-4xl font-bold tabular-nums" aria-live="polite">{team.score}</span>
            {!readOnly && <div className="flex gap-1">
              <button {...control} type="button" aria-label={`${t("whiteboard.widgets.minusPoint")} ${team.name}`} onClick={() => onState(changeScore(state, i, -1))}
                className={cn(btn, "h-8 w-8 bg-white px-0 shadow-sm")}><Minus className="h-4 w-4" /></button>
              <button {...control} type="button" aria-label={`${t("whiteboard.widgets.plusPoint")} ${team.name}`} onClick={() => onState(changeScore(state, i, 1))}
                className={cn(btn, "h-8 w-8 px-0 text-white shadow-sm")} style={{ backgroundColor: team.color }}><Plus className="h-4 w-4" /></button>
            </div>}
          </div>
        ))}
      </div>
      {!readOnly && <div className="mt-2 flex justify-center gap-2">
        {state.teams.length < 4 && <button {...control} type="button" className={cn(btn, "h-8 bg-[#f1f4f2] text-xs")}
          onClick={() => onState(addTeam(state, `${t("whiteboard.widgets.team")} ${state.teams.length + 1}`))}><Plus className="h-3.5 w-3.5" />{t("whiteboard.widgets.addTeam")}</button>}
        <button {...control} type="button" className={cn(btn, "h-8 bg-[#f1f4f2] text-xs")} onClick={() => onState(resetScores(state))}>
          <RotateCcw className="h-3.5 w-3.5" />{t("whiteboard.widgets.reset")}</button>
      </div>}
    </Card>
  );
}

export function BoardWidget({ data, onState, readOnly }: { data: WidgetData; onState: OnState; readOnly?: boolean }) {
  switch (data.widget) {
    case "timer": return <TimerWidget state={data.state as TimerState} onState={onState} readOnly={readOnly} />;
    case "dice": return <DiceWidget state={data.state as DiceState} onState={onState} readOnly={readOnly} />;
    case "picker": return <PickerWidget state={data.state as PickerState} onState={onState} readOnly={readOnly} />;
    case "score": return <ScoreWidget state={data.state as ScoreState} onState={onState} readOnly={readOnly} />;
  }
}

/** Light confetti burst over the board (shorter and sparser with reduced motion). */
export function ConfettiBurst({ trigger }: { trigger: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!trigger) return;
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const { width, height } = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr; canvas.height = height * dpr;
    ctx.scale(dpr, dpr);
    const colors = ["#2f6b4f", "#86c06c", "#fbbf24", "#f472b6", "#60a5fa", "#a78bfa", "#fb923c"];
    const count = reduced ? 50 : 170;
    const parts = Array.from({ length: count }, () => ({
      x: width / 2 + (Math.random() - 0.5) * width * 0.3, y: height * 0.35,
      vx: (Math.random() - 0.5) * 14, vy: -Math.random() * 13 - 4,
      size: 5 + Math.random() * 6, rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.3,
      color: colors[Math.floor(Math.random() * colors.length)],
    }));
    const duration = reduced ? 1200 : 2800;
    const start = performance.now();
    let frame = 0;
    const tick = (time: number) => {
      const age = time - start;
      ctx.clearRect(0, 0, width, height);
      for (const p of parts) {
        p.vy += 0.35; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.rot += p.vr;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - age / duration);
        ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
        ctx.restore();
      }
      if (age < duration) frame = requestAnimationFrame(tick); else ctx.clearRect(0, 0, width, height);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [trigger]);
  return <canvas ref={ref} aria-hidden="true" data-testid="board-confetti" className="pointer-events-none absolute inset-0 z-40 h-full w-full" />;
}
