import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { teacherEcoApi } from "@/lib/student-portal/ecosystem";
import { usePortalText } from "../use-student-portal";
import { teacherKeys, useRoster, useTeacherId } from "./shared";

/**
 * Acompanhamento por aluno: contagens reais (presença, envios, correções, jogos, materiais,
 * progresso por plano). Nenhum indicador de proficiência e nenhuma conversão em CEFR.
 */
export function TeacherProgressTab() {
  const { t, tf, fmtDate } = usePortalText();
  const tid = useTeacherId();
  const roster = useRoster();
  const [studentId, setStudentId] = useState("");
  const progress = useQuery({
    queryKey: [...teacherKeys.all(tid), "student-progress", studentId],
    queryFn: () => teacherEcoApi.studentProgress(studentId),
    enabled: Boolean(tid && studentId),
  });
  const card = (title: string, rows: Array<[string, string | number]>) => (
    <div className="rounded-2xl border bg-card p-4">
      <h3 className="mb-2 font-semibold">{title}</h3>
      <dl className="space-y-1 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="font-semibold">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("studentEco.teacher.progress.intro")}</p>
      <div className="max-w-sm space-y-1.5">
        <Label htmlFor="progress-student">{t("studentEco.teacher.progress.student")}</Label>
        <select
          id="progress-student"
          value={studentId}
          onChange={(e) => setStudentId(e.target.value)}
          className="h-10 w-full rounded-md border bg-background px-3 text-sm"
        >
          <option value="">{t("studentEco.teacher.plans.chooseSubject")}</option>
          {(roster.data?.students ?? []).map((s) => (
            <option key={s.id} value={s.id}>
              {s.full_name}
            </option>
          ))}
        </select>
      </div>
      {studentId && progress.isPending && <Skeleton className="h-40 w-full rounded-2xl" />}
      {progress.isError && (
        <p className="text-sm text-muted-foreground">{t("studentPortal.common.loadError")}</p>
      )}
      {progress.data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {card(t("studentEco.teacher.progress.attendance"), [
              [t("studentEco.attendance.present"), progress.data.attendance.present],
              [t("studentEco.attendance.late"), progress.data.attendance.late],
              [t("studentEco.attendance.absent"), progress.data.attendance.absent],
              [t("studentEco.attendance.excused"), progress.data.attendance.excused],
            ])}
            {card(t("studentEco.teacher.progress.lessons"), [
              [t("studentEco.teacher.progress.published"), progress.data.lessons_published],
              [t("studentEco.teacher.progress.held"), progress.data.lessons_held],
            ])}
            {card(t("studentPortal.nav.activities"), [
              [t("studentEco.teacher.progress.assigned"), progress.data.activities.assigned],
              [t("studentEco.teacher.progress.submitted"), progress.data.activities.submitted],
              [t("studentEco.teacher.progress.graded"), progress.data.activities.graded],
              [t("studentEco.teacher.progress.released"), progress.data.activities.released],
            ])}
            {card(t("studentEco.nav.games"), [
              [t("studentEco.teacher.progress.available"), progress.data.games.available],
              [t("studentEco.teacher.progress.played"), progress.data.games.played],
              [t("studentEco.teacher.progress.attempts"), progress.data.games.attempts],
              [
                t("studentEco.teacher.progress.materialsViewed"),
                `${progress.data.materials.viewed}/${progress.data.materials.available}`,
              ],
            ])}
          </div>
          {progress.data.plans.length > 0 && (
            <div className="rounded-2xl border bg-card p-4">
              <h3 className="mb-2 font-semibold">{t("studentEco.teacher.progress.byPlan")}</h3>
              <ul className="space-y-2 text-sm">
                {progress.data.plans.map((p) => (
                  <li key={p.plan_id} className="flex flex-wrap justify-between gap-2">
                    <span>
                      {p.title}{" "}
                      <span className="text-xs text-muted-foreground">
                        · {t(`studentEco.teacher.plans.status.${p.status}`)}
                      </span>
                    </span>
                    <span className="text-muted-foreground">
                      {tf("studentEco.teacher.progress.planLine", {
                        held: p.lessons_held,
                        published: p.lessons_published,
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {progress.data.games.results.length > 0 && (
            <div className="rounded-2xl border bg-card p-4">
              <h3 className="mb-2 font-semibold">{t("studentEco.teacher.games.results")}</h3>
              <ul className="divide-y text-sm">
                {progress.data.games.results.map((r) => (
                  <li key={r.game_id} className="flex flex-wrap justify-between gap-2 py-2">
                    <span>
                      {r.title}{" "}
                      <span className="text-xs text-muted-foreground">
                        · {t(`studentEco.game.types.${r.game_type}`)}
                      </span>
                    </span>
                    <span className="text-muted-foreground">
                      {tf("studentEco.teacher.progress.gameLine", {
                        n: r.attempts,
                        first: Math.round(Number(r.first_score ?? 0)),
                        last: Math.round(Number(r.last_score ?? 0)),
                        best: Math.round(Number(r.best_score ?? 0)),
                        date: fmtDate(r.last_at),
                      })}
                      {r.best_with_answers && (
                        <span
                          title={t("studentEco.teacher.games.afterAnswersHint")}
                          className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900"
                        >
                          {t("studentEco.teacher.games.afterAnswers")}
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-xs text-muted-foreground">{t("studentEco.teacher.progress.note")}</p>
        </>
      )}
    </div>
  );
}
