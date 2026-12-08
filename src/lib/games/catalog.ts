/** Gallery metadata and empty drafts per game kind (texts live in i18n under interactiveGames.kinds). */
import {
  ArrowDownUp,
  BookOpenCheck,
  Brain,
  CircleDot,
  Grid3x3,
  Layers,
  ListChecks,
  type LucideIcon,
  PanelsTopLeft,
  Puzzle,
  Search,
  Shuffle,
  ThumbsUp,
} from "lucide-react";
import { newItemId } from "./random";
import type { GameContent, GameDraft, GameKind, GameSettings } from "./types";

export interface KindMeta {
  kind: GameKind;
  icon: LucideIcon;
  /** Tailwind classes for the card illustration (Bloom palette accents). */
  tone: string;
}

export const KIND_META: Record<GameKind, KindMeta> = {
  crossword: { kind: "crossword", icon: Grid3x3, tone: "bg-[#E8F0E3] text-[#2F4114]" },
  wordsearch: { kind: "wordsearch", icon: Search, tone: "bg-[#F4EBE1] text-[#7A4B1E]" },
  matching: { kind: "matching", icon: Puzzle, tone: "bg-[#E6EEF6] text-[#24476B]" },
  quiz: { kind: "quiz", icon: ListChecks, tone: "bg-[#EFE7F5] text-[#553173]" },
  flashcards: { kind: "flashcards", icon: Layers, tone: "bg-[#FDF0D8] text-[#7A5410]" },
  wheel: { kind: "wheel", icon: CircleDot, tone: "bg-[#FBE5E1] text-[#8A2E22]" },
  anagram: { kind: "anagram", icon: Shuffle, tone: "bg-[#E2F2EF] text-[#1D5C52]" },
  word_order: { kind: "word_order", icon: ArrowDownUp, tone: "bg-[#EAF0DC] text-[#45581A]" },
  cloze: { kind: "cloze", icon: BookOpenCheck, tone: "bg-[#E9ECF5] text-[#2E3A66]" },
  groups: { kind: "groups", icon: PanelsTopLeft, tone: "bg-[#F6E9DF] text-[#6B3B1E]" },
  memory: { kind: "memory", icon: Brain, tone: "bg-[#E7F1F7] text-[#1F5270]" },
  true_false: { kind: "true_false", icon: ThumbsUp, tone: "bg-[#EEF5E6] text-[#36561C]" },
};

export const defaultSettings = (kind: GameKind): GameSettings => ({
  reveal_answers: true,
  ...(kind === "wordsearch" ? { diagonal: true, reverse: false, size: 0 } : {}),
  ...(kind === "wheel" ? { remove_after_spin: false } : {}),
});

export function emptyContent(kind: GameKind): GameContent {
  const id = newItemId;
  switch (kind) {
    case "crossword":
      return {
        entries: [
          { id: id(), answer: "", clue: "" },
          { id: id(), answer: "", clue: "" },
        ],
        layout: null,
      };
    case "wordsearch":
      return {
        words: [
          { id: id(), text: "" },
          { id: id(), text: "" },
        ],
        layout: null,
      };
    case "matching":
    case "memory":
      return {
        pairs: [
          { id: id(), term: "", match: "" },
          { id: id(), term: "", match: "" },
        ],
      };
    case "quiz":
      return { questions: [{ id: id(), prompt: "", options: ["", "", "", ""], correct: 0 }] };
    case "flashcards":
      return { cards: [{ id: id(), front: "", back: "" }] };
    case "wheel":
      return {
        items: [
          { id: id(), text: "" },
          { id: id(), text: "" },
        ],
      };
    case "anagram":
      return { words: [{ id: id(), word: "", hint: "" }] };
    case "word_order":
      return { sentences: [{ id: id(), text: "", hint: "" }] };
    case "cloze":
      return { sentences: [{ id: id(), text: "" }] };
    case "groups": {
      const a = id();
      const b = id();
      return {
        groups: [
          { id: a, name: "" },
          { id: b, name: "" },
        ],
        items: [
          { id: id(), text: "", group: a },
          { id: id(), text: "", group: b },
        ],
      };
    }
    case "true_false":
      return { statements: [{ id: id(), text: "", value: true }] };
  }
}

export const emptyDraft = (kind: GameKind): GameDraft => ({
  kind,
  title: "",
  description: "",
  content: emptyContent(kind),
  settings: defaultSettings(kind),
});
