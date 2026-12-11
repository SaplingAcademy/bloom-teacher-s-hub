import { Link } from "@tanstack/react-router";
import { ArrowRight, CalendarDays, ListChecks, MessageSquareQuote } from "lucide-react";
import { PortalCard, PortalEmpty, PortalError, PortalLoading, StatusPill } from "./PortalStates";
import {
  localToday,
  usePortalText,
  useStudentActivities,
  useStudentLessons,
  useStudentMe,
  useStudentProgress,
} from "./use-student-portal";

export function StudentHome() {
  const { t, tf, fmtDate, fmtTime } = usePortalText();
  const me = useStudentMe();
  const lessons = useStudentLessons();
  const activities = useStudentActivities();
  const progress = useStudentProgress();

  if (me.isPending) return <PortalLoading rows={3} />;
  if (me.isError)
    return (
      <PortalError
        onRetry={() => void me.refetch()}
        message={t("studentPortal.errors.student_access_denied")}
      />
    );

  const today = localToday();
  const next = (lessons.data ?? [])
    .filter((l) => l.lesson_date >= today)
    .sort((a, b) => a.lesson_date.localeCompare(b.lesson_date))[0];
  const pending = (activities.data ?? [])
    .filter((a) => a.submission_status === "not_started" || a.submission_status === "in_progress")
    .slice(0, 3);
  const feedback = (progress.data?.history ?? []).filter((h) => h.feedback_released).slice(0, 2);
  const firstName = me.data.student_name.split(/\s+/)[0];

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-3xl bg-[#163020] p-6 text-[#F4EBE1] sm:p-8">
        <div
          className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-[#2F6B4F]/60"
          aria-hidden
        />
        <div
          className="absolute -bottom-12 right-16 h-28 w-28 rounded-full bg-[#E8A87C]/30"
          aria-hidden
        />
        <div className="relative">
          <h1 className="font-outfit text-2xl font-extrabold sm:text-3xl">
            {tf("studentPortal.shell.greeting", { name: firstName })}
          </h1>
          <p className="mt-1 text-sm text-[#F4EBE1]/80">
            {me.data.teacher_name
              ? tf("studentPortal.shell.teacherLine", { teacher: me.data.teacher_name })
              : t("studentPortal.shell.teacherLineNoName")}
            {me.data.level ? ` · ${me.data.level}` : ""}
          </p>
          {progress.data && (
            <dl className="mt-6 grid max-w-md grid-cols-3 gap-3">
              {(["assigned", "completed", "pending"] as const).map((key) => (
                <div key={key} className="rounded-2xl bg-white/10 px-3 py-2.5">
                  <dt className="text-[0.6875rem] font-semibold uppercase tracking-wide text-[#F4EBE1]/70">
                    {t(`studentPortal.home.${key}`)}
                  </dt>
                  <dd className="font-outfit text-2xl font-bold">{progress.data[key]}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </section>

      <div className="grid gap-6 md:grid-cols-2">
        <PortalCard>
          <SectionTitle
            icon={<CalendarDays className="h-4 w-4" />}
            title={t("studentPortal.home.nextLesson")}
            to="/aluno/aulas"
          />
          {lessons.isPending ? (
            <PortalLoading rows={1} />
          ) : next ? (
            <div className="rounded-2xl bg-[#F4EBE1]/60 p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#2F6B4F]">
                {fmtDate(next.lesson_date, { weekday: "long", day: "2-digit", month: "long" })}
                {next.start_time ? ` · ${fmtTime(next.start_time)}` : ""}
              </p>
              <p className="mt-1 font-outfit text-lg font-bold text-[#163020]">{next.title}</p>
              {next.objectives && (
                <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{next.objectives}</p>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("studentPortal.home.noNextLesson")}</p>
          )}
        </PortalCard>

        <PortalCard>
          <SectionTitle
            icon={<ListChecks className="h-4 w-4" />}
            title={t("studentPortal.home.pendingActivities")}
            to="/aluno/atividades"
          />
          {activities.isPending ? (
            <PortalLoading rows={1} />
          ) : pending.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("studentPortal.home.noPending")}</p>
          ) : (
            <ul className="space-y-2">
              {pending.map((a) => (
                <li key={a.activity_id}>
                  <Link
                    to="/aluno/atividades/$activityId"
                    params={{ activityId: a.activity_id }}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-[#163020]/10 p-3 transition-colors hover:bg-[#F4EBE1]/50"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-[#163020]">{a.title}</span>
                      <span className="text-xs text-muted-foreground">
                        {a.due_at
                          ? tf("studentPortal.activities.due", { date: fmtDate(a.due_at) })
                          : t("studentPortal.activities.noDue")}
                      </span>
                    </span>
                    <StatusPill
                      status={a.submission_status}
                      label={t(`studentPortal.activities.status.${a.submission_status}`)}
                    />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </PortalCard>
      </div>

      <PortalCard>
        <SectionTitle
          icon={<MessageSquareQuote className="h-4 w-4" />}
          title={t("studentPortal.home.latestFeedback")}
          to="/aluno/progresso"
        />
        {feedback.length === 0 ? (
          <PortalEmpty
            icon={<MessageSquareQuote className="h-5 w-5" />}
            title={t("studentPortal.home.noFeedback")}
          />
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {feedback.map((f) => (
              <li key={f.activity_id} className="rounded-2xl bg-[#DDEBD9]/50 p-4">
                <p className="font-semibold text-[#163020]">{f.title}</p>
                {f.score !== null && f.max_score !== null && (
                  <p className="text-xs font-semibold text-[#2F6B4F]">
                    {tf("studentPortal.activities.score", {
                      score: Number(f.score),
                      max: Number(f.max_score),
                    })}
                  </p>
                )}
                {f.feedback && (
                  <p className="mt-2 line-clamp-3 text-sm text-foreground/80">“{f.feedback}”</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </PortalCard>
    </div>
  );
}

function SectionTitle({
  icon,
  title,
  to,
}: {
  icon: React.ReactNode;
  title: string;
  to: "/aluno/aulas" | "/aluno/atividades" | "/aluno/progresso";
}) {
  const { t } = usePortalText();
  return (
    <div className="mb-4 flex items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 font-outfit text-lg font-bold text-[#163020]">
        <span
          className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#DDEBD9] text-[#2F6B4F]"
          aria-hidden
        >
          {icon}
        </span>
        {title}
      </h2>
      <Link
        to={to}
        className="inline-flex items-center gap-1 text-sm font-semibold text-[#2F6B4F] hover:underline"
      >
        {t("studentPortal.home.seeAll")} <ArrowRight className="h-3.5 w-3.5" aria-hidden />
      </Link>
    </div>
  );
}
