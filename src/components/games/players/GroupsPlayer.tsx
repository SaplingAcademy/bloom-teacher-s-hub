import { useState } from "react";
import { Check, X } from "lucide-react";
import { shuffle } from "@/lib/games/random";
import { cn } from "@/lib/utils";
import {
  CheckError,
  EmptyGame,
  ResultCard,
  useChecker,
  useGamesText,
  type PlayerProps,
} from "../shared";

/**
 * Tap an item, then a group (works on phones); desktop can also drag an item onto a group.
 * A wrong placement counts as a miss; when the game reveals answers the item goes to its right
 * group marked as wrong, otherwise it stays to try again.
 */
export function GroupsPlayer({ data, check, onRestart }: PlayerProps<"groups">) {
  const { g } = useGamesText();
  const [items] = useState(() => shuffle(data.items));
  const [selected, setSelected] = useState<string | null>(null);
  const [placed, setPlaced] = useState<Record<string, { group: string; ok: boolean }>>({});
  const [missed, setMissed] = useState<Set<string>>(new Set());
  const [flash, setFlash] = useState<string | null>(null);
  const checker = useChecker(check);
  if (!items.length || !data.groups.length) return <EmptyGame />;
  const pending = items.filter((i) => !placed[i.id]);
  if (!pending.length)
    return (
      <ResultCard correct={items.length - missed.size} total={items.length} onRestart={onRestart} />
    );

  const drop = async (itemId: string, groupId: string) => {
    if (checker.pending || placed[itemId]) return;
    setSelected(null);
    const res = await checker.run({ kind: "groups", item: itemId, group: groupId });
    if (!res) return;
    if (res.correct)
      setPlaced((p) => ({ ...p, [itemId]: { group: groupId, ok: !missed.has(itemId) } }));
    else {
      setMissed((m) => new Set(m).add(itemId));
      setFlash(groupId);
      setTimeout(() => setFlash(null), 600);
      if (typeof res.solution === "string")
        setPlaced((p) => ({ ...p, [itemId]: { group: res.solution as string, ok: false } }));
    }
  };

  return (
    <div className="space-y-5">
      <p className="text-center text-sm text-muted-foreground">{g("play.chooseGroup")}</p>
      <div className="flex flex-wrap justify-center gap-2" aria-label={g("play.remaining")}>
        {pending.map((it) => (
          <button
            key={it.id}
            type="button"
            draggable
            onDragStart={(e) => e.dataTransfer.setData("text/plain", it.id)}
            aria-pressed={selected === it.id}
            onClick={() => setSelected(selected === it.id ? null : it.id)}
            className={cn(
              "min-h-11 rounded-2xl border-2 px-4 py-2 font-bold shadow-sm transition-all focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30",
              selected === it.id
                ? "-translate-y-0.5 border-primary bg-primary text-primary-foreground"
                : "border-border bg-card hover:border-primary/50",
            )}
          >
            {it.text}
          </button>
        ))}
      </div>
      <div
        className={cn(
          "grid gap-3",
          data.groups.length <= 2
            ? "sm:grid-cols-2"
            : data.groups.length === 3
              ? "sm:grid-cols-3"
              : "sm:grid-cols-2 lg:grid-cols-3",
        )}
      >
        {data.groups.map((group) => (
          <div
            key={group.id}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const id = e.dataTransfer.getData("text/plain");
              if (id) void drop(id, group.id);
            }}
            className={cn(
              "min-h-36 rounded-3xl border-2 bg-card p-3 transition-colors",
              flash === group.id ? "border-rose-400 bg-rose-50" : "border-dashed border-primary/30",
            )}
          >
            <button
              type="button"
              disabled={!selected || checker.pending}
              onClick={() => selected && void drop(selected, group.id)}
              className={cn(
                "mb-3 w-full rounded-2xl px-3 py-2 font-outfit text-lg font-extrabold transition-colors",
                selected
                  ? "bg-[#163020] text-white hover:bg-[#163020]/90"
                  : "bg-secondary/60 text-[#163020]",
              )}
            >
              {group.name}
            </button>
            <ul className="flex flex-wrap gap-1.5">
              {items
                .filter((it) => placed[it.id]?.group === group.id)
                .map((it) => (
                  <li
                    key={it.id}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full px-3 py-1 text-sm font-semibold",
                      placed[it.id].ok
                        ? "bg-emerald-100 text-emerald-900"
                        : "bg-rose-100 text-rose-900",
                    )}
                  >
                    {placed[it.id].ok ? (
                      <Check className="h-3.5 w-3.5" aria-hidden />
                    ) : (
                      <X className="h-3.5 w-3.5" aria-hidden />
                    )}
                    {it.text}
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
      <CheckError show={checker.error} />
    </div>
  );
}
