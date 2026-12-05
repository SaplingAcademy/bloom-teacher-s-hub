import {
  Brain,
  CheckCircle2,
  CircleDashed,
  CircleSlash,
  Clock3,
  Gamepad2,
  ListOrdered,
  Puzzle,
  Shuffle,
  ToggleLeft,
  type LucideIcon,
} from "lucide-react";
import type { AttendanceView, LessonState } from "@/lib/student-portal/ecosystem";
import type { GameType } from "@/lib/student-portal/games";
import { cn } from "@/lib/utils";
import { usePortalText } from "../use-student-portal";

export const GAME_ICONS: Record<GameType, LucideIcon> = {
  memory: Brain,
  matching: Puzzle,
  quiz: Gamepad2,
  unscramble: Shuffle,
  word_order: ListOrdered,
  true_false: ToggleLeft,
};

const STATE_STYLE: Record<LessonState, { cls: string; icon: LucideIcon }> = {
  held: { cls: "bg-emerald-100 text-emerald-900", icon: CheckCircle2 },
  upcoming: { cls: "bg-sky-100 text-sky-900", icon: Clock3 },
  not_confirmed: { cls: "bg-[#F4EBE1] text-[#163020]", icon: CircleDashed },
  cancelled: { cls: "bg-muted text-muted-foreground", icon: CircleSlash },
};

/** Situação da aula: "realizada" só quando o professor confirmou na agenda. */
export function LessonStatePill({ state }: { state: LessonState }) {
  const { t } = usePortalText();
  const s = STATE_STYLE[state];
  const Icon = s.icon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold",
        s.cls,
      )}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {t(`studentEco.lessonState.${state}`)}
    </span>
  );
}

const ATT_STYLE: Record<string, string> = {
  present: "text-emerald-800",
  late: "text-amber-800",
  absent: "text-rose-800",
  excused: "text-sky-800",
  not_recorded: "text-muted-foreground",
};
/** Presença somente leitura. Sem registro → "Não registrada" (nunca "falta"). */
export function AttendanceText({ value }: { value: AttendanceView }) {
  const { t } = usePortalText();
  if (value === null) return null;
  return (
    <span className={cn("font-semibold", ATT_STYLE[value])}>
      {t(`studentEco.attendance.${value}`)}
    </span>
  );
}

export function GameTypeBadge({ type }: { type: GameType }) {
  const { t } = usePortalText();
  const Icon = GAME_ICONS[type];
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-[#DDEBD9] px-2.5 py-0.5 text-xs font-semibold text-[#163020]">
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {t(`studentEco.game.types.${type}`)}
    </span>
  );
}

/** Abre links externos com segurança (sem referrer, nova aba). */
export function ExternalLink({
  href,
  children,
  className,
}: {
  href: string;
  children: React.ReactNode;
  className?: string;
}) {
  const safe = /^https:\/\//i.test(href) ? href : undefined;
  return (
    <a href={safe} target="_blank" rel="noopener noreferrer nofollow" className={className}>
      {children}
    </a>
  );
}
