import { useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, ExternalLink, List, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { StudentLesson } from "@/lib/student-portal/api";
import { PageHeader, PortalCard, PortalEmpty, PortalError, PortalLoading } from "./PortalStates";
import { localToday, usePortalText, useStudentLessons } from "./use-student-portal";

export function StudentLessons() {
  const { t } = usePortalText();
  const lessons = useStudentLessons();
  const [view, setView] = useState<"list" | "calendar">("list");

  const toggle = (
    <div className="inline-flex rounded-full border border-[#163020]/15 bg-white p-1" role="group">
      {(["list", "calendar"] as const).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={view === v}
          onClick={() => setView(v)}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold",
            view === v ? "bg-[#163020] text-[#F4EBE1]" : "text-[#163020]",
          )}
        >
          {v === "list" ? (
            <List className="h-4 w-4" aria-hidden />
          ) : (
            <CalendarDays className="h-4 w-4" aria-hidden />
          )}
          {t(
            v === "list" ? "studentPortal.lessons.listView" : "studentPortal.lessons.calendarView",
          )}
        </button>
      ))}
    </div>
  );

  return (
    <div>
      <PageHeader
        title={t("studentPortal.lessons.title")}
        subtitle={t("studentPortal.lessons.subtitle")}
        action={toggle}
      />
      {lessons.isPending ? (
        <PortalLoading />
      ) : lessons.isError ? (
        <PortalError onRetry={() => void lessons.refetch()} />
      ) : lessons.data.length === 0 ? (
        <PortalEmpty
          icon={<CalendarDays className="h-5 w-5" />}
          title={t("studentPortal.lessons.empty")}
        />
      ) : view === "list" ? (
        <LessonList lessons={lessons.data} />
      ) : (
        <LessonCalendar lessons={lessons.data} />
      )}
    </div>
  );
}

function LessonList({ lessons }: { lessons: StudentLesson[] }) {
  const { t } = usePortalText();
  const today = localToday();
  const upcoming = lessons
    .filter((l) => l.lesson_date >= today)
    .sort((a, b) => a.lesson_date.localeCompare(b.lesson_date));
  const history = lessons.filter((l) => l.lesson_date < today);
  return (
    <div className="space-y-8">
      {upcoming.length > 0 && (
        <section aria-labelledby="sp-upcoming">
          <h2 id="sp-upcoming" className="mb-3 font-outfit text-lg font-bold text-[#163020]">
            {t("studentPortal.lessons.upcoming")}
          </h2>
          <div className="space-y-3">
            {upcoming.map((l) => (
              <LessonCard key={l.event_id} lesson={l} />
            ))}
          </div>
        </section>
      )}
      <section aria-labelledby="sp-history">
        <h2 id="sp-history" className="mb-3 font-outfit text-lg font-bold text-[#163020]">
          {t("studentPortal.lessons.history")}
        </h2>
        {history.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("studentPortal.lessons.emptyHistory")}</p>
        ) : (
          <div className="space-y-3">
            {history.map((l) => (
              <LessonCard key={l.event_id} lesson={l} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export function LessonCard({ lesson }: { lesson: StudentLesson }) {
  const { t, tf, fmtDate, fmtTime } = usePortalText();
  const blocks: Array<[string, string | null]> = [
    ["summary", lesson.summary],
    ["objectives", lesson.objectives],
    ["content", lesson.content_covered],
    ["homework", lesson.homework],
  ];
  return (
    <PortalCard className="p-0 sm:p-0">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center gap-4 p-5 marker:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2F6B4F] sm:p-6">
          <div
            className="flex w-14 shrink-0 flex-col items-center rounded-2xl bg-[#F4EBE1] py-2 text-[#163020]"
            aria-hidden
          >
            <span className="text-[0.6875rem] font-semibold uppercase">
              {fmtDate(lesson.lesson_date, { month: "short" })}
            </span>
            <span className="font-outfit text-xl font-extrabold leading-none">
              {fmtDate(lesson.lesson_date, { day: "2-digit" })}
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate font-outfit text-base font-bold text-[#163020]">
              {lesson.title}
            </p>
            <p className="text-xs text-muted-foreground">
              {fmtDate(lesson.lesson_date, { weekday: "long" })}
              {lesson.start_time
                ? ` · ${fmtTime(lesson.start_time)}–${fmtTime(lesson.end_time)}`
                : ""}
              {lesson.class_name
                ? ` · ${tf("studentPortal.lessons.classLabel", { name: lesson.class_name })}`
                : ""}
            </p>
          </div>
          <ChevronRight
            className="h-5 w-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
            aria-hidden
          />
        </summary>
        <div className="space-y-4 border-t border-[#163020]/10 px-5 pb-5 pt-4 sm:px-6">
          {lesson.location_link && (
            <a
              href={lesson.location_link}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-full bg-[#163020] px-4 py-2 text-sm font-semibold text-[#F4EBE1] hover:bg-[#163020]/90"
            >
              <Video className="h-4 w-4" aria-hidden /> {t("studentPortal.lessons.join")}
            </a>
          )}
          {blocks
            .filter(([, v]) => v && v.trim())
            .map(([key, value]) => (
              <div key={key}>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[#2F6B4F]">
                  {t(`studentPortal.lessons.${key}`)}
                </h3>
                <p className="mt-1 whitespace-pre-line text-sm text-foreground/85">{value}</p>
              </div>
            ))}
          {lesson.materials?.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[#2F6B4F]">
                {t("studentPortal.lessons.materials")}
              </h3>
              <ul className="mt-2 flex flex-wrap gap-2">
                {lesson.materials.map((m) => (
                  <li key={m.url}>
                    <a
                      href={m.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#163020]/15 px-3 py-1.5 text-sm font-medium text-[#163020] hover:bg-[#F4EBE1]/60"
                    >
                      {m.title} <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </details>
    </PortalCard>
  );
}

function LessonCalendar({ lessons }: { lessons: StudentLesson[] }) {
  const { t, fmtDate, locale } = usePortalText();
  const today = localToday();
  const [month, setMonth] = useState(() => today.slice(0, 7));
  const [selected, setSelected] = useState<string>(today);
  const byDate = useMemo(() => {
    const map = new Map<string, StudentLesson[]>();
    for (const l of lessons) map.set(l.lesson_date, [...(map.get(l.lesson_date) ?? []), l]);
    return map;
  }, [lessons]);
  const [year, mon] = month.split("-").map(Number);
  const first = new Date(year, mon - 1, 1);
  const daysInMonth = new Date(year, mon, 0).getDate();
  const offset = (first.getDay() + 6) % 7; // semana começa na segunda
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Date(2024, 0, 1 + i).toLocaleDateString(locale, { weekday: "narrow" }),
  );
  const shift = (delta: number) => {
    const d = new Date(year, mon - 1 + delta, 1);
    setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  };
  const dayLessons = byDate.get(selected) ?? [];
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <PortalCard>
        <div className="mb-4 flex items-center justify-between">
          <Button
            variant="ghost"
            size="icon"
            className="rounded-full"
            onClick={() => shift(-1)}
            aria-label={t("studentPortal.lessons.prevMonth")}
          >
            <ChevronLeft className="h-5 w-5" />
          </Button>
          <p className="font-outfit text-lg font-bold capitalize text-[#163020]">
            {first.toLocaleDateString(locale, { month: "long", year: "numeric" })}
          </p>
          <Button
            variant="ghost"
            size="icon"
            className="rounded-full"
            onClick={() => shift(1)}
            aria-label={t("studentPortal.lessons.nextMonth")}
          >
            <ChevronRight className="h-5 w-5" />
          </Button>
        </div>
        <div
          className="grid grid-cols-7 gap-1 text-center text-xs font-semibold text-muted-foreground"
          aria-hidden
        >
          {weekdays.map((d, i) => (
            <span key={i}>{d}</span>
          ))}
        </div>
        <div className="mt-1 grid grid-cols-7 gap-1">
          {Array.from({ length: offset }).map((_, i) => (
            <span key={`e${i}`} />
          ))}
          {Array.from({ length: daysInMonth }, (_, i) => {
            const date = `${month}-${String(i + 1).padStart(2, "0")}`;
            const has = byDate.has(date);
            return (
              <button
                key={date}
                type="button"
                onClick={() => setSelected(date)}
                aria-pressed={selected === date}
                aria-label={`${fmtDate(date, { day: "numeric", month: "long" })}${has ? ` · ${byDate.get(date)!.length}` : ""}`}
                className={cn(
                  "relative flex aspect-square items-center justify-center rounded-xl text-sm font-medium",
                  selected === date
                    ? "bg-[#163020] text-[#F4EBE1]"
                    : date === today
                      ? "bg-[#F4EBE1] text-[#163020]"
                      : "hover:bg-[#F4EBE1]/60",
                )}
              >
                {i + 1}
                {has && (
                  <span
                    className={cn(
                      "absolute bottom-1.5 h-1.5 w-1.5 rounded-full",
                      selected === date ? "bg-[#E8A87C]" : "bg-[#2F6B4F]",
                    )}
                    aria-hidden
                  />
                )}
              </button>
            );
          })}
        </div>
      </PortalCard>
      <div className="space-y-3">
        <p className="font-outfit text-base font-bold text-[#163020]">
          {fmtDate(selected, { weekday: "long", day: "numeric", month: "long" })}
        </p>
        {dayLessons.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("studentPortal.lessons.noLessonsDay")}</p>
        ) : (
          dayLessons.map((l) => <LessonCard key={l.event_id} lesson={l} />)
        )}
      </div>
    </div>
  );
}
