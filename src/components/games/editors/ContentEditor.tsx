import { Check, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { crosswordSolution } from "@/lib/games/crossword";
import { newItemId } from "@/lib/games/random";
import { LIMITS, type Issue } from "@/lib/games/validate";
import type { GameContent, GameDraft, GameKind, GameSettings, Pair } from "@/lib/games/types";
import { cn } from "@/lib/utils";
import { useGamesText } from "../shared";
import { ItemList } from "./ItemList";

interface EditorProps<K extends GameKind> {
  content: GameContent<K>;
  onChange: (content: GameContent<K>) => void;
  settings: GameSettings;
  onSettings: (settings: GameSettings) => void;
  issueAt: (index: number) => string | null;
  /** Prepared draft (with generated grids) for previews of crossword / word search. */
  prepared: GameDraft;
  onRegenerate: () => void;
}

const maxOf = (kind: GameKind) => LIMITS.maxItems[kind] ?? LIMITS.maxItems.default;
const minOf = (kind: GameKind) => Math.min(1, LIMITS.minItems[kind] ?? 1);

function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("block space-y-1", className)}>
      <span className="text-xs font-semibold text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function Help({ kind }: { kind: GameKind }) {
  const { g } = useGamesText();
  const text = g(`editor.help.${kind}`);
  return text.startsWith("interactiveGames.") ? null : (
    <p className="rounded-xl bg-secondary/50 px-3 py-2 text-sm text-muted-foreground">{text}</p>
  );
}

function SettingSwitch({
  id,
  label,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-border/70 px-3 py-2">
      <Label htmlFor={id} className="text-sm font-medium">
        {label}
      </Label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

// ---------- per kind ----------
function CrosswordEditor({
  content,
  onChange,
  issueAt,
  prepared,
  onRegenerate,
}: EditorProps<"crossword">) {
  const { g } = useGamesText();
  const layout = (prepared.content as GameContent<"crossword">).layout;
  const solution = layout ? crosswordSolution(content.entries, layout) : null;
  return (
    <div className="space-y-4">
      <ItemList
        items={content.entries}
        onChange={(entries) => onChange({ ...content, entries })}
        make={() => ({ id: newItemId(), answer: "", clue: "" })}
        addLabel={g("editor.add.crossword")}
        max={maxOf("crossword")}
        min={minOf("crossword")}
        issueAt={issueAt}
      >
        {(e, patch) => (
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <Field label={g("editor.fields.answer")}>
              <Input
                value={e.answer}
                maxLength={30}
                onChange={(ev) => patch({ answer: ev.target.value })}
              />
            </Field>
            <Field label={g("editor.fields.clue")}>
              <Input
                value={e.clue}
                maxLength={300}
                onChange={(ev) => patch({ clue: ev.target.value })}
              />
            </Field>
          </div>
        )}
      </ItemList>
      {solution && (
        <div className="space-y-2 rounded-2xl border border-border/70 p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold">{g("editor.gridPreview")}</p>
            <Button type="button" size="sm" variant="ghost" onClick={onRegenerate}>
              <RefreshCw className="mr-1.5 h-4 w-4" aria-hidden />
              {g("editor.regenerate")}
            </Button>
          </div>
          <div className="overflow-x-auto">
            <div
              className="inline-grid gap-px"
              style={{ gridTemplateColumns: `repeat(${layout!.cols}, 1.5rem)` }}
              data-testid="crossword-preview"
            >
              {solution.flat().map((l, i) => (
                <span
                  key={i}
                  className={cn(
                    "flex h-6 w-6 items-center justify-center rounded-sm text-[0.7rem] font-bold",
                    l ? "border bg-white" : "",
                  )}
                >
                  {l}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function WordsearchEditor({
  content,
  onChange,
  settings,
  onSettings,
  issueAt,
  prepared,
  onRegenerate,
}: EditorProps<"wordsearch">) {
  const { g } = useGamesText();
  const layout = (prepared.content as GameContent<"wordsearch">).layout;
  return (
    <div className="space-y-4">
      <ItemList
        items={content.words}
        onChange={(words) => onChange({ ...content, words, layout: null })}
        make={() => ({ id: newItemId(), text: "" })}
        addLabel={g("editor.add.wordsearch")}
        max={maxOf("wordsearch")}
        min={minOf("wordsearch")}
        issueAt={issueAt}
      >
        {(w, patch) => (
          <Field label={g("editor.fields.word")}>
            <Input
              value={w.text}
              maxLength={30}
              onChange={(ev) => patch({ text: ev.target.value })}
            />
          </Field>
        )}
      </ItemList>
      <div className="grid gap-2 sm:grid-cols-2">
        <SettingSwitch
          id="ws-diagonal"
          label={g("editor.fields.diagonal")}
          checked={Boolean(settings.diagonal)}
          onChange={(v) => (
            onSettings({ ...settings, diagonal: v }),
            onChange({ ...content, layout: null })
          )}
        />
        <SettingSwitch
          id="ws-reverse"
          label={g("editor.fields.reverse")}
          checked={Boolean(settings.reverse)}
          onChange={(v) => (
            onSettings({ ...settings, reverse: v }),
            onChange({ ...content, layout: null })
          )}
        />
        <Field label={g("editor.fields.size")}>
          <select
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            value={settings.size ?? 0}
            onChange={(ev) => (
              onSettings({ ...settings, size: Number(ev.target.value) }),
              onChange({ ...content, layout: null })
            )}
          >
            <option value={0}>{g("editor.fields.sizeAuto")}</option>
            {[8, 10, 12, 14, 16].map((n) => (
              <option key={n} value={n}>
                {n} × {n}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {layout && (
        <div className="space-y-2 rounded-2xl border border-border/70 p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold">{g("editor.gridPreview")}</p>
            <Button type="button" size="sm" variant="ghost" onClick={onRegenerate}>
              <RefreshCw className="mr-1.5 h-4 w-4" aria-hidden />
              {g("editor.regenerate")}
            </Button>
          </div>
          <div className="overflow-x-auto">
            <div
              className="inline-grid gap-px font-mono text-xs font-bold"
              style={{ gridTemplateColumns: `repeat(${layout.size}, 1.4rem)` }}
            >
              {layout.rows.flat().map((l, i) => (
                <span
                  key={i}
                  className="flex h-[1.4rem] w-[1.4rem] items-center justify-center rounded-sm bg-secondary/50"
                >
                  {l}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PairsEditor({
  kind,
  content,
  onChange,
  issueAt,
}: EditorProps<"matching"> & { kind: "matching" | "memory" }) {
  const { g } = useGamesText();
  return (
    <ItemList
      items={content.pairs}
      onChange={(pairs) => onChange({ pairs })}
      make={(): Pair => ({ id: newItemId(), term: "", match: "" })}
      addLabel={g(`editor.add.${kind}`)}
      max={maxOf(kind)}
      min={minOf(kind)}
      issueAt={issueAt}
    >
      {(p, patch) => (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label={g("editor.fields.term")}>
            <Input
              value={p.term}
              maxLength={200}
              onChange={(ev) => patch({ term: ev.target.value })}
            />
          </Field>
          <Field label={g("editor.fields.match")}>
            <Input
              value={p.match}
              maxLength={200}
              onChange={(ev) => patch({ match: ev.target.value })}
            />
          </Field>
          <Field label={g("editor.fields.image")} className="sm:col-span-2">
            <Input
              type="url"
              inputMode="url"
              placeholder="https://"
              value={p.image_url ?? ""}
              maxLength={2000}
              onChange={(ev) => patch({ image_url: ev.target.value.trim() || null })}
            />
          </Field>
        </div>
      )}
    </ItemList>
  );
}

function QuizEditor({ content, onChange, issueAt }: EditorProps<"quiz">) {
  const { g, gf } = useGamesText();
  return (
    <ItemList
      items={content.questions}
      onChange={(questions) => onChange({ questions })}
      make={() => ({ id: newItemId(), prompt: "", options: ["", "", "", ""], correct: 0 })}
      addLabel={g("editor.add.quiz")}
      max={maxOf("quiz")}
      min={minOf("quiz")}
      issueAt={issueAt}
    >
      {(q, patch) => (
        <div className="space-y-2">
          <Field label={g("editor.fields.prompt")}>
            <Textarea
              rows={2}
              value={q.prompt}
              maxLength={500}
              onChange={(ev) => patch({ prompt: ev.target.value })}
            />
          </Field>
          <div className="grid gap-2 sm:grid-cols-2">
            {q.options.map((opt, oi) => (
              <div
                key={oi}
                className={cn(
                  "flex items-end gap-1.5 rounded-xl p-1",
                  q.correct === oi && "bg-emerald-50",
                )}
              >
                <Field label={gf("editor.fields.option", { n: oi + 1 })} className="flex-1">
                  <Input
                    value={opt}
                    maxLength={200}
                    onChange={(ev) =>
                      patch({ options: q.options.map((o, k) => (k === oi ? ev.target.value : o)) })
                    }
                  />
                </Field>
                <Button
                  type="button"
                  size="icon"
                  variant={q.correct === oi ? "default" : "outline"}
                  className="h-10 w-10 shrink-0"
                  aria-pressed={q.correct === oi}
                  aria-label={`${g("editor.fields.correct")} ${oi + 1}`}
                  onClick={() => patch({ correct: oi })}
                >
                  <Check className="h-4 w-4" aria-hidden />
                </Button>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="h-10 w-10 shrink-0"
                  disabled={q.options.length <= 2}
                  aria-label={`${g("editor.remove")} ${oi + 1}`}
                  onClick={() =>
                    patch({
                      options: q.options.filter((_, k) => k !== oi),
                      correct: q.correct === oi ? 0 : q.correct > oi ? q.correct - 1 : q.correct,
                    })
                  }
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                </Button>
              </div>
            ))}
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={q.options.length >= 6}
            onClick={() => patch({ options: [...q.options, ""] })}
          >
            <Plus className="mr-1.5 h-4 w-4" aria-hidden />
            {g("editor.fields.addOption")}
          </Button>
        </div>
      )}
    </ItemList>
  );
}

function FlashcardsEditor({ content, onChange, issueAt }: EditorProps<"flashcards">) {
  const { g } = useGamesText();
  return (
    <ItemList
      items={content.cards}
      onChange={(cards) => onChange({ cards })}
      make={() => ({ id: newItemId(), front: "", back: "" })}
      addLabel={g("editor.add.flashcards")}
      max={maxOf("flashcards")}
      min={minOf("flashcards")}
      issueAt={issueAt}
    >
      {(c, patch) => (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label={g("editor.fields.front")}>
            <Textarea
              rows={2}
              value={c.front}
              maxLength={300}
              onChange={(ev) => patch({ front: ev.target.value })}
            />
          </Field>
          <Field label={g("editor.fields.back")}>
            <Textarea
              rows={2}
              value={c.back}
              maxLength={300}
              onChange={(ev) => patch({ back: ev.target.value })}
            />
          </Field>
        </div>
      )}
    </ItemList>
  );
}

function WheelEditor({ content, onChange, settings, onSettings, issueAt }: EditorProps<"wheel">) {
  const { g } = useGamesText();
  return (
    <div className="space-y-4">
      <ItemList
        items={content.items}
        onChange={(items) => onChange({ items })}
        make={() => ({ id: newItemId(), text: "" })}
        addLabel={g("editor.add.wheel")}
        max={maxOf("wheel")}
        min={minOf("wheel")}
        issueAt={issueAt}
      >
        {(it, patch) => (
          <Field label={g("editor.fields.item")}>
            <Input
              value={it.text}
              maxLength={120}
              onChange={(ev) => patch({ text: ev.target.value })}
            />
          </Field>
        )}
      </ItemList>
      <SettingSwitch
        id="wheel-remove"
        label={g("editor.fields.removeAfterSpin")}
        checked={Boolean(settings.remove_after_spin)}
        onChange={(v) => onSettings({ ...settings, remove_after_spin: v })}
      />
    </div>
  );
}

function AnagramEditor({ content, onChange, issueAt }: EditorProps<"anagram">) {
  const { g } = useGamesText();
  return (
    <ItemList
      items={content.words}
      onChange={(words) => onChange({ words })}
      make={() => ({ id: newItemId(), word: "", hint: "" })}
      addLabel={g("editor.add.anagram")}
      max={maxOf("anagram")}
      min={minOf("anagram")}
      issueAt={issueAt}
    >
      {(w, patch) => (
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <Field label={g("editor.fields.word")}>
            <Input
              value={w.word}
              maxLength={30}
              onChange={(ev) => patch({ word: ev.target.value })}
            />
          </Field>
          <Field label={g("editor.fields.hint")}>
            <Input
              value={w.hint ?? ""}
              maxLength={200}
              onChange={(ev) => patch({ hint: ev.target.value })}
            />
          </Field>
        </div>
      )}
    </ItemList>
  );
}

function WordOrderEditor({ content, onChange, issueAt }: EditorProps<"word_order">) {
  const { g } = useGamesText();
  return (
    <ItemList
      items={content.sentences}
      onChange={(sentences) => onChange({ sentences })}
      make={() => ({ id: newItemId(), text: "", hint: "" })}
      addLabel={g("editor.add.word_order")}
      max={maxOf("word_order")}
      min={minOf("word_order")}
      issueAt={issueAt}
    >
      {(s, patch) => (
        <div className="grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Field label={g("editor.fields.sentence")}>
            <Input
              value={s.text}
              maxLength={300}
              onChange={(ev) => patch({ text: ev.target.value })}
            />
          </Field>
          <Field label={g("editor.fields.hint")}>
            <Input
              value={s.hint ?? ""}
              maxLength={200}
              onChange={(ev) => patch({ hint: ev.target.value })}
            />
          </Field>
        </div>
      )}
    </ItemList>
  );
}

function ClozeEditor({ content, onChange, issueAt }: EditorProps<"cloze">) {
  const { g } = useGamesText();
  return (
    <ItemList
      items={content.sentences}
      onChange={(sentences) => onChange({ sentences })}
      make={() => ({ id: newItemId(), text: "" })}
      addLabel={g("editor.add.cloze")}
      max={maxOf("cloze")}
      min={minOf("cloze")}
      issueAt={issueAt}
    >
      {(s, patch) => (
        <Field label={g("editor.fields.sentence")}>
          <Textarea
            rows={2}
            value={s.text}
            maxLength={500}
            placeholder="I [am|'m] from [Brazil]."
            onChange={(ev) => patch({ text: ev.target.value })}
          />
        </Field>
      )}
    </ItemList>
  );
}

function GroupsEditor({ content, onChange, issueAt }: EditorProps<"groups">) {
  const { g, gf } = useGamesText();
  const setGroups = (groups: GameContent<"groups">["groups"]) => {
    const ids = new Set(groups.map((x) => x.id));
    onChange({
      groups,
      items: content.items.map((it) =>
        ids.has(it.group) ? it : { ...it, group: groups[0]?.id ?? "" },
      ),
    });
  };
  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-2">
        {content.groups.map((grp, gi) => (
          <div key={grp.id} className="flex items-end gap-1.5">
            <Field label={gf("editor.fields.group", { n: gi + 1 })} className="flex-1">
              <Input
                value={grp.name}
                maxLength={60}
                onChange={(ev) =>
                  setGroups(
                    content.groups.map((x, k) => (k === gi ? { ...x, name: ev.target.value } : x)),
                  )
                }
              />
            </Field>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-10 w-10"
              disabled={content.groups.length <= 2}
              aria-label={`${g("editor.remove")} ${grp.name || gi + 1}`}
              onClick={() => setGroups(content.groups.filter((_, k) => k !== gi))}
            >
              <Trash2 className="h-4 w-4" aria-hidden />
            </Button>
          </div>
        ))}
      </div>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={content.groups.length >= 6}
        onClick={() => setGroups([...content.groups, { id: newItemId(), name: "" }])}
      >
        <Plus className="mr-1.5 h-4 w-4" aria-hidden />
        {g("editor.add.group")}
      </Button>
      <ItemList
        items={content.items}
        onChange={(items) => onChange({ ...content, items })}
        make={() => ({ id: newItemId(), text: "", group: content.groups[0]?.id ?? "" })}
        addLabel={g("editor.add.groups")}
        max={maxOf("groups")}
        min={minOf("groups")}
        issueAt={issueAt}
      >
        {(it, patch) => (
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label={g("editor.fields.item")}>
              <Input
                value={it.text}
                maxLength={120}
                onChange={(ev) => patch({ text: ev.target.value })}
              />
            </Field>
            <Field label={g("editor.fields.itemGroup")}>
              <select
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={it.group}
                onChange={(ev) => patch({ group: ev.target.value })}
              >
                {content.groups.map((grp, gi) => (
                  <option key={grp.id} value={grp.id}>
                    {grp.name || gf("editor.fields.group", { n: gi + 1 })}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        )}
      </ItemList>
    </div>
  );
}

function TrueFalseEditor({ content, onChange, issueAt }: EditorProps<"true_false">) {
  const { g } = useGamesText();
  return (
    <ItemList
      items={content.statements}
      onChange={(statements) => onChange({ statements })}
      make={() => ({ id: newItemId(), text: "", value: true })}
      addLabel={g("editor.add.true_false")}
      max={maxOf("true_false")}
      min={minOf("true_false")}
      issueAt={issueAt}
    >
      {(s, patch) => (
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <Field label={g("editor.fields.statement")}>
            <Input
              value={s.text}
              maxLength={300}
              onChange={(ev) => patch({ text: ev.target.value })}
            />
          </Field>
          <div className="flex gap-1" role="radiogroup" aria-label={g("editor.fields.statement")}>
            {[true, false].map((v) => (
              <Button
                key={String(v)}
                type="button"
                role="radio"
                aria-checked={s.value === v}
                variant={s.value === v ? "default" : "outline"}
                className="rounded-full"
                onClick={() => patch({ value: v })}
              >
                {g(v ? "editor.fields.true" : "editor.fields.false")}
              </Button>
            ))}
          </div>
        </div>
      )}
    </ItemList>
  );
}

/** Kind-specific content editor plus the general "reveal answers" setting. */
export function ContentEditor(props: EditorProps<GameKind> & { kind: GameKind; issues: Issue[] }) {
  const { g } = useGamesText();
  const { kind } = props;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = props as any;
  const body = {
    crossword: <CrosswordEditor {...p} />,
    wordsearch: <WordsearchEditor {...p} />,
    matching: <PairsEditor {...p} kind="matching" />,
    memory: <PairsEditor {...p} kind="memory" />,
    quiz: <QuizEditor {...p} />,
    flashcards: <FlashcardsEditor {...p} />,
    wheel: <WheelEditor {...p} />,
    anagram: <AnagramEditor {...p} />,
    word_order: <WordOrderEditor {...p} />,
    cloze: <ClozeEditor {...p} />,
    groups: <GroupsEditor {...p} />,
    true_false: <TrueFalseEditor {...p} />,
  }[kind];
  const graded = !["flashcards", "wheel", "wordsearch", "matching", "memory"].includes(kind);
  return (
    <div className="space-y-4">
      <Help kind={kind} />
      {body}
      {graded && (
        <SettingSwitch
          id="reveal-answers"
          label={g("editor.revealAnswers")}
          checked={props.settings.reveal_answers !== false}
          onChange={(v) => props.onSettings({ ...props.settings, reveal_answers: v })}
        />
      )}
    </div>
  );
}
