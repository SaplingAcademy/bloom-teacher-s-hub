import { Link } from "@tanstack/react-router";
import { ChevronRight, ListChecks } from "lucide-react";
import { isOverdue } from "@/lib/student-portal/forms";
import type { StudentActivitySummary } from "@/lib/student-portal/api";
import { PageHeader, PortalEmpty, PortalError, PortalLoading, StatusPill } from "./PortalStates";
import { usePortalText, useStudentActivities } from "./use-student-portal";

export function StudentActivities() {
  const { t } = usePortalText();
  const activities = useStudentActivities();
  if (activities.isPending)
    return (
      <>
        <Header />
        <PortalLoading />
      </>
    );
  if (activities.isError)
    return (
      <>
        <Header />
        <PortalError onRetry={() => void activities.refetch()} />
      </>
    );
  const todo = activities.data.filter(
    (a) => a.submission_status === "not_started" || a.submission_status === "in_progress",
  );
  const done = activities.data.filter(
    (a) => a.submission_status === "submitted" || a.submission_status === "graded",
  );
  return (
    <div>
      <Header />
      {activities.data.length === 0 ? (
        <PortalEmpty
          icon={<ListChecks className="h-5 w-5" />}
          title={t("studentPortal.activities.empty")}
        />
      ) : (
        <div className="space-y-8">
          {todo.length > 0 && <Group title={t("studentPortal.activities.toDo")} items={todo} />}
          {done.length > 0 && <Group title={t("studentPortal.activities.done")} items={done} />}
        </div>
      )}
    </div>
  );
}

function Header() {
  const { t } = usePortalText();
  return (
    <PageHeader
      title={t("studentPortal.activities.title")}
      subtitle={t("studentPortal.activities.subtitle")}
    />
  );
}

function Group({ title, items }: { title: string; items: StudentActivitySummary[] }) {
  const { t, tf, fmtDate } = usePortalText();
  return (
    <section>
      <h2 className="mb-3 font-outfit text-lg font-bold text-[#163020]">{title}</h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {items.map((a) => {
          const overdue = isOverdue(a.due_at, a.submission_status);
          return (
            <li key={a.activity_id}>
              <Link
                to="/aluno/atividades/$activityId"
                params={{ activityId: a.activity_id }}
                className="group flex h-full flex-col gap-3 rounded-3xl border border-[#163020]/10 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2F6B4F]"
              >
                <div className="flex items-start justify-between gap-3">
                  <p className="font-outfit text-base font-bold text-[#163020]">{a.title}</p>
                  <StatusPill
                    status={a.submission_status}
                    label={t(`studentPortal.activities.status.${a.submission_status}`)}
                  />
                </div>
                {a.instructions && (
                  <p className="line-clamp-2 text-sm text-muted-foreground">{a.instructions}</p>
                )}
                <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span>
                    {tf("studentPortal.activities.questions", { count: a.question_count })}
                  </span>
                  <span className={overdue ? "font-semibold text-red-700" : undefined}>
                    {overdue
                      ? t("studentPortal.activities.overdue")
                      : a.due_at
                        ? tf("studentPortal.activities.due", { date: fmtDate(a.due_at) })
                        : t("studentPortal.activities.noDue")}
                  </span>
                  {a.feedback_released && a.score !== null && a.max_score !== null && (
                    <span className="font-semibold text-[#2F6B4F]">
                      {tf("studentPortal.activities.score", {
                        score: Number(a.score),
                        max: Number(a.max_score),
                      })}
                    </span>
                  )}
                  <ChevronRight
                    className="ml-auto h-4 w-4 transition-transform group-hover:translate-x-0.5"
                    aria-hidden
                  />
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
