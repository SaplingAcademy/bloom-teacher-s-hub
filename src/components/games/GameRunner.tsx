import { useEffect, useState, type ComponentType } from "react";
import { Eye } from "lucide-react";
import { KIND_META } from "@/lib/games/catalog";
import type { Checker, GameKind, PlayableGame } from "@/lib/games/types";
import { cn } from "@/lib/utils";
import { useGamesText, type PlayerProps } from "./shared";
import { AnagramPlayer } from "./players/AnagramPlayer";
import { ClozePlayer } from "./players/ClozePlayer";
import { CrosswordPlayer } from "./players/CrosswordPlayer";
import { FlashcardsPlayer } from "./players/FlashcardsPlayer";
import { GroupsPlayer } from "./players/GroupsPlayer";
import { MatchingPlayer } from "./players/MatchingPlayer";
import { MemoryPlayer } from "./players/MemoryPlayer";
import { QuizPlayer } from "./players/QuizPlayer";
import { TrueFalsePlayer } from "./players/TrueFalsePlayer";
import { WheelPlayer } from "./players/WheelPlayer";
import { WordOrderPlayer } from "./players/WordOrderPlayer";
import { WordsearchPlayer } from "./players/WordsearchPlayer";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const PLAYERS: Record<GameKind, ComponentType<PlayerProps<any>>> = {
  crossword: CrosswordPlayer,
  wordsearch: WordsearchPlayer,
  matching: MatchingPlayer,
  memory: MemoryPlayer,
  quiz: QuizPlayer,
  flashcards: FlashcardsPlayer,
  wheel: WheelPlayer,
  anagram: AnagramPlayer,
  word_order: WordOrderPlayer,
  cloze: ClozePlayer,
  groups: GroupsPlayer,
  true_false: TrueFalsePlayer,
};

/**
 * Plays any game from its public projection. `check` is the server RPC for shared links or the
 * local checker for teacher previews; players never see the stored answer keys.
 */
export function GameRunner({
  game,
  check,
  preview = false,
  className,
  onRestart,
}: {
  game: PlayableGame;
  check: Checker;
  preview?: boolean;
  className?: string;
  /** Called before a new round starts (shared links open a new play). */
  onRestart?: () => void;
}) {
  const { g } = useGamesText();
  const [round, setRound] = useState(0);
  // Players shuffle on mount, so they only render in the browser (never during SSR → no hydration mismatch).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const Player = PLAYERS[game.kind];
  const meta = KIND_META[game.kind];
  const Icon = meta.icon;
  return (
    <section className={cn("space-y-5", className)} aria-labelledby="game-title">
      <header className="flex flex-col items-center gap-2 text-center">
        <span className={cn("flex h-12 w-12 items-center justify-center rounded-2xl", meta.tone)}>
          <Icon className="h-6 w-6" aria-hidden />
        </span>
        <h2
          id="game-title"
          className="font-outfit text-2xl font-extrabold tracking-tight text-[#163020] sm:text-3xl"
        >
          {game.title}
        </h2>
        {game.description ? (
          <p className="max-w-xl text-sm text-muted-foreground sm:text-base">{game.description}</p>
        ) : null}
        {preview && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800">
            <Eye className="h-3.5 w-3.5" aria-hidden />
            {g("play.previewBadge")}
          </span>
        )}
      </header>
      {mounted && (
        <Player
          key={round}
          data={game.data}
          settings={game.settings}
          check={check}
          onRestart={() => (onRestart?.(), setRound((r) => r + 1))}
        />
      )}
    </section>
  );
}
