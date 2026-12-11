import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { ColorSelector } from "@/components/bloom/ColorSelector";
import { studentColorSaver } from "@/lib/student-color";

/**
 * Student identification color with instant autosave (hub › Configurações).
 * Its own state: a click repaints only this field (not the whole students page); the color is saved
 * in the background by the student's session saver (students.color_key only, latest choice wins).
 * Leaving the field (other student, other page) sends a pending choice right away.
 */
export function StudentColorField({
  teacherId, studentId, savedColor, label, savingLabel, errorLabel, retryLabel, onPreview,
}: {
  teacherId: string;
  studentId: string;
  savedColor: string;
  label: string;
  savingLabel: string;
  errorLabel: string;
  retryLabel: string;
  /** Low-priority propagation of the chosen color to the rest of the page (e.g. the students list). */
  onPreview: (color: string) => void;
}) {
  const entry = useMemo(() => studentColorSaver(teacherId, studentId, savedColor), [teacherId, studentId]);
  const [color, setColor] = useState(() => entry.saver.desired);
  const [status, setStatus] = useState(entry.status);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    setColor(entry.saver.desired);
    setStatus(entry.status);
    setFailed(null);
    const unsubscribe = entry.subscribe({
      status: setStatus,
      failed: (lastConfirmed, failedColor) => { setColor(lastConfirmed); setFailed(failedColor); },
    });
    return () => { unsubscribe(); entry.saver.flushNow(); };
  }, [entry]);

  const choose = (next: string) => {
    setColor(next);
    setFailed(null);
    entry.saver.request(next);
    onPreview(next);
  };

  return (
    <div data-testid="student-color-autosave">
      <ColorSelector value={color} onChange={choose} label={label} />
      <div aria-live="polite" className="mt-1.5 min-h-[1.125rem] text-[0.6875rem]">
        {status === "saving" && (
          <span data-testid="student-color-saving" className="inline-flex items-center gap-1 text-muted-foreground">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> {savingLabel}
          </span>
        )}
        {failed && status !== "saving" && (
          <span data-testid="student-color-error" className="inline-flex flex-wrap items-center gap-1.5 text-destructive">
            {errorLabel}
            <button type="button" className="font-semibold underline underline-offset-2 cursor-pointer" onClick={() => choose(failed)}>
              {retryLabel}
            </button>
          </span>
        )}
      </div>
    </div>
  );
}
