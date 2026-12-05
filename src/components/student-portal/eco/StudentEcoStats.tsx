import { BookOpen, CalendarCheck, Gamepad2 } from "lucide-react";
import type { StudentEcoProgress } from "@/lib/student-portal/ecosystem";
import { PortalCard } from "../PortalStates";
import { usePortalText } from "../use-student-portal";
import { GameTypeBadge } from "./shared";

/**
 * Aulas, presença, jogos e materiais (contagens reais do servidor). Não converte pontuação em
 * nível de proficiência: "aula realizada", presença, atividades e jogos são números separados.
 */
export function StudentEcoStats({ data }: { data: StudentEcoProgress }) {
  const { t, tf, fmtDate } = usePortalText();
  const att = data.attendance;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <PortalCard>
        <h2 className="mb-3 flex items-center gap-2 font-outfit text-lg font-bold text-[#163020]">
          <CalendarCheck className="h-5 w-5" aria-hidden /> {t("studentEco.progress.lessons")}
        </h2>
        <p className="font-outfit text-3xl font-extrabold text-[#163020]">{data.lessons_held}</p>
        <p className="text-sm text-muted-foreground">
          {tf("studentEco.progress.heldOf", { n: data.lessons_published })}
        </p>
        <dl className="mt-3 grid grid-cols-2 gap-1 text-sm">
          {(["present", "late", "absent", "excused", "not_recorded"] as const).map((k) => (
            <div key={k} className="flex justify-between gap-2">
              <dt className="text-muted-foreground">{t(`studentEco.attendance.${k}`)}</dt>
              <dd className="font-semibold">{att?.[k] ?? 0}</dd>
            </div>
          ))}
        </dl>
      </PortalCard>
      <PortalCard>
        <h2 className="mb-3 flex items-center gap-2 font-outfit text-lg font-bold text-[#163020]">
          <Gamepad2 className="h-5 w-5" aria-hidden /> {t("studentEco.nav.games")}
        </h2>
        <p className="font-outfit text-3xl font-extrabold text-[#163020]">
          {data.games.played}/{data.games.available}
        </p>
        <p className="text-sm text-muted-foreground">
          {tf("studentEco.progress.attempts", { n: data.games.attempts })}
        </p>
        <ul className="mt-3 space-y-2">
          {data.games.results.slice(0, 5).map((r) => (
            <li key={r.game_id} className="text-sm">
              <p className="font-semibold text-[#163020]">{r.title}</p>
              <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <GameTypeBadge type={r.game_type} />
                {tf("studentEco.progress.gameLine", {
                  best: Math.round(Number(r.best_score ?? 0)),
                  last: Math.round(Number(r.last_score ?? 0)),
                  date: fmtDate(r.last_at),
                })}
                {r.attempts > 1 &&
                  ` · ${tf("studentEco.games.firstScore", { score: Math.round(Number(r.first_score ?? 0)) })}`}
                {r.best_with_answers && ` · ${t("studentEco.teacher.games.afterAnswers")}`}
              </p>
            </li>
          ))}
        </ul>
      </PortalCard>
      <PortalCard>
        <h2 className="mb-3 flex items-center gap-2 font-outfit text-lg font-bold text-[#163020]">
          <BookOpen className="h-5 w-5" aria-hidden /> {t("studentEco.progress.materials")}
        </h2>
        <p className="font-outfit text-3xl font-extrabold text-[#163020]">
          {data.materials_viewed}
        </p>
        <p className="text-sm text-muted-foreground">{t("studentEco.progress.materialsHint")}</p>
      </PortalCard>
    </div>
  );
}
