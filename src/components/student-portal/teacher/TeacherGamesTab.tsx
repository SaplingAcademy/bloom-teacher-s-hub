import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Copy, Eye, Gamepad2, Layers, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { teacherPortalWrites } from "@/lib/student-portal/api";
import {
  ecoErrorKey,
  teacherEcoApi,
  summarizeAttempts,
  type GameAttemptRow,
  type GameRow,
  type GameSetRow,
} from "@/lib/student-portal/ecosystem";
import {
  buildGame,
  cleanItems,
  compatibleTypes,
  emptyItem,
  isCompatible,
  localEngine,
  PAIR_MODES,
  publishError,
  SET_KINDS,
  validateItems,
  type GameSettings,
  type GameType,
  type PairItem,
  type QuestionItem,
  type SentenceItem,
  type SetItem,
  type SetKind,
  type StatementItem,
} from "@/lib/student-portal/games";
import { GamePlayer } from "../games/GamePlayer";
import { usePortalText } from "../use-student-portal";
import {
  TargetPicker,
  teacherKeys,
  useInvalidatePortal,
  useRoster,
  useTeacherId,
  type Target,
} from "./shared";

const useGamesData = () => {
  const tid = useTeacherId();
  const sets = useQuery({
    queryKey: [...teacherKeys.all(tid), "game-sets"],
    queryFn: teacherEcoApi.sets,
    enabled: Boolean(tid),
  });
  const games = useQuery({
    queryKey: [...teacherKeys.all(tid), "games"],
    queryFn: teacherEcoApi.games,
    enabled: Boolean(tid),
  });
  return { sets, games };
};
function useEcoError() {
  const { t } = usePortalText();
  return (e: unknown) =>
    toast.error(
      e instanceof Error && e.message.startsWith("form:")
        ? t(`studentEco.teacher.games.validation.${e.message.slice(5)}`)
        : t(`studentEco.errors.${ecoErrorKey(e)}`),
    );
}

/** Bloom Games no Teacher's Hub: conjuntos reutilizáveis + jogos (rascunho → prévia → publicação). */
export function TeacherGamesTab() {
  const { t, tf } = usePortalText();
  const { sets, games } = useGamesData();
  const [setEditing, setSetEditing] = useState<GameSetRow | "new" | null>(null);
  const [gameEditing, setGameEditing] = useState<GameRow | "new" | null>(null);
  if (sets.isPending || games.isPending) return <Skeleton className="h-48 w-full rounded-2xl" />;
  if (sets.isError || games.isError)
    return <p className="text-sm text-muted-foreground">{t("studentPortal.common.loadError")}</p>;
  const setById = new Map(sets.data.map((s) => [s.id, s]));
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">{t("studentEco.teacher.games.intro")}</p>
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-semibold">
            <Layers className="h-4 w-4" aria-hidden />
            {t("studentEco.teacher.games.sets")}
          </h3>
          <Button
            size="sm"
            variant="outline"
            className="rounded-full"
            onClick={() => setSetEditing("new")}
          >
            <Plus className="mr-1.5 h-4 w-4" aria-hidden />
            {t("studentEco.teacher.games.newSet")}
          </Button>
        </div>
        {sets.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("studentEco.teacher.games.noSets")}</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {sets.data.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => setSetEditing(s)}
                  className="w-full rounded-2xl border bg-card p-3 text-left hover:bg-muted/40"
                >
                  <span className="block font-semibold">{s.title}</span>
                  <span className="text-xs text-muted-foreground">
                    {t(`studentEco.teacher.games.kinds.${s.kind}`)} ·{" "}
                    {tf("studentEco.teacher.games.itemCount", { n: s.items.length })} ·{" "}
                    {compatibleTypes(s.kind)
                      .map((ty) => t(`studentEco.game.types.${ty}`))
                      .join(", ")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-semibold">
            <Gamepad2 className="h-4 w-4" aria-hidden />
            {t("studentEco.teacher.games.games")}
          </h3>
          <Button
            size="sm"
            className="rounded-full"
            disabled={sets.data.length === 0}
            onClick={() => setGameEditing("new")}
          >
            <Plus className="mr-1.5 h-4 w-4" aria-hidden />
            {t("studentEco.teacher.games.newGame")}
          </Button>
        </div>
        {games.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t(
              sets.data.length
                ? "studentEco.teacher.games.noGames"
                : "studentEco.teacher.games.createSetFirst",
            )}
          </p>
        ) : (
          <ul className="divide-y rounded-2xl border bg-card">
            {games.data.map((g) => (
              <li key={g.id}>
                <button
                  type="button"
                  onClick={() => setGameEditing(g)}
                  className="flex w-full flex-col gap-1 p-4 text-left hover:bg-muted/40 sm:flex-row sm:items-center"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{g.title}</span>
                    <span className="text-xs text-muted-foreground">
                      {t(`studentEco.game.types.${g.game_type}`)} ·{" "}
                      {setById.get(g.set_id)?.title ?? "—"}
                      {g.origin !== "manual"
                        ? ` · ${tf("studentPortal.teacher.activities.originLabel", { origin: t(`studentPortal.teacher.activities.origins.${g.origin}`) })}`
                        : ""}
                    </span>
                  </span>
                  <span
                    className={`w-fit rounded-full px-2 py-0.5 text-xs font-semibold ${g.status === "published" ? "bg-emerald-100 text-emerald-900" : "bg-muted text-muted-foreground"}`}
                  >
                    {t(`studentPortal.teacher.activities.status.${g.status}`)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {setEditing && (
        <SetDialog
          set={setEditing === "new" ? null : setEditing}
          locked={
            setEditing !== "new" &&
            games.data.some((g) => g.set_id === setEditing.id && g.status === "published")
          }
          onClose={() => setSetEditing(null)}
        />
      )}
      {gameEditing && (
        <GameDialog
          game={gameEditing === "new" ? null : gameEditing}
          sets={sets.data}
          onClose={() => setGameEditing(null)}
        />
      )}
    </div>
  );
}

// ---------- conjunto de conteúdo ----------
function SetDialog({
  set,
  locked,
  onClose,
}: {
  set: GameSetRow | null;
  /** Usado por jogo publicado: itens travados (o banco também recusa). */
  locked: boolean;
  onClose: () => void;
}) {
  const { t } = usePortalText();
  const invalidate = useInvalidatePortal();
  const onError = useEcoError();
  const [title, setTitle] = useState(set?.title ?? "");
  const [kind, setKind] = useState<SetKind>(set?.kind ?? "pairs");
  const [items, setItems] = useState<SetItem[]>(
    set?.items.length ? set.items : [emptyItem("pairs"), emptyItem("pairs")],
  );
  const save = useMutation({
    mutationFn: async () => {
      if (!title.trim()) throw new Error("form:titleRequired");
      if (set && locked) {
        await teacherEcoApi.saveSet(set.id, { title: title.trim() });
        return;
      }
      const clean = cleanItems(kind, items);
      const err = validateItems(kind, clean);
      if (err) throw new Error(`form:${err}`);
      await teacherEcoApi.saveSet(set?.id ?? null, { title: title.trim(), kind, items: clean });
    },
    onSuccess: () => {
      toast.success(t("studentPortal.common.saved"));
      void invalidate();
      onClose();
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: () => teacherEcoApi.deleteSet(set!.id),
    onSuccess: () => {
      void invalidate();
      onClose();
    },
    onError,
  });
  const update = (i: number, patch: Partial<SetItem>) =>
    setItems(items.map((it, j) => (j === i ? ({ ...it, ...patch } as SetItem) : it)));
  const changeKind = (k: SetKind) => {
    setKind(k);
    setItems([emptyItem(k), emptyItem(k)]);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("studentEco.teacher.games.setDialog")}</DialogTitle>
          <DialogDescription>{t("studentEco.teacher.games.setHint")}</DialogDescription>
        </DialogHeader>
        {locked && (
          <p
            role="status"
            className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
          >
            {t("studentEco.teacher.games.setLockedHint")}
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="set-title">{t("studentPortal.teacher.lessons.titleLabel")}</Label>
            <Input
              id="set-title"
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="set-kind">{t("studentEco.teacher.games.kind")}</Label>
            <select
              id="set-kind"
              value={kind}
              disabled={Boolean(set)}
              onChange={(e) => changeKind(e.target.value as SetKind)}
              className="h-10 w-full rounded-md border bg-background px-3 text-sm"
            >
              {SET_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`studentEco.teacher.games.kinds.${k}`)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <fieldset disabled={locked} className="contents">
          <ol className="space-y-2">
            {items.map((it, i) => (
              <li key={it.id} className="flex items-start gap-2 rounded-xl border p-2">
                <span className="mt-2 w-6 text-right text-xs text-muted-foreground">{i + 1}</span>
                <div className="grid flex-1 gap-2 sm:grid-cols-2">
                  {kind === "pairs" && (
                    <>
                      <Input
                        aria-label={t("studentEco.teacher.games.term")}
                        placeholder={t("studentEco.teacher.games.term")}
                        maxLength={200}
                        value={(it as PairItem).term}
                        onChange={(e) => update(i, { term: e.target.value })}
                      />
                      <Input
                        aria-label={t("studentEco.teacher.games.match")}
                        placeholder={t("studentEco.teacher.games.match")}
                        maxLength={200}
                        value={(it as PairItem).match ?? ""}
                        onChange={(e) => update(i, { match: e.target.value })}
                      />
                      <Input
                        className="sm:col-span-2"
                        type="url"
                        aria-label={t("studentEco.teacher.games.imageUrl")}
                        placeholder={t("studentEco.teacher.games.imageUrl")}
                        value={(it as PairItem).image_url ?? ""}
                        onChange={(e) => update(i, { image_url: e.target.value })}
                      />
                    </>
                  )}
                  {kind === "questions" && (
                    <div className="space-y-2 sm:col-span-2">
                      <Input
                        aria-label={t("studentPortal.teacher.activities.prompt")}
                        placeholder={t("studentPortal.teacher.activities.prompt")}
                        maxLength={500}
                        value={(it as QuestionItem).prompt}
                        onChange={(e) => update(i, { prompt: e.target.value })}
                      />
                      {(it as QuestionItem).options.map((o, oi) => (
                        <div key={oi} className="flex items-center gap-2">
                          <input
                            type="radio"
                            name={`correct-${it.id}`}
                            checked={(it as QuestionItem).correct === oi}
                            onChange={() => update(i, { correct: oi })}
                            aria-label={t("studentPortal.teacher.activities.correct")}
                          />
                          <Input
                            aria-label={`${t("studentPortal.teacher.activities.option").replace("{n}", String(oi + 1))}`}
                            maxLength={200}
                            value={o}
                            onChange={(e) =>
                              update(i, {
                                options: (it as QuestionItem).options.map((x, xi) =>
                                  xi === oi ? e.target.value : x,
                                ),
                              })
                            }
                          />
                          {(it as QuestionItem).options.length > 2 && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label={t("studentPortal.common.delete")}
                              onClick={() => {
                                const q = it as QuestionItem;
                                const options = q.options.filter((_, xi) => xi !== oi);
                                update(i, {
                                  options,
                                  correct: Math.min(
                                    q.correct > oi ? q.correct - 1 : q.correct,
                                    options.length - 1,
                                  ),
                                });
                              }}
                            >
                              <Trash2 className="h-4 w-4" aria-hidden />
                            </Button>
                          )}
                        </div>
                      ))}
                      {(it as QuestionItem).options.length < 6 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            update(i, { options: [...(it as QuestionItem).options, ""] })
                          }
                        >
                          <Plus className="mr-1 h-4 w-4" aria-hidden />
                          {t("studentPortal.teacher.activities.addOption")}
                        </Button>
                      )}
                    </div>
                  )}
                  {kind === "sentences" && (
                    <>
                      <Input
                        aria-label={t("studentEco.teacher.games.sentence")}
                        placeholder={t("studentEco.teacher.games.sentence")}
                        maxLength={300}
                        value={(it as SentenceItem).text}
                        onChange={(e) => update(i, { text: e.target.value })}
                      />
                      <Input
                        aria-label={t("studentEco.game.hint")}
                        placeholder={t("studentEco.teacher.games.hintOptional")}
                        maxLength={200}
                        value={(it as SentenceItem).hint ?? ""}
                        onChange={(e) => update(i, { hint: e.target.value })}
                      />
                    </>
                  )}
                  {kind === "statements" && (
                    <>
                      <Input
                        aria-label={t("studentEco.teacher.games.statement")}
                        placeholder={t("studentEco.teacher.games.statement")}
                        maxLength={300}
                        value={(it as StatementItem).text}
                        onChange={(e) => update(i, { text: e.target.value })}
                      />
                      <select
                        aria-label={t("studentPortal.teacher.activities.correct")}
                        value={String((it as StatementItem).value)}
                        onChange={(e) => update(i, { value: e.target.value === "true" })}
                        className="h-10 rounded-md border bg-background px-3 text-sm"
                      >
                        <option value="true">{t("studentEco.game.true")}</option>
                        <option value="false">{t("studentEco.game.false")}</option>
                      </select>
                    </>
                  )}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t("studentPortal.common.delete")}
                  disabled={items.length <= 1}
                  onClick={() => setItems(items.filter((_, j) => j !== i))}
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                </Button>
              </li>
            ))}
          </ol>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-fit"
            disabled={items.length >= 60}
            onClick={() => setItems([...items, emptyItem(kind)])}
          >
            <Plus className="mr-1.5 h-4 w-4" aria-hidden />
            {t("studentEco.teacher.games.addItem")}
          </Button>
        </fieldset>
        {kind === "pairs" && (
          <p className="text-xs text-muted-foreground">{t("studentEco.teacher.games.imageHint")}</p>
        )}
        <DialogFooter className="gap-2">
          {set && (
            <Button
              variant="ghost"
              className="mr-auto text-destructive"
              disabled={remove.isPending || locked}
              onClick={() =>
                globalThis.confirm(t("studentEco.teacher.games.deleteSetConfirm")) &&
                remove.mutate()
              }
            >
              <Trash2 className="mr-1.5 h-4 w-4" aria-hidden />
              {t("studentPortal.common.delete")}
            </Button>
          )}
          <Button disabled={save.isPending} onClick={() => save.mutate()}>
            {t("studentPortal.common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------- jogo ----------
function GameDialog({
  game,
  sets,
  onClose,
}: {
  game: GameRow | null;
  sets: GameSetRow[];
  onClose: () => void;
}) {
  const { t, tf, fmtDateTime } = usePortalText();
  const tid = useTeacherId();
  const roster = useRoster();
  const invalidate = useInvalidatePortal();
  const onError = useEcoError();
  const locked = Boolean(game && game.status !== "draft");
  const [form, setForm] = useState({
    title: game?.title ?? "",
    instructions: game?.instructions ?? "",
    set_id: game?.set_id ?? sets[0]?.id ?? "",
    game_type: (game?.game_type ?? compatibleTypes(sets[0]?.kind ?? "pairs")[0]) as GameType,
    max_attempts: game?.settings.max_attempts ? String(game.settings.max_attempts) : "",
    item_limit: game?.settings.item_limit ? String(game.settings.item_limit) : "",
    // gabarito ao final: desligado por padrão (o professor decide liberar)
    show_answers: game?.settings.show_answers ?? false,
    pair_mode: game?.settings.pair_mode ?? "",
    due_at: game?.due_at ? game.due_at.slice(0, 16) : "",
  });
  const [targets, setTargets] = useState<Target[]>([]);
  const [preview, setPreview] = useState(0);
  const set = sets.find((s) => s.id === form.set_id);
  const assignments = useQuery({
    queryKey: [...teacherKeys.all(tid), "game-assign", game?.id],
    queryFn: () => teacherEcoApi.gameAssignments(game!.id),
    enabled: Boolean(game),
  });
  const attempts = useQuery({
    queryKey: [...teacherKeys.all(tid), "game-attempts", game?.id],
    queryFn: () => teacherEcoApi.attempts(game!.id),
    enabled: Boolean(game),
  });
  useEffect(() => {
    if (assignments.data)
      setTargets(assignments.data.map((a) => ({ student_id: a.student_id, class_id: a.class_id })));
  }, [assignments.data]);

  const settings = (): GameSettings => ({
    ...(form.max_attempts
      ? { max_attempts: Math.min(20, Math.max(1, Number(form.max_attempts))) }
      : {}),
    ...(form.item_limit ? { item_limit: Math.min(30, Math.max(2, Number(form.item_limit))) } : {}),
    show_answers: form.show_answers,
    ...(form.pair_mode && set?.kind === "pairs"
      ? { pair_mode: form.pair_mode as GameSettings["pair_mode"] }
      : {}),
  });
  const persist = async (status?: GameRow["status"], copy = false) => {
    if (!form.title.trim()) throw new Error("form:titleRequired");
    if (!set || !isCompatible(form.game_type, set.kind)) throw new Error("form:incompatible");
    if (status === "published") {
      const err = publishError(form.game_type, set.kind, set.items);
      if (err) throw new Error(`form:${err}`);
    }
    const base = {
      title: form.title.trim(),
      instructions: form.instructions.trim() || null,
      due_at: form.due_at ? new Date(form.due_at).toISOString() : null,
    };
    let id = game?.id ?? null;
    if (!id || copy) {
      id = await teacherEcoApi.createGame({
        ...base,
        title: copy
          ? `${base.title} (${t("studentEco.teacher.games.copy")})`.slice(0, 200)
          : base.title,
        set_id: set.id,
        game_type: form.game_type,
        settings: settings(),
        origin: game?.origin ?? "manual",
      });
    } else {
      await teacherEcoApi.updateGame(
        id,
        locked
          ? // publicado: só a exibição do gabarito pode mudar nas configurações
            { ...base, settings: { ...game!.settings, show_answers: form.show_answers } }
          : { ...base, set_id: set.id, game_type: form.game_type, settings: settings() },
      );
    }
    await teacherPortalWrites.syncAssignments(
      "student_game_assignments",
      "game_id",
      id,
      copy ? [] : (assignments.data ?? []),
      targets,
    );
    if (status && !copy) await teacherEcoApi.updateGame(id, { status });
  };
  const save = useMutation({
    mutationFn: (a: { status?: GameRow["status"]; copy?: boolean }) => persist(a.status, a.copy),
    onSuccess: () => {
      toast.success(t("studentPortal.common.saved"));
      void invalidate();
      onClose();
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: () => teacherEcoApi.deleteGame(game!.id),
    onSuccess: () => {
      void invalidate();
      onClose();
    },
    onError,
  });
  const built = useMemo(
    () =>
      preview && set && isCompatible(form.game_type, set.kind)
        ? buildGame(form.game_type, set.kind, set.items, settings())
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [preview],
  );
  const studentName = new Map((roster.data?.students ?? []).map((s) => [s.id, s.full_name]));
  const field = "h-10 w-full rounded-md border bg-background px-3 text-sm";

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("studentEco.teacher.games.gameDialog")}</DialogTitle>
          <DialogDescription>
            {locked
              ? t("studentEco.teacher.games.lockedHint")
              : t("studentEco.teacher.games.approvalHint")}
          </DialogDescription>
        </DialogHeader>
        {built ? (
          <div className="space-y-3 rounded-2xl bg-[#FAF6F0] p-3 sm:p-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold">{t("studentEco.teacher.games.previewing")}</p>
              <Button size="sm" variant="ghost" onClick={() => setPreview(0)}>
                {t("studentPortal.common.close")}
              </Button>
            </div>
            <GamePlayer
              key={preview}
              type={built.type}
              payload={built.payload}
              total={built.total}
              engine={localEngine(built)}
              canRetry
              onRetry={() => setPreview((n) => n + 1)}
            />
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="game-title">{t("studentPortal.teacher.lessons.titleLabel")}</Label>
              <Input
                id="game-title"
                maxLength={200}
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="game-instr">
                {t("studentPortal.teacher.activities.instructions")}
              </Label>
              <Textarea
                id="game-instr"
                rows={2}
                maxLength={2000}
                value={form.instructions}
                placeholder={t(`studentEco.game.howTo.${form.game_type}`)}
                onChange={(e) => setForm({ ...form, instructions: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="game-set">{t("studentEco.teacher.games.set")}</Label>
              <select
                id="game-set"
                className={field}
                disabled={locked}
                value={form.set_id}
                onChange={(e) => {
                  const s = sets.find((x) => x.id === e.target.value);
                  setForm({
                    ...form,
                    set_id: e.target.value,
                    game_type:
                      s && !isCompatible(form.game_type, s.kind)
                        ? compatibleTypes(s.kind)[0]
                        : form.game_type,
                  });
                }}
              >
                {sets.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title} · {t(`studentEco.teacher.games.kinds.${s.kind}`)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="game-type">{t("studentEco.teacher.games.type")}</Label>
              <select
                id="game-type"
                className={field}
                disabled={locked}
                value={form.game_type}
                onChange={(e) => setForm({ ...form, game_type: e.target.value as GameType })}
              >
                {compatibleTypes(set?.kind ?? "pairs").map((ty) => (
                  <option key={ty} value={ty}>
                    {t(`studentEco.game.types.${ty}`)}
                  </option>
                ))}
              </select>
              {form.game_type === "quiz" && set?.kind === "pairs" && (
                <p className="text-xs text-muted-foreground">
                  {publishError("quiz", "pairs", set.items)
                    ? t("studentEco.teacher.games.validation.quizNeedsTextAnswers")
                    : t("studentEco.teacher.games.quizTextOnlyHint")}
                </p>
              )}
            </div>
            {set?.kind === "pairs" && (
              <div className="space-y-1.5">
                <Label htmlFor="game-mode">{t("studentEco.teacher.games.pairMode")}</Label>
                <select
                  id="game-mode"
                  className={field}
                  disabled={locked}
                  value={form.pair_mode}
                  onChange={(e) => setForm({ ...form, pair_mode: e.target.value })}
                >
                  <option value="">—</option>
                  {PAIR_MODES.map((m) => (
                    <option key={m} value={m}>
                      {t(`studentEco.teacher.games.pairModes.${m}`)}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="game-attempts">{t("studentEco.teacher.games.maxAttempts")}</Label>
              <Input
                id="game-attempts"
                type="number"
                min={1}
                max={20}
                disabled={locked}
                placeholder={t("studentEco.teacher.games.unlimited")}
                value={form.max_attempts}
                onChange={(e) => setForm({ ...form, max_attempts: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="game-limit">{t("studentEco.teacher.games.itemLimit")}</Label>
              <Input
                id="game-limit"
                type="number"
                min={2}
                max={30}
                disabled={locked}
                placeholder={t("studentEco.teacher.games.allItems")}
                value={form.item_limit}
                onChange={(e) => setForm({ ...form, item_limit: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="game-due">{t("studentPortal.teacher.activities.due")}</Label>
              <Input
                id="game-due"
                type="datetime-local"
                value={form.due_at}
                onChange={(e) => setForm({ ...form, due_at: e.target.value })}
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label className="flex items-center gap-2 font-normal">
                <Checkbox
                  checked={form.show_answers}
                  onCheckedChange={(v) => setForm({ ...form, show_answers: v === true })}
                />
                {t("studentEco.teacher.games.showAnswers")}
              </Label>
              <p className="text-xs text-muted-foreground">
                {t("studentEco.teacher.games.showAnswersHint")}
              </p>
            </div>
            <div className="space-y-2 sm:col-span-2">
              <p className="text-sm font-semibold">
                {t("studentPortal.teacher.activities.assign")}
              </p>
              <TargetPicker
                students={roster.data?.students ?? []}
                classes={roster.data?.classes ?? []}
                value={targets}
                onChange={setTargets}
              />
              <p className="text-xs text-muted-foreground">
                {t("studentEco.teacher.games.lessonLinkHint")}
              </p>
            </div>
            {game && (
              <div className="space-y-2 sm:col-span-2">
                <p className="text-sm font-semibold">{t("studentEco.teacher.games.results")}</p>
                {(attempts.data ?? []).length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t("studentEco.teacher.games.noResults")}
                  </p>
                ) : (
                  <>
                    <AttemptSummary attempts={attempts.data ?? []} names={studentName} />
                    <ul className="divide-y rounded-xl border text-sm">
                      {(attempts.data ?? []).map((a) => (
                        <li
                          key={a.id}
                          className="flex flex-wrap items-center justify-between gap-2 p-2"
                        >
                          <span>
                            {studentName.get(a.student_id) ?? "—"} ·{" "}
                            {tf("studentEco.games.attemptN", { n: a.attempt_no })}
                            {a.answers_known && (
                              <span
                                title={t("studentEco.teacher.games.afterAnswersHint")}
                                className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900"
                              >
                                {t("studentEco.teacher.games.afterAnswers")}
                              </span>
                            )}
                          </span>
                          <span className="text-muted-foreground">
                            {a.status === "completed"
                              ? `${Math.round(Number(a.score ?? 0))}% · ${tf("studentEco.game.resultLine", { correct: a.correct_count, total: a.total_items, errors: a.error_count })} · ${fmtDateTime(a.finished_at)}`
                              : t("studentEco.games.inProgress")}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
          </div>
        )}
        {!built && (
          <DialogFooter className="flex-wrap gap-2">
            {game && game.status === "draft" && (
              <Button
                variant="ghost"
                className="mr-auto text-destructive"
                disabled={remove.isPending}
                onClick={() =>
                  globalThis.confirm(t("studentEco.teacher.games.deleteConfirm")) && remove.mutate()
                }
              >
                <Trash2 className="mr-1.5 h-4 w-4" aria-hidden />
                {t("studentPortal.common.delete")}
              </Button>
            )}
            <Button variant="outline" disabled={!set} onClick={() => setPreview((n) => n + 1)}>
              <Eye className="mr-1.5 h-4 w-4" aria-hidden />
              {t("studentEco.teacher.games.preview")}
            </Button>
            {game && (
              <Button
                variant="outline"
                disabled={save.isPending}
                onClick={() => save.mutate({ copy: true })}
              >
                <Copy className="mr-1.5 h-4 w-4" aria-hidden />
                {t("studentEco.teacher.games.duplicate")}
              </Button>
            )}
            <Button variant="outline" disabled={save.isPending} onClick={() => save.mutate({})}>
              {t(game ? "studentPortal.common.save" : "studentPortal.teacher.lessons.saveDraft")}
            </Button>
            {game?.status === "published" ? (
              <Button
                disabled={save.isPending}
                onClick={() => save.mutate({ status: "unpublished" })}
              >
                {t("studentPortal.common.unpublish")}
              </Button>
            ) : (
              <Button
                disabled={save.isPending}
                onClick={() => save.mutate({ status: "published" })}
              >
                {t(
                  game?.status === "unpublished"
                    ? "studentPortal.teacher.activities.republish"
                    : "studentPortal.common.publish",
                )}
              </Button>
            )}
            {game?.status === "unpublished" && (attempts.data ?? []).length === 0 && (
              <Button
                variant="ghost"
                disabled={save.isPending}
                onClick={() => save.mutate({ status: "draft" })}
              >
                {t("studentPortal.teacher.activities.backToDraft")}
              </Button>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Por aluno: número de tentativas e primeira, última e melhor nota (tentativas concluídas). */
function AttemptSummary({
  attempts,
  names,
}: {
  attempts: GameAttemptRow[];
  names: Map<string, string>;
}) {
  const { t, tf } = usePortalText();
  const byStudent = new Map<string, GameAttemptRow[]>();
  for (const a of attempts)
    if (a.status === "completed")
      byStudent.set(a.student_id, [...(byStudent.get(a.student_id) ?? []), a]);
  if (byStudent.size === 0) return null;
  const pct = (v: number | null) => Math.round(Number(v ?? 0));
  return (
    <div className="rounded-xl border bg-muted/30 p-2 text-sm">
      <p className="mb-1 text-xs font-semibold text-muted-foreground">
        {t("studentEco.teacher.games.summary")}
      </p>
      <ul className="space-y-1">
        {[...byStudent.entries()].map(([studentId, list]) => {
          const s = summarizeAttempts(list);
          return (
            <li key={studentId} className="flex flex-wrap items-center justify-between gap-2">
              <span>{names.get(studentId) ?? "—"}</span>
              <span className="text-muted-foreground">
                {tf("studentEco.teacher.games.summaryLine", {
                  n: s.attempts,
                  first: pct(s.first),
                  last: pct(s.last),
                  best: pct(s.best),
                })}
                {s.bestWithAnswers && (
                  <span
                    title={t("studentEco.teacher.games.afterAnswersHint")}
                    className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900"
                  >
                    {t("studentEco.teacher.games.afterAnswers")}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
