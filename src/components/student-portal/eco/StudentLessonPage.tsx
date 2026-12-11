import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, BookOpen, Gamepad2, Link2, ListChecks, Video } from "lucide-react";
import { PortalCard, PortalError, PortalLoading, StatusPill } from "../PortalStates";
import { usePortalText } from "../use-student-portal";
import { useLesson } from "../use-student-eco";
import { LibraryItemDialog } from "./LibraryItemDialog";
import { AttendanceText, ExternalLink, GameTypeBadge, LessonStatePill } from "./shared";

/** Uma lição reúne tudo o que o professor publicou nela (sem notas internas). */
export function StudentLessonPage({ eventId }: { eventId: string }) {
  const { t, tf, fmtDate, fmtDateTime } = usePortalText();
  const lesson = useLesson(eventId);
  const [openItem, setOpenItem] = useState<string | null>(null);

  const back = (
    <Link
      to="/aluno/aulas"
      className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-[#2F6B4F] hover:underline"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden />
      {lesson.data?.plan?.title ?? t("studentPortal.lessons.title")}
    </Link>
  );
  if (lesson.isPending) return <PortalLoading />;
  if (lesson.isError)
    return (
      <div>
        {back}
        <PortalError message={t("studentEco.errors.lesson_not_found")} />
      </div>
    );
  const l = lesson.data;
  const section = (title: string, text: string | null) =>
    text ? (
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {title}
        </h3>
        <p className="mt-1 whitespace-pre-line text-[0.9375rem] text-foreground/90">{text}</p>
      </div>
    ) : null;
  // "próxima" vem do servidor, no fuso do professor (o relógio do aparelho pode estar em outro fuso)
  const isUpcoming = l.state === "upcoming";

  return (
    <div className="space-y-5">
      {back}
      <header className="rounded-3xl bg-[#163020] p-6 text-[#F4EBE1] sm:p-8">
        {l.lesson_number !== null && (
          <p className="text-xs font-semibold uppercase tracking-widest text-[#F4EBE1]/70">
            {tf("studentEco.journey.lessonN", { n: l.lesson_number })}
          </p>
        )}
        <h1 className="mt-1 font-outfit text-2xl font-extrabold sm:text-3xl">{l.title}</h1>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-[#F4EBE1]/85">
          <span>
            {fmtDate(l.date, { weekday: "long", day: "2-digit", month: "long" })}
            {l.start_time ? ` · ${l.start_time.slice(0, 5)}` : ""}
            {l.end_time ? `–${l.end_time.slice(0, 5)}` : ""}
          </span>
          {l.class_name && (
            <span>{tf("studentPortal.lessons.classLabel", { name: l.class_name })}</span>
          )}
          <LessonStatePill state={l.state} />
        </div>
        {l.attendance !== null && !isUpcoming && l.state !== "cancelled" && (
          <p className="mt-3 inline-flex rounded-full bg-white px-3 py-1 text-sm text-[#163020]">
            {t("studentEco.lesson.attendance")}:&nbsp;
            <AttendanceText value={l.attendance} />
          </p>
        )}
        {isUpcoming && l.location_link && (
          <ExternalLink
            href={l.location_link}
            className="mt-4 inline-flex rounded-full bg-[#F4EBE1] px-5 py-2 text-sm font-semibold text-[#163020]"
          >
            {t("studentPortal.lessons.join")}
          </ExternalLink>
        )}
      </header>

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label={t("studentEco.lesson.materials")} value={String(l.materials)} />
        <Stat
          label={t("studentEco.lesson.activitiesDone")}
          value={`${l.activities_done}/${l.activities}`}
        />
        <Stat label={t("studentEco.lesson.gamesDone")} value={`${l.games_done}/${l.games}`} />
      </div>
      <p className="text-xs text-muted-foreground">{t("studentEco.lesson.distinctNote")}</p>

      {(l.objectives || l.content_covered || l.summary || l.homework) && (
        <PortalCard className="space-y-4">
          {section(t("studentPortal.lessons.objectives"), l.objectives)}
          {section(t("studentPortal.lessons.content"), l.content_covered)}
          {section(t("studentPortal.lessons.summary"), l.summary)}
          {section(t("studentPortal.lessons.homework"), l.homework)}
        </PortalCard>
      )}

      {(l.library.length > 0 || l.links.length > 0) && (
        <PortalCard>
          <h2 className="mb-3 flex items-center gap-2 font-outfit text-lg font-bold text-[#163020]">
            <BookOpen className="h-5 w-5" aria-hidden /> {t("studentEco.lesson.materials")}
          </h2>
          <ul className="space-y-2">
            {l.library.map((m) => (
              <li key={m.item_id}>
                <button
                  type="button"
                  onClick={() => setOpenItem(m.item_id)}
                  className="flex w-full items-center gap-3 rounded-2xl border border-[#163020]/10 p-3 text-left hover:bg-[#FAF6F0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2F6B4F]"
                >
                  {m.cover_image_url ? (
                    <img
                      src={m.cover_image_url}
                      alt=""
                      className="h-12 w-12 rounded-xl object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <span
                      className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#F4EBE1]"
                      aria-hidden
                    >
                      {m.resource_type === "video" ? (
                        <Video className="h-5 w-5" />
                      ) : (
                        <BookOpen className="h-5 w-5" />
                      )}
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-[#163020]">{m.title}</span>
                    <span className="text-xs text-muted-foreground">
                      {t(`studentEco.library.categories.${m.category}`)}
                      {m.estimated_minutes
                        ? ` · ${tf("studentEco.library.minutes", { n: m.estimated_minutes })}`
                        : ""}
                    </span>
                  </span>
                </button>
              </li>
            ))}
            {l.links.map((m, i) => (
              <li key={`link-${i}`}>
                <ExternalLink
                  href={m.url}
                  className="flex items-center gap-3 rounded-2xl border border-[#163020]/10 p-3 hover:bg-[#FAF6F0]"
                >
                  <span
                    className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#F4EBE1]"
                    aria-hidden
                  >
                    <Link2 className="h-5 w-5" />
                  </span>
                  <span className="font-semibold text-[#163020]">{m.title}</span>
                </ExternalLink>
              </li>
            ))}
          </ul>
        </PortalCard>
      )}

      {l.activity_items.length > 0 && (
        <PortalCard>
          <h2 className="mb-3 flex items-center gap-2 font-outfit text-lg font-bold text-[#163020]">
            <ListChecks className="h-5 w-5" aria-hidden /> {t("studentPortal.nav.activities")}
          </h2>
          <ul className="space-y-2">
            {l.activity_items.map((a) => (
              <li key={a.activity_id}>
                <Link
                  to="/aluno/atividades/$activityId"
                  params={{ activityId: a.activity_id }}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#163020]/10 p-3 hover:bg-[#FAF6F0]"
                >
                  <span>
                    <span className="block font-semibold text-[#163020]">{a.title}</span>
                    {a.due_at && (
                      <span className="text-xs text-muted-foreground">
                        {tf("studentPortal.activities.due", { date: fmtDateTime(a.due_at) })}
                      </span>
                    )}
                  </span>
                  <StatusPill
                    status={a.status}
                    label={t(`studentPortal.activities.status.${a.status}`)}
                  />
                </Link>
              </li>
            ))}
          </ul>
        </PortalCard>
      )}

      {l.game_items.length > 0 && (
        <PortalCard>
          <h2 className="mb-3 flex items-center gap-2 font-outfit text-lg font-bold text-[#163020]">
            <Gamepad2 className="h-5 w-5" aria-hidden /> {t("studentEco.nav.games")}
          </h2>
          <ul className="grid gap-2 sm:grid-cols-2">
            {l.game_items.map((g) => (
              <li key={g.game_id}>
                <Link
                  to="/aluno/jogos/$gameId"
                  params={{ gameId: g.game_id }}
                  className="block rounded-2xl border border-[#163020]/10 p-3 hover:bg-[#FAF6F0]"
                >
                  <span className="block font-semibold text-[#163020]">{g.title}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <GameTypeBadge type={g.game_type} />
                    {g.attempts > 0
                      ? tf(
                          g.best_with_answers
                            ? "studentEco.games.bestAfterAnswers"
                            : "studentEco.games.bestScore",
                          { score: Math.round(Number(g.best_score ?? 0)) },
                        )
                      : t("studentEco.games.notPlayed")}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </PortalCard>
      )}
      {openItem && <LibraryItemDialog itemId={openItem} onClose={() => setOpenItem(null)} />}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-3xl border border-[#163020]/10 bg-white p-4">
      <p className="text-xs font-semibold text-muted-foreground">{label}</p>
      <p className="mt-1 font-outfit text-2xl font-extrabold text-[#163020]">{value}</p>
    </div>
  );
}
