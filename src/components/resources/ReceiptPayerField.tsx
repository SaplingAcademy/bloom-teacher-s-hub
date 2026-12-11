import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { GraduationCap, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface StudentOption {
  id: string;
  name: string;
}

const fold = (v: string) => v.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/**
 * "Nome" field of the receipt: free text for any payer, with the teacher's registered students
 * offered as suggestions (combobox). Picking a student links it (contract payer and Finance amount
 * suggestion); typing never links or unlinks anything by itself.
 */
export function ReceiptPayerField({
  id,
  value,
  onChange,
  students,
  linkedName,
  onPick,
  onUnlink,
  placeholder,
  listLabel,
  linkedLabel,
  unlinkLabel,
  invalid,
  describedBy,
  maxLength,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  students: StudentOption[];
  /** Name of the linked registered student, or null for a manual payer. */
  linkedName: string | null;
  onPick: (studentId: string) => void;
  onUnlink: () => void;
  placeholder: string;
  listLabel: string;
  linkedLabel: string;
  unlinkLabel: string;
  invalid: boolean;
  describedBy?: string;
  maxLength: number;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const options = useMemo(() => {
    const q = fold(value.trim());
    const list = q ? students.filter((s) => fold(s.name).includes(q)) : students;
    // Nothing to suggest once the field already holds exactly a student's name.
    if (list.length === 1 && fold(list[0].name) === q) return [];
    return list.slice(0, 8);
  }, [students, value]);
  const expanded = open && options.length > 0;

  const pick = (studentId: string) => {
    setOpen(false);
    onPick(studentId);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return setOpen(true);
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (options.length ? (i + step + options.length) % options.length : 0));
    } else if (e.key === "Enter" && expanded && options[active]) {
      e.preventDefault();
      pick(options[active].id);
    } else if (e.key === "Escape" && expanded) {
      e.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <div className="relative">
      <Input
        id={id}
        role="combobox"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={
          expanded && options[active] ? `${listId}-${options[active].id}` : undefined
        }
        aria-invalid={invalid}
        aria-describedby={describedBy}
        autoComplete="off"
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        onChange={(e) => {
          onChange(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        className={cn("h-10 rounded-xl text-sm", invalid && "border-destructive")}
      />
      {expanded && (
        <ul
          id={listId}
          role="listbox"
          aria-label={listLabel}
          className="absolute inset-x-0 top-full z-20 mt-1 max-h-60 overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-[var(--shadow-lg)]"
        >
          {options.map((s, i) => (
            <li
              key={s.id}
              id={`${listId}-${s.id}`}
              role="option"
              aria-selected={i === active}
              // mousedown keeps the input focused so the pick happens before the blur closes the list.
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(s.id)}
              className={cn(
                "flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm",
                i === active ? "bg-secondary text-foreground" : "text-foreground/90",
              )}
            >
              <GraduationCap
                className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <span className="truncate">{s.name}</span>
            </li>
          ))}
        </ul>
      )}
      {linkedName && (
        <span className="mt-1.5 inline-flex max-w-full items-center gap-1 rounded-full bg-primary/10 py-0.5 pl-2.5 pr-1 text-[0.6875rem] font-semibold text-primary">
          <GraduationCap className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="truncate">{linkedLabel.replace("{name}", linkedName)}</span>
          <button
            type="button"
            onClick={onUnlink}
            aria-label={unlinkLabel}
            title={unlinkLabel}
            className="inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </span>
      )}
    </div>
  );
}
