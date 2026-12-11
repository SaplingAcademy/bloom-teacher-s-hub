import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, RotateCcw, Trophy, Volume2, VolumeX, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type {
  AttemptResult,
  Card,
  GameEngine,
  GamePayload,
  GameType,
  ItemsPayload,
  MatchingPayload,
  MemoryPayload,
  QuizRound,
  TrueFalseRound,
  UnscrambleRound,
  WordOrderRound,
} from "@/lib/student-portal/games";
import { ecoErrorKey } from "@/lib/student-portal/ecosystem";
import { usePortalText } from "../use-student-portal";

const SOUND_KEY = "bloom-games-sound";
/** Preferência visual do aparelho (não é dado pessoal); falhas de armazenamento são ignoradas. */
function readSound() {
  try {
    return globalThis.localStorage?.getItem(SOUND_KEY) === "on";
  } catch {
    return false;
  }
}
function writeSound(on: boolean) {
  try {
    globalThis.localStorage?.setItem(SOUND_KEY, on ? "on" : "off");
  } catch {
    /* ignora */
  }
}
let audioCtx: AudioContext | null = null;
function beep(ok: boolean) {
  try {
    const Ctx =
      globalThis.AudioContext ??
      (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audioCtx ??= new Ctx();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.frequency.value = ok ? 660 : 220;
    gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.25);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.26);
  } catch {
    /* som é opcional */
  }
}

export interface GameProgress {
  correct: number;
  errors: number;
  answered: Record<string, boolean> | null;
  matched: string[] | null;
}

interface PlayerProps {
  type: GameType;
  payload: GamePayload;
  total: number;
  engine: GameEngine;
  initial?: GameProgress;
  onFinished?: (result: AttemptResult) => void;
  onRetry?: () => void;
  canRetry?: boolean;
}

/**
 * Jogador comum aos seis formatos. A correção vem do motor (servidor para o aluno, local na
 * pré-visualização do professor): o componente nunca conhece o gabarito.
 */
export function GamePlayer({
  type,
  payload,
  total,
  engine,
  initial,
  onFinished,
  onRetry,
  canRetry,
}: PlayerProps) {
  const { t, tf } = usePortalText();
  const [sound, setSound] = useState(readSound);
  const [correct, setCorrect] = useState(initial?.correct ?? 0);
  const [errors, setErrors] = useState(initial?.errors ?? 0);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AttemptResult | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [live, setLive] = useState("");

  const send = useCallback(
    async (itemId: string | null, response: Parameters<GameEngine["answer"]>[1]) => {
      setBusy(true);
      setFailure(null);
      try {
        const fb = await engine.answer(itemId, response);
        if (fb.correct) setCorrect((n) => n + 1);
        else setErrors((n) => n + 1);
        if (sound) beep(fb.correct);
        setLive(t(fb.correct ? "studentEco.game.correct" : "studentEco.game.wrong"));
        if (fb.done) setDone(true);
        return fb;
      } catch (e) {
        setFailure(e instanceof Error ? e.message : "generic");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [engine, sound, t],
  );

  const finish = async () => {
    setBusy(true);
    try {
      const r = await engine.finish();
      setResult(r);
      onFinished?.(r);
    } catch (e) {
      setFailure(e instanceof Error ? e.message : "generic");
    } finally {
      setBusy(false);
    }
  };

  if (result) return <GameResult result={result} onRetry={onRetry} canRetry={canRetry} />;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex gap-2 text-sm" aria-live="polite">
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-3 py-1 font-semibold text-emerald-800">
            <Check className="h-4 w-4" aria-hidden /> {correct}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-3 py-1 font-semibold text-rose-800">
            <X className="h-4 w-4" aria-hidden /> {errors}
          </span>
          <span className="sr-only">{live}</span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="rounded-full"
          aria-pressed={sound}
          onClick={() => {
            writeSound(!sound);
            setSound(!sound);
          }}
        >
          {sound ? (
            <Volume2 className="h-4 w-4" aria-hidden />
          ) : (
            <VolumeX className="h-4 w-4" aria-hidden />
          )}
          <span className="ml-1.5 text-xs">
            {t(sound ? "studentEco.game.soundOn" : "studentEco.game.soundOff")}
          </span>
        </Button>
      </div>

      {type === "memory" && (
        <MemoryBoard
          payload={payload as MemoryPayload}
          initialMatched={initial?.matched ?? []}
          send={send}
          busy={busy}
        />
      )}
      {type === "matching" && (
        <MatchingBoard
          payload={payload as MatchingPayload}
          initialMatched={initial?.matched ?? []}
          send={send}
          busy={busy}
        />
      )}
      {(type === "quiz" ||
        type === "unscramble" ||
        type === "word_order" ||
        type === "true_false") && (
        <RoundsBoard
          type={type}
          rounds={(payload as ItemsPayload).items}
          answered={initial?.answered ?? {}}
          send={send}
          busy={busy}
          onAllAnswered={() => setDone(true)}
        />
      )}

      {failure && (
        <p className="text-sm font-medium text-rose-700" role="alert">
          {t(`studentEco.errors.${ecoErrorKey(failure)}`)}
        </p>
      )}

      {done && (
        <div className="flex flex-col items-center gap-3 rounded-3xl bg-[#DDEBD9] p-5 text-center motion-safe:animate-in motion-safe:fade-in">
          <p className="font-outfit text-lg font-bold text-[#163020]">
            {t("studentEco.game.allDone")}
          </p>
          <Button className="h-12 rounded-full px-8 text-base" disabled={busy} onClick={finish}>
            {t("studentEco.game.seeResult")}
          </Button>
        </div>
      )}
      {!done && (
        <div className="flex justify-end">
          <Button variant="outline" className="rounded-full" disabled={busy} onClick={finish}>
            {t("studentEco.game.finishNow")}
          </Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {tf("studentEco.game.itemsCount", { count: total })}
      </p>
    </div>
  );
}

type Send = (
  itemId: string | null,
  response: Parameters<GameEngine["answer"]>[1],
) => Promise<{ correct: boolean; done: boolean } | null>;

function CardFace({ card }: { card: Card }) {
  return card.image_url ? (
    <img
      src={card.image_url}
      alt={card.text ?? ""}
      className="max-h-20 max-w-full rounded-lg object-contain"
      loading="lazy"
      referrerPolicy="no-referrer"
    />
  ) : (
    <span className="break-words">{card.text}</span>
  );
}

function MemoryBoard({
  payload,
  initialMatched,
  send,
  busy,
}: {
  payload: MemoryPayload;
  initialMatched: string[];
  send: Send;
  busy: boolean;
}) {
  const { t } = usePortalText();
  const [matched, setMatched] = useState<Set<string>>(() => new Set(initialMatched));
  const [open, setOpen] = useState<string[]>([]);
  const [wrong, setWrong] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const flip = async (id: string) => {
    if (busy || wrong || matched.has(id) || open.includes(id)) return;
    const next = [...open, id];
    setOpen(next);
    if (next.length < 2) return;
    const fb = await send(null, { a: next[0], b: next[1] });
    if (fb?.correct) {
      setMatched((m) => new Set([...m, ...next]));
      setOpen([]);
    } else {
      setWrong(true);
      timer.current = setTimeout(() => {
        setOpen([]);
        setWrong(false);
      }, 900);
    }
  };
  return (
    <div
      className="grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-3"
      role="grid"
      aria-label={t("studentEco.game.types.memory")}
    >
      {payload.cards.map((card, i) => {
        const shown = matched.has(card.id) || open.includes(card.id);
        return (
          <button
            key={card.id}
            type="button"
            onClick={() => void flip(card.id)}
            aria-label={
              shown
                ? (card.text ?? t("studentEco.game.image"))
                : `${t("studentEco.game.card")} ${i + 1}`
            }
            aria-pressed={shown}
            disabled={matched.has(card.id)}
            className={cn(
              "flex min-h-[5.25rem] items-center justify-center rounded-2xl border-2 p-2 text-center text-sm font-semibold transition-all duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2F6B4F] sm:min-h-[6.5rem] sm:text-base",
              matched.has(card.id)
                ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                : shown
                  ? wrong && open.includes(card.id)
                    ? "border-rose-300 bg-rose-50 text-rose-900"
                    : "border-[#2F6B4F] bg-white text-[#163020]"
                  : "border-transparent bg-[#163020] text-[#F4EBE1] hover:bg-[#21452f]",
            )}
          >
            {shown ? (
              <CardFace card={card} />
            ) : (
              <span aria-hidden className="font-outfit text-xl">
                B
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function MatchingBoard({
  payload,
  initialMatched,
  send,
  busy,
}: {
  payload: MatchingPayload;
  initialMatched: string[];
  send: Send;
  busy: boolean;
}) {
  const { t } = usePortalText();
  const [matched, setMatched] = useState<Set<string>>(() => new Set(initialMatched));
  const [left, setLeft] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const pick = async (rightId: string) => {
    if (!left || busy || matched.has(rightId)) return;
    const fb = await send(null, { a: left, b: rightId });
    if (fb?.correct) setMatched((m) => new Set([...m, left, rightId]));
    else {
      setFlash(rightId);
      setTimeout(() => setFlash(null), 700);
    }
    setLeft(null);
  };
  const tile = (active: boolean, isMatched: boolean, wrong: boolean) =>
    cn(
      "flex min-h-[3.5rem] w-full items-center justify-center rounded-2xl border-2 px-3 py-2 text-center text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2F6B4F] sm:text-base",
      isMatched
        ? "border-emerald-300 bg-emerald-50 text-emerald-900 opacity-70"
        : wrong
          ? "border-rose-300 bg-rose-50"
          : active
            ? "border-[#2F6B4F] bg-[#DDEBD9]"
            : "border-[#163020]/10 bg-white hover:border-[#2F6B4F]/50",
    );
  return (
    <div>
      <p className="mb-3 text-sm text-muted-foreground">{t("studentEco.game.matchingHint")}</p>
      <div className="grid grid-cols-2 gap-3">
        <ul className="space-y-2">
          {payload.left.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                disabled={matched.has(c.id)}
                aria-pressed={left === c.id}
                onClick={() => setLeft(c.id)}
                className={tile(left === c.id, matched.has(c.id), false)}
              >
                <CardFace card={c} />
              </button>
            </li>
          ))}
        </ul>
        <ul className="space-y-2">
          {payload.right.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                disabled={matched.has(c.id) || !left}
                onClick={() => void pick(c.id)}
                className={tile(false, matched.has(c.id), flash === c.id)}
              >
                <CardFace card={c} />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function RoundsBoard({
  type,
  rounds,
  answered,
  send,
  busy,
  onAllAnswered,
}: {
  type: "quiz" | "unscramble" | "word_order" | "true_false";
  rounds: ItemsPayload["items"];
  answered: Record<string, boolean>;
  send: Send;
  busy: boolean;
  onAllAnswered: () => void;
}) {
  const { t, tf } = usePortalText();
  const pending = useMemo(() => rounds.filter((r) => !(r.id in answered)), [rounds, answered]);
  const [index, setIndex] = useState(0);
  const [feedback, setFeedback] = useState<boolean | null>(null);
  const [choice, setChoice] = useState<number | boolean | null>(null);
  const [built, setBuilt] = useState<number[]>([]);
  const round = pending[index];
  const position = rounds.length - pending.length + index + 1;

  useEffect(() => {
    if (pending.length === 0) onAllAnswered();
  }, [pending.length, onAllAnswered]);
  if (!round) return null;

  const submit = async (
    response: Parameters<GameEngine["answer"]>[1],
    picked: number | boolean | null = null,
  ) => {
    setChoice(picked);
    const fb = await send(round.id, response);
    if (fb) setFeedback(fb.correct);
  };
  const next = () => {
    setFeedback(null);
    setChoice(null);
    setBuilt([]);
    if (index + 1 >= pending.length) onAllAnswered();
    else setIndex(index + 1);
  };
  const locked = feedback !== null || busy;
  const big =
    "min-h-[3.5rem] rounded-2xl border-2 px-4 py-3 text-base font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2F6B4F]";
  const verdict = (picked: boolean) =>
    feedback === null || !picked
      ? "border-[#163020]/10 bg-white hover:border-[#2F6B4F]/60"
      : feedback
        ? "border-emerald-400 bg-emerald-50"
        : "border-rose-400 bg-rose-50";

  let body: React.ReactNode = null;
  if (type === "quiz") {
    const r = round as QuizRound;
    body = (
      <>
        <Prompt text={r.prompt} image={r.image_url} />
        <div className="grid gap-2 sm:grid-cols-2">
          {r.options.map((o, i) => (
            <button
              key={i}
              type="button"
              disabled={locked}
              onClick={() => void submit({ option: i }, i)}
              className={cn(big, "text-left", verdict(choice === i))}
            >
              <span className="mr-2 text-sm text-muted-foreground">
                {String.fromCharCode(65 + i)}
              </span>
              {o}
            </button>
          ))}
        </div>
      </>
    );
  } else if (type === "true_false") {
    const r = round as TrueFalseRound;
    body = (
      <>
        <Prompt text={r.text} />
        <div className="grid grid-cols-2 gap-3">
          {[true, false].map((v) => (
            <button
              key={String(v)}
              type="button"
              disabled={locked}
              onClick={() => void submit({ value: v }, v)}
              className={cn(big, "min-h-[4.5rem] text-lg", verdict(choice === v))}
            >
              {t(v ? "studentEco.game.true" : "studentEco.game.false")}
            </button>
          ))}
        </div>
      </>
    );
  } else {
    const tiles =
      type === "unscramble" ? (round as UnscrambleRound).letters : (round as WordOrderRound).tokens;
    const hint = (round as UnscrambleRound | WordOrderRound).hint;
    const image = type === "unscramble" ? (round as UnscrambleRound).image_url : null;
    const answerText = built.map((i) => tiles[i]).join(type === "unscramble" ? "" : " ");
    body = (
      <>
        {(hint || image) && (
          <Prompt text={hint ?? ""} image={image} label={t("studentEco.game.hint")} />
        )}
        <div
          className={cn(
            "flex min-h-[4rem] flex-wrap items-center gap-2 rounded-2xl border-2 border-dashed p-3",
            feedback === null
              ? "border-[#163020]/20"
              : feedback
                ? "border-emerald-400 bg-emerald-50"
                : "border-rose-400 bg-rose-50",
          )}
          aria-label={t("studentEco.game.yourAnswer")}
        >
          {built.length === 0 && (
            <span className="text-sm text-muted-foreground">{t("studentEco.game.tapTiles")}</span>
          )}
          {built.map((i, pos) => (
            <button
              key={`${i}-${pos}`}
              type="button"
              disabled={locked}
              onClick={() => setBuilt(built.filter((_, p) => p !== pos))}
              className="rounded-xl bg-[#163020] px-3 py-2 font-semibold text-[#F4EBE1]"
            >
              {tiles[i]}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {tiles.map((tile, i) => (
            <button
              key={i}
              type="button"
              disabled={locked || built.includes(i)}
              onClick={() => setBuilt([...built, i])}
              className="min-h-[3rem] min-w-[3rem] rounded-xl border-2 border-[#163020]/15 bg-white px-3 font-semibold transition-opacity hover:border-[#2F6B4F] disabled:opacity-30"
            >
              {tile}
            </button>
          ))}
        </div>
        {feedback === null && (
          <div className="flex gap-2">
            <Button
              variant="ghost"
              className="rounded-full"
              disabled={locked || built.length === 0}
              onClick={() => setBuilt([])}
            >
              <RotateCcw className="mr-1.5 h-4 w-4" aria-hidden />
              {t("studentEco.game.clear")}
            </Button>
            <Button
              className="h-11 rounded-full px-6"
              disabled={locked || built.length !== tiles.length}
              onClick={() =>
                void submit(type === "unscramble" ? { text: answerText } : { order: built })
              }
            >
              {t("studentEco.game.check")}
            </Button>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="space-y-4 rounded-3xl border border-[#163020]/10 bg-white p-4 sm:p-6">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {tf("studentEco.game.roundOf", { n: position, total: rounds.length })}
      </p>
      {body}
      {feedback !== null && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 motion-safe:animate-in motion-safe:fade-in"
          role="status"
        >
          <p className={cn("font-semibold", feedback ? "text-emerald-800" : "text-rose-800")}>
            {t(feedback ? "studentEco.game.correct" : "studentEco.game.wrong")}
          </p>
          <Button className="h-11 rounded-full px-6" onClick={next} autoFocus>
            {t("studentEco.game.next")}
          </Button>
        </div>
      )}
    </div>
  );
}

function Prompt({ text, image, label }: { text: string; image?: string | null; label?: string }) {
  return (
    <div className="space-y-2">
      {label && <p className="text-xs font-semibold text-muted-foreground">{label}</p>}
      {image && (
        <img
          src={image}
          alt=""
          className="max-h-40 rounded-2xl object-contain"
          loading="lazy"
          referrerPolicy="no-referrer"
        />
      )}
      {text && <p className="font-outfit text-xl font-bold text-[#163020] sm:text-2xl">{text}</p>}
    </div>
  );
}

export function GameResult({
  result,
  onRetry,
  canRetry,
}: {
  result: AttemptResult;
  onRetry?: () => void;
  canRetry?: boolean;
}) {
  const { t, tf } = usePortalText();
  const show = (v: unknown) =>
    typeof v === "boolean"
      ? t(v ? "studentEco.game.true" : "studentEco.game.false")
      : String(v ?? "");
  return (
    <div className="space-y-5">
      <div className="flex flex-col items-center gap-2 rounded-3xl bg-[#163020] p-6 text-center text-[#F4EBE1] motion-safe:animate-in motion-safe:zoom-in-95">
        <Trophy className="h-8 w-8" aria-hidden />
        <p className="font-outfit text-4xl font-extrabold">
          {Math.round(Number(result.score ?? 0))}%
        </p>
        <p className="text-sm text-[#F4EBE1]/80">
          {tf("studentEco.game.resultLine", {
            correct: result.correct,
            total: result.total,
            errors: result.errors,
          })}
        </p>
      </div>
      {result.review && result.review.length > 0 && (
        <div>
          <h3 className="mb-2 font-outfit text-base font-bold text-[#163020]">
            {t("studentEco.game.review")}
          </h3>
          <ul className="divide-y rounded-2xl border bg-white">
            {result.review.map((r, i) => (
              <li key={i} className="flex items-start gap-3 p-3 text-sm">
                {r.correct ? (
                  <Check
                    className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700"
                    aria-label={t("studentEco.game.correct")}
                  />
                ) : (
                  <X
                    className="mt-0.5 h-4 w-4 shrink-0 text-rose-700"
                    aria-label={t("studentEco.game.wrong")}
                  />
                )}
                <span className="min-w-0">
                  <span className="font-semibold">{show(r.prompt)}</span>
                  <span className="text-muted-foreground"> → {show(r.answer)}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {result.review === null && (
        <p className="text-sm text-muted-foreground">{t("studentEco.game.answersHidden")}</p>
      )}
      {onRetry && canRetry && (
        <Button className="h-12 w-full rounded-full text-base sm:w-auto sm:px-8" onClick={onRetry}>
          <RotateCcw className="mr-2 h-4 w-4" aria-hidden />
          {t("studentEco.game.retry")}
        </Button>
      )}
    </div>
  );
}
