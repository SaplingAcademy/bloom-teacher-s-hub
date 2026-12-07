import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLanguage } from "@/hooks/use-language";
import { showsMeetingLinkField } from "@/lib/lesson-delivery";

type Props = {
  id: string;
  mode: string;
  value: string;
  onChange: (value: string) => void;
};

/**
 * Optional call link for one lesson slot. Online: editable field. In person: no field (the
 * value stays in the slot untouched, so switching back to Online reuses it).
 */
export function MeetingLinkField({ id, mode, value, onChange }: Props) {
  const { t } = useLanguage();
  if (!showsMeetingLinkField(mode)) {
    return (
      <p className="text-xs text-muted-foreground" data-testid="meeting-link-in-person">
        {t("lessonDelivery.inPersonHint")}
        {value.trim() ? ` ${t("lessonDelivery.keptLinkHint")}` : ""}
      </p>
    );
  }
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs font-semibold text-foreground select-none">
        {t("lessonDelivery.meetingLink")}{" "}
        <span className="font-normal text-muted-foreground">{t("lessonDelivery.optional")}</span>
      </Label>
      <Input
        id={id}
        inputMode="url"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="https://meet.google.com/..."
        className="h-10 rounded-xl border-border bg-white"
      />
    </div>
  );
}
