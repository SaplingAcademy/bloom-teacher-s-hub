import { Sprout } from "lucide-react";
import {
  PageHeader,
  PortalCard,
  PortalEmpty,
  PortalError,
  PortalLoading,
  StatusPill,
} from "./PortalStates";
import type { StudentEcoProgress } from "@/lib/student-portal/ecosystem";
import { StudentEcoStats } from "./eco/StudentEcoStats";
import { usePortalText, useStudentProgress } from "./use-student-portal";

export function StudentProgress() {
  const { t, tf, fmtDate } = usePortalText();
  const progress = useStudentProgress();
  return (
    <div>
      <PageHeader
        title={t("studentPortal.progress.title")}
        subtitle={t("studentPortal.progress.subtitle")}
      />
      {progress.isPending ? (
        <PortalLoading />
      ) : progress.isError ? (
        <PortalError onRetry={() => void progress.refetch()} />
      ) : (
        <div className="space-y-6">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {(["assigned", "completed", "pending", "overdue", "lessons_published"] as const).map(
              (key) => (
                <div
                  key={key}
                  className="rounded-3xl border border-[#163020]/10 bg-white p-4 shadow-sm"
                >
                  <dt className="text-xs font-semibold text-muted-foreground">
                    {t(`studentPortal.progress.${key === "lessons_published" ? "lessons" : key}`)}
                  </dt>
                  <dd className="mt-1 font-outfit text-3xl font-extrabold text-[#163020]">
                    {progress.data[key]}
                  </dd>
                </div>
              ),
            )}
          </dl>
          {progress.data.assigned > 0 && (
            <div aria-hidden className="h-3 overflow-hidden rounded-full bg-[#F4EBE1]">
              <div
                className="h-full rounded-full bg-[#2F6B4F]"
                style={{
                  width: `${Math.round((progress.data.completed / progress.data.assigned) * 100)}%`,
                }}
              />
            </div>
          )}
          {"lessons_held" in progress.data && (
            <StudentEcoStats data={progress.data as unknown as StudentEcoProgress} />
          )}
          <p className="text-xs text-muted-foreground">{t("studentEco.progress.note")}</p>
          <PortalCard>
            <h2 className="mb-4 font-outfit text-lg font-bold text-[#163020]">
              {t("studentPortal.progress.history")}
            </h2>
            {progress.data.history.length === 0 ? (
              <PortalEmpty
                icon={<Sprout className="h-5 w-5" />}
                title={t("studentPortal.progress.emptyHistory")}
              />
            ) : (
              <ul className="divide-y divide-[#163020]/10">
                {progress.data.history.map((h) => (
                  <li key={h.activity_id} className="py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold text-[#163020]">{h.title}</p>
                      <StatusPill
                        status={h.status}
                        label={t(`studentPortal.activities.status.${h.status}`)}
                      />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {fmtDate(h.submitted_at, { day: "2-digit", month: "short", year: "numeric" })}
                      {h.feedback_released && h.score !== null && h.max_score !== null
                        ? ` · ${tf("studentPortal.activities.score", { score: Number(h.score), max: Number(h.max_score) })}`
                        : ` · ${t("studentPortal.progress.feedbackPending")}`}
                    </p>
                    {h.feedback_released && h.feedback && (
                      <p className="mt-2 whitespace-pre-line text-sm text-foreground/80">
                        “{h.feedback}”
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </PortalCard>
        </div>
      )}
    </div>
  );
}
