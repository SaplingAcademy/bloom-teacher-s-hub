import { useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  BookOpen,
  CalendarDays,
  ChevronRight,
  Gamepad2,
  ListChecks,
  Map as MapIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { PageHeader, PortalCard, PortalEmpty, PortalError, PortalLoading } from "../PortalStates";
import { StudentLessons } from "../StudentLessons";
import { usePortalText } from "../use-student-portal";
import { usePlan, usePlans } from "../use-student-eco";
import { AttendanceText, LessonStatePill } from "./shared";

/** MINHAS AULAS: planos publicados como jornada; cada lição abre tudo o que foi publicado nela. */
export function StudentJourney() {
  const { t, tf, fmtDate } = usePortalText();
  const plans = usePlans();
  const [selected, setSelected] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const planId = selected ?? plans.data?.[0]?.plan_id ?? null;
  const plan = usePlan(planId);

  if (plans.isPending) return <PortalLoading />;
  if (plans.isError) return <PortalError onRetry={() => void plans.refetch()} />;
  // Sem plano publicado: mostra as aulas publicadas avulsas (lista/calendário existentes).
  if (plans.data.length === 0 || showAll)
    return (
      <div className="space-y-4">
        {plans.data.length > 0 && (
          <button
            type="button"
            className="text-sm font-semibold text-[#2F6B4F] hover:underline"
            onClick={() => setShowAll(false)}
          >
            ← {t("studentEco.journey.backToJourney")}
          </button>
        )}
        <StudentLessons />
      </div>
    );

  return (
    <div>
      <PageHeader
        title={t("studentPortal.lessons.title")}
        subtitle={t("studentEco.journey.subtitle")}
        action={
          <button
            type="button"
            onClick={() => setShowAll(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#163020]/15 bg-white px-4 py-2 text-sm font-semibold text-[#163020] hover:bg-[#F4EBE1]"
          >
            <CalendarDays className="h-4 w-4" aria-hidden />
            {t("studentEco.journey.allLessons")}
          </button>
        }
      />
      {plans.data.length > 1 && (
        <div
          className="mb-5 flex gap-2 overflow-x-auto pb-1"
          role="tablist"
          aria-label={t("studentEco.journey.plans")}
        >
          {plans.data.map((p) => (
            <button
              key={p.plan_id}
              type="button"
              role="tab"
              aria-selected={p.plan_id === planId}
              onClick={() => setSelected(p.plan_id)}
              className={cn(
                "shrink-0 rounded-full px-4 py-2 text-sm font-semibold transition-colors",
                p.plan_id === planId
                  ? "bg-[#163020] text-[#F4EBE1]"
                  : "bg-white text-[#163020] hover:bg-[#F4EBE1]",
              )}
            >
              {p.title}
              {p.concluded && (
                <span className="ml-1.5 text-xs opacity-70">
                  · {t("studentEco.journey.concluded")}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {(() => {
        const summary = plans.data.find((p) => p.plan_id === planId);
        if (!summary) return null;
        return (
          <PortalCard className="mb-6 bg-gradient-to-br from-white to-[#F4EBE1]/60">
            <div className="flex items-start gap-3">
              <span
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#163020] text-[#F4EBE1]"
                aria-hidden
              >
                <MapIcon className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="font-outfit text-xl font-bold text-[#163020]">{summary.title}</h2>
                {summary.class_name && (
                  <p className="text-xs text-muted-foreground">
                    {tf("studentPortal.lessons.classLabel", { name: summary.class_name })}
                  </p>
                )}
                {summary.description && (
                  <p className="mt-2 whitespace-pre-line text-sm text-foreground/80">
                    {summary.description}
                  </p>
                )}
                <p className="mt-3 text-sm text-muted-foreground">
                  {tf("studentEco.journey.planLine", {
                    held: summary.held,
                    total: summary.lessons,
                  })}
                  {summary.next_date
                    ? ` · ${tf("studentEco.journey.next", { date: fmtDate(summary.next_date) })}`
                    : ""}
                </p>
              </div>
            </div>
          </PortalCard>
        );
      })()}
      {plan.isPending ? (
        <PortalLoading />
      ) : plan.isError ? (
        <PortalError onRetry={() => void plan.refetch()} />
      ) : plan.data.lessons.length === 0 ? (
        <PortalEmpty
          icon={<MapIcon className="h-5 w-5" />}
          title={t("studentEco.journey.noLessons")}
          hint={t("studentEco.journey.noLessonsHint")}
        />
      ) : (
        <ol className="relative space-y-3 border-l-2 border-dashed border-[#163020]/15 pl-5 sm:pl-7">
          {plan.data.lessons.map((l, i) => (
            <li key={l.event_id} className="relative">
              <span
                aria-hidden
                className={cn(
                  "absolute -left-[31px] top-5 flex h-5 w-5 items-center justify-center rounded-full border-2 border-[#FAF6F0] text-[0.625rem] font-bold sm:-left-[39px]",
                  l.state === "held"
                    ? "bg-[#2F6B4F] text-white"
                    : l.state === "upcoming"
                      ? "bg-sky-500 text-white"
                      : "bg-[#E2D6C8] text-[#163020]",
                )}
              >
                {l.lesson_number ?? i + 1}
              </span>
              <Link
                to="/aluno/aulas/$eventId"
                params={{ eventId: l.event_id }}
                className="group block rounded-3xl border border-[#163020]/10 bg-white p-4 shadow-sm transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2F6B4F] sm:p-5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase tracking-wide text-[#2F6B4F]">
                      {tf("studentEco.journey.lessonN", { n: l.lesson_number ?? i + 1 })}
                    </p>
                    <h3 className="font-outfit text-lg font-bold text-[#163020]">{l.title}</h3>
                  </div>
                  <ChevronRight
                    className="mt-1 h-5 w-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                    aria-hidden
                  />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                  <span>
                    {fmtDate(l.date, { weekday: "short", day: "2-digit", month: "short" })}
                    {l.start_time ? ` · ${l.start_time.slice(0, 5)}` : ""}
                  </span>
                  <LessonStatePill state={l.state} />
                  {l.attendance !== null && l.state !== "upcoming" && l.state !== "cancelled" && (
                    <span>
                      {t("studentEco.lesson.attendance")}: <AttendanceText value={l.attendance} />
                    </span>
                  )}
                </div>
                {l.content_covered && (
                  <p className="mt-2 line-clamp-2 text-sm text-foreground/80">
                    {l.content_covered}
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold text-[#163020]">
                  <Counter
                    icon={<BookOpen className="h-3.5 w-3.5" />}
                    label={tf("studentEco.journey.materials", { n: l.materials })}
                  />
                  <Counter
                    icon={<ListChecks className="h-3.5 w-3.5" />}
                    label={tf("studentEco.journey.activities", {
                      done: l.activities_done,
                      n: l.activities,
                    })}
                    done={l.activities > 0 && l.activities_done >= l.activities}
                  />
                  <Counter
                    icon={<Gamepad2 className="h-3.5 w-3.5" />}
                    label={tf("studentEco.journey.games", { done: l.games_done, n: l.games })}
                    done={l.games > 0 && l.games_done >= l.games}
                  />
                </div>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Counter({ icon, label, done }: { icon: React.ReactNode; label: string; done?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-1",
        done ? "bg-emerald-50 text-emerald-900" : "bg-[#F4EBE1]",
      )}
    >
      <span aria-hidden>{icon}</span>
      {label}
    </span>
  );
}
