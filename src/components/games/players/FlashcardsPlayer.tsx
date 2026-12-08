import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Check, RotateCcw, Shuffle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { shuffle } from "@/lib/games/random";
import { cn } from "@/lib/utils";
import { EmptyGame, ResultCard, useGamesText, type PlayerProps } from "../shared";

/** Flip by click/tap/Space; arrows navigate; mark learned or review later. */
export function FlashcardsPlayer({ data, onRestart }: PlayerProps<"flashcards">) {
  const { g, gf } = useGamesText();
  const [deck, setDeck] = useState(() => data.cards.slice());
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [learned, setLearned] = useState<Set<string>>(new Set());
  const [finished, setFinished] = useState(false);

  const go = (delta: number) => {
    setFlipped(false);
    setIndex((i) => Math.min(Math.max(i + delta, 0), deck.length - 1));
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input, textarea, [contenteditable]")) return;
      if (e.key === "ArrowRight") go(1);
      if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  if (!data.cards.length) return <EmptyGame />;
  const pending = data.cards.filter((c) => !learned.has(c.id));
  if (finished)
    return (
      <ResultCard onRestart={onRestart}>
        <p className="font-semibold text-[#163020]">
          {gf("play.learnedCount", { n: learned.size })}
        </p>
        {pending.length ? (
          <Button
            variant="outline"
            className="rounded-full"
            onClick={() => (setDeck(pending), setIndex(0), setFlipped(false), setFinished(false))}
          >
            {g("play.reviewPending")}
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">{g("play.allLearned")}</p>
        )}
      </ResultCard>
    );
  const card = deck[index];
  const mark = (ok: boolean) => {
    setLearned((s) => {
      const n = new Set(s);
      if (ok) n.add(card.id);
      else n.delete(card.id);
      return n;
    });
    if (index === deck.length - 1) setFinished(true);
    else go(1);
  };

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <div className="flex items-center justify-between text-sm font-semibold text-muted-foreground">
        <span>{gf("play.cardOf", { n: index + 1, total: deck.length })}</span>
        <span>{gf("play.learnedCount", { n: learned.size })}</span>
      </div>
      <button
        type="button"
        onClick={() => setFlipped((f) => !f)}
        aria-label={g("play.flip")}
        className="group block w-full [perspective:1200px] focus-visible:outline-none"
      >
        <div
          className={cn(
            "relative h-64 w-full rounded-3xl transition-transform duration-500 [transform-style:preserve-3d] motion-reduce:transition-none sm:h-72",
            flipped && "[transform:rotateY(180deg)]",
          )}
        >
          <div className="absolute inset-0 flex items-center justify-center rounded-3xl border-2 border-primary/30 bg-card p-6 text-center font-outfit text-2xl font-extrabold shadow-sm [backface-visibility:hidden] group-focus-visible:ring-4 group-focus-visible:ring-primary/30 sm:text-3xl">
            {card.front}
          </div>
          <div className="absolute inset-0 flex items-center justify-center rounded-3xl border-2 border-[#163020]/20 bg-[#163020] p-6 text-center font-outfit text-2xl font-bold text-white [backface-visibility:hidden] [transform:rotateY(180deg)] sm:text-3xl">
            {card.back}
          </div>
        </div>
      </button>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button
          variant="outline"
          size="icon"
          className="rounded-full"
          onClick={() => go(-1)}
          disabled={index === 0}
          aria-label={g("play.prev")}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
        </Button>
        <Button variant="outline" className="rounded-full" onClick={() => mark(false)}>
          <RotateCcw className="mr-1.5 h-4 w-4" aria-hidden />
          {g("play.review")}
        </Button>
        <Button className="rounded-full" onClick={() => mark(true)}>
          <Check className="mr-1.5 h-4 w-4" aria-hidden />
          {g("play.learned")}
        </Button>
        <Button
          variant="outline"
          size="icon"
          className="rounded-full"
          onClick={() => go(1)}
          disabled={index === deck.length - 1}
          aria-label={g("play.next")}
        >
          <ArrowRight className="h-4 w-4" aria-hidden />
        </Button>
      </div>
      <div className="text-center">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => (setDeck((d) => shuffle(d)), setIndex(0), setFlipped(false))}
        >
          <Shuffle className="mr-1.5 h-4 w-4" aria-hidden />
          {g("play.shuffle")}
        </Button>
      </div>
    </div>
  );
}
