import { useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { useLanguage } from "@/hooks/use-language";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CALENDAR_COLOR_OPTIONS, calendarColorMeta } from "@/lib/calendar-colors";

type ColorProps = { value: string | null | undefined; onChange: (key: string | null) => void; disabled?: boolean };

/** Swatch grid; `null` = Default (inherit). Never emits "default". */
function CalendarColorSwatches({ value, onChange, disabled }: ColorProps) {
  const { t } = useLanguage();
  const current = calendarColorMeta(value) ? value : null;
  const swatch = (key: string | null, hex: string | null, label: string) => {
    const selected = current === key;
    return <button key={key ?? "default"} type="button" disabled={disabled} title={label} aria-label={label} aria-pressed={selected}
      onClick={() => onChange(key)}
      className={`relative flex h-7 w-7 items-center justify-center rounded-full border transition-all disabled:opacity-50 ${selected ? "ring-2 ring-primary ring-offset-2 ring-offset-background" : "border-border hover:scale-110"} ${hex ? "" : "bg-background"}`}
      style={hex ? { backgroundColor: hex } : undefined}>
      {selected && <Check className={`h-3.5 w-3.5 ${hex ? "text-primary-foreground" : "text-primary"}`} />}
      {!hex && !selected && <span className="h-2.5 w-2.5 rounded-full bg-primary/40" />}
    </button>;
  };
  return <div className="flex flex-wrap gap-2" role="group" aria-label={t("calendarUi.calendarColor")}>
    {swatch(null, null, t("calendarUi.colorDefault"))}
    {CALENDAR_COLOR_OPTIONS.map((key) => swatch(key, calendarColorMeta(key)!.swatchHex, t(`calendarUi.color_${key}`)))}
  </div>;
}

/** Always-open swatch picker (forms). */
export function CalendarColorPicker({ value, onChange, disabled, id }: ColorProps & { id?: string }) {
  const { t } = useLanguage();
  return <div className="space-y-2" id={id}>
    <Label className="text-xs font-semibold">{t("calendarUi.calendarColor")}</Label>
    <CalendarColorSwatches value={value} onChange={onChange} disabled={disabled} />
  </div>;
}

/**
 * Compact variant: label + current color; the same swatches open in a popover on demand.
 * Picking a color calls the same `onChange` and closes the popover.
 */
export function CalendarColorDropdown({ value, onChange, disabled, hint }: ColorProps & { hint?: string }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const meta = calendarColorMeta(value);
  const key = meta ? value! : null;
  const name = key ? t(`calendarUi.color_${key}`) : t("calendarUi.colorDefault");
  return <div className="flex items-center justify-between gap-3" data-testid="calendar-color-dropdown">
    <span className="text-xs font-medium text-muted-foreground">{t("calendarUi.calendarColor")}</span>
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" disabled={disabled}
          aria-label={`${t("calendarUi.calendarColor")}: ${name}`}
          className="inline-flex h-8 items-center gap-2 rounded-full border border-border bg-background pl-1.5 pr-2.5 text-xs font-semibold text-foreground transition-colors hover:bg-secondary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50">
          <span className={`flex h-5 w-5 items-center justify-center rounded-full border ${meta ? "border-transparent" : "border-border bg-background"}`}
            style={meta ? { backgroundColor: meta.swatchHex } : undefined} aria-hidden="true">
            {!meta && <span className="h-2 w-2 rounded-full bg-primary/40" />}
          </span>
          {name}
          <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-auto max-w-[min(18rem,calc(100vw-2rem))] space-y-2 rounded-xl p-3">
        <CalendarColorSwatches value={value} disabled={disabled} onChange={(next) => { onChange(next); setOpen(false); }} />
        {hint && <p className="text-[0.6875rem] text-muted-foreground">{hint}</p>}
      </PopoverContent>
    </Popover>
  </div>;
}
