import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Gamepad2, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ecoErrorKey, studentEcoApi, type StudentGameStart } from "@/lib/student-portal/ecosystem";
import type { GameEngine } from "@/lib/student-portal/games";
import { GamePlayer } from "../games/GamePlayer";
import { PageHeader, PortalCard, PortalEmpty, PortalError, PortalLoading } from "../PortalStates";
import { usePortalText } from "../use-student-portal";
import { useGame, useGames, useStudentMutation } from "../use-student-eco";
import { GAME_ICONS, GameTypeBadge } from "./shared";

/** JOGOS: jogos publicados para o aluno (por atribuição ou dentro de uma aula). Sem ranking. */
export function StudentGames() {
  const { t, tf, fmtDateTime } = usePortalText();
  const games = useGames();
  return (
    <div>
      <PageHeader title={t("studentEco.games.title")} subtitle={t("studentEco.games.subtitle")} />
      {games.isPending ? (
        <PortalLoading />
      ) : games.isError ? (
        <PortalError onRetry={() => void games.refetch()} />
      ) : games.data.length === 0 ? (
        <PortalEmpty
          icon={<Gamepad2 className="h-5 w-5" />}
          title={t("studentEco.games.empty")}
          hint={t("studentEco.games.emptyHint")}
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {games.data.map((g) => {
            const Icon = GAME_ICONS[g.game_type];
            const left =
              g.max_attempts === null
                ? null
                : Math.max(g.max_attempts - g.attempts - (g.in_progress ? 1 : 0), 0);
            return (
              <li key={g.game_id}>
                <Link
                  to="/aluno/jogos/$gameId"
                  params={{ gameId: g.game_id }}
                  className="group flex h-full flex-col rounded-3xl border border-[#163020]/10 bg-white p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2F6B4F]"
                >
                  <span
                    className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#DDEBD9] text-[#163020]"
                    aria-hidden
                  >
                    <Icon className="h-6 w-6" />
                  </span>
                  <span className="font-outfit text-lg font-bold text-[#163020]">{g.title}</span>
                  <span className="mt-1">
                    <GameTypeBadge type={g.game_type} />
                  </span>
                  <span className="mt-auto pt-4 text-sm text-muted-foreground">
                    {g.in_progress
                      ? t("studentEco.games.inProgress")
                      : g.attempts > 0
                        ? tf(
                            g.best_with_answers
                              ? "studentEco.games.bestAfterAnswers"
                              : "studentEco.games.bestScore",
                            { score: Math.round(Number(g.best_score ?? 0)) },
                          )
                        : t("studentEco.games.notPlayed")}
                    {g.due_at
                      ? ` · ${tf("studentPortal.activities.due", { date: fmtDateTime(g.due_at) })}`
                      : ""}
                    {left !== null ? ` · ${tf("studentEco.games.attemptsLeft", { n: left })}` : ""}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Página do jogo: instruções, tentativa (montada e corrigida no servidor) e histórico próprio. */
export function StudentGamePage({ gameId }: { gameId: string }) {
  const { t, tf, fmtDateTime } = usePortalText();
  const game = useGame(gameId);
  const [session, setSession] = useState<StudentGameStart | null>(null);
  const [round, setRound] = useState(0);
  const start = useStudentMutation(() => studentEcoApi.gameStart(gameId));

  const engine = useMemo<GameEngine | null>(
    () =>
      session
        ? {
            answer: (itemId, response) =>
              studentEcoApi.gameAnswer(session.attempt_id, itemId, response),
            finish: () => studentEcoApi.gameFinish(session.attempt_id),
          }
        : null,
    [session],
  );
  const back = (
    <Link
      to="/aluno/jogos"
      className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-[#2F6B4F] hover:underline"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden /> {t("studentEco.games.title")}
    </Link>
  );
  if (game.isPending) return <PortalLoading />;
  if (game.isError)
    return (
      <div>
        {back}
        <PortalError message={t("studentEco.errors.game_not_found")} />
      </div>
    );
  const g = game.data;
  const completed = g.attempts.filter((a) => a.status === "completed").length;
  const hasOpen = g.attempts.some((a) => a.status === "in_progress");
  const canPlay = hasOpen || g.max_attempts === null || completed < g.max_attempts;
  const begin = () =>
    start.mutate(undefined, {
      onSuccess: (s) => {
        setSession(s);
        setRound((n) => n + 1);
      },
    });

  return (
    <div className="mx-auto max-w-3xl">
      {back}
      <header className="mb-5">
        <GameTypeBadge type={g.game_type} />
        <h1 className="mt-2 font-outfit text-2xl font-extrabold text-[#163020] sm:text-3xl">
          {g.title}
        </h1>
        <p className="mt-2 whitespace-pre-line text-sm text-foreground/80">
          {g.instructions || t(`studentEco.game.howTo.${g.game_type}`)}
        </p>
      </header>
      {session && engine ? (
        <GamePlayer
          key={`${session.attempt_id}-${round}`}
          type={session.game_type}
          payload={session.payload}
          total={session.total}
          engine={engine}
          initial={session.progress}
          canRetry={g.max_attempts === null || completed + 1 < g.max_attempts}
          onFinished={() => void game.refetch()}
          onRetry={() => {
            setSession(null);
            begin();
          }}
        />
      ) : (
        <PortalCard className="flex flex-col items-center gap-3 text-center">
          {canPlay ? (
            <Button
              className="h-14 rounded-full px-10 text-lg"
              disabled={start.isPending}
              onClick={begin}
            >
              <Play className="mr-2 h-5 w-5" aria-hidden />
              {t(
                hasOpen
                  ? "studentEco.games.resume"
                  : completed > 0
                    ? "studentEco.game.retry"
                    : "studentEco.games.play",
              )}
            </Button>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("studentEco.errors.no_attempts_left")}
            </p>
          )}
          {g.max_attempts !== null && (
            <p className="text-xs text-muted-foreground">
              {tf("studentEco.games.attemptsOf", { used: completed, max: g.max_attempts })}
            </p>
          )}
          {start.isError && (
            <p className="text-sm text-rose-700" role="alert">
              {t(`studentEco.errors.${ecoErrorKey(start.error)}`)}
            </p>
          )}
        </PortalCard>
      )}
      {g.attempts.some((a) => a.status === "completed") && !session && (
        <PortalCard className="mt-5">
          <h2 className="mb-3 font-outfit text-lg font-bold text-[#163020]">
            {t("studentEco.games.history")}
          </h2>
          <ul className="divide-y">
            {g.attempts
              .filter((a) => a.status === "completed")
              .map((a) => (
                <li key={a.attempt_id} className="flex items-center justify-between py-2 text-sm">
                  <span>
                    {tf("studentEco.games.attemptN", { n: a.attempt_no })} ·{" "}
                    {fmtDateTime(a.finished_at)}
                  </span>
                  <span className="font-semibold">
                    {Math.round(Number(a.score ?? 0))}% ·{" "}
                    {tf("studentEco.game.resultShort", { correct: a.correct, total: a.total })}
                  </span>
                </li>
              ))}
          </ul>
        </PortalCard>
      )}
    </div>
  );
}
