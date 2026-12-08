import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useGamesText } from "../shared";

/** Add / edit / remove / reorder rows of any game content list. */
export function ItemList<T extends { id: string }>({
  items,
  onChange,
  make,
  addLabel,
  max,
  min = 0,
  issueAt,
  children,
}: {
  items: T[];
  onChange: (items: T[]) => void;
  make: () => T;
  addLabel: string;
  max: number;
  min?: number;
  issueAt: (index: number) => string | null;
  children: (item: T, patch: (p: Partial<T>) => void, index: number) => ReactNode;
}) {
  const { g, gf } = useGamesText();
  const move = (i: number, d: number) => {
    const next = items.slice();
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };
  return (
    <div className="space-y-3">
      <ol className="space-y-3">
        {items.map((item, i) => {
          const issue = issueAt(i);
          return (
            <li
              key={item.id}
              data-testid="game-item-row"
              className={cn(
                "rounded-2xl border bg-card p-3 sm:p-4",
                issue ? "border-rose-300 bg-rose-50/40" : "border-border/70",
              )}
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-secondary text-xs font-bold text-[#163020]">
                  {i + 1}
                </span>
                <div className="flex items-center gap-0.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                    aria-label={`${g("editor.moveUp")} ${i + 1}`}
                  >
                    <ArrowUp className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    disabled={i === items.length - 1}
                    onClick={() => move(i, 1)}
                    aria-label={`${g("editor.moveDown")} ${i + 1}`}
                  >
                    <ArrowDown className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                    disabled={items.length <= min}
                    onClick={() => onChange(items.filter((_, k) => k !== i))}
                    aria-label={`${g("editor.remove")} ${i + 1}`}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </Button>
                </div>
              </div>
              {children(
                item,
                (p) => onChange(items.map((x, k) => (k === i ? { ...x, ...p } : x))),
                i,
              )}
              {issue && (
                <p className="mt-2 text-xs font-semibold text-rose-700" role="status">
                  {gf("editor.itemPrefix", { n: i + 1 })}
                  {issue}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      <Button
        type="button"
        variant="outline"
        className="rounded-full"
        disabled={items.length >= max}
        onClick={() => onChange([...items, make()])}
      >
        <Plus className="mr-1.5 h-4 w-4" aria-hidden />
        {addLabel}
      </Button>
    </div>
  );
}
