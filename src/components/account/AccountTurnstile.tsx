import { useLanguage } from "@/hooks/use-language";
import type { TurnstileController } from "@/hooks/use-turnstile";

/** Turnstile host for the profile security forms (same widget and retry as /auth); nothing when not configured. */
export function AccountTurnstile({ controller }: { controller: TurnstileController }) {
  const { t } = useLanguage();
  if (!controller.enabled) return null;
  return (
    <div className="space-y-2">
      <div ref={controller.containerRef} className="flex justify-center empty:hidden" />
      {controller.status === "error" && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-center gap-2 rounded-xl bg-rose-50 p-2.5 text-center text-xs font-semibold text-rose-800"
        >
          <span>{t("authCaptcha.error")}</span>
          <button
            type="button"
            onClick={controller.reset}
            className="cursor-pointer underline underline-offset-2"
          >
            {t("authCaptcha.retry")}
          </button>
        </div>
      )}
    </div>
  );
}
