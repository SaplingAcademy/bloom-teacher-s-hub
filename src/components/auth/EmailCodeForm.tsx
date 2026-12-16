import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from "react";
import { Loader2, ShieldCheck } from "lucide-react";
import { useLanguage } from "@/hooks/use-language";
import { cn } from "@/lib/utils";
import {
  SIGNUP_CODE_LENGTH,
  normalizeSignupCode,
  verifySignupCode,
  type SignupCodeError,
} from "@/lib/email-otp";

const EMPTY = Array.from({ length: SIGNUP_CODE_LENGTH }, () => "");

/**
 * Six-digit e-mail confirmation code (Supabase e-mail OTP). Typing, pasting the whole code or the
 * phone's one-time-code suggestion all fill the boxes; a complete code is confirmed once.
 */
export function EmailCodeForm({ email, onVerified }: { email: string; onVerified: () => void }) {
  const { t } = useLanguage();
  const [digits, setDigits] = useState<string[]>(EMPTY);
  const [status, setStatus] = useState<"idle" | "verifying" | "verified">("idle");
  const [error, setError] = useState<SignupCodeError | "incomplete" | null>(null);
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const submitting = useRef(false);
  const lastTried = useRef("");

  useEffect(() => {
    inputs.current[0]?.focus();
  }, []);

  const code = digits.join("");

  const submit = async (value: string) => {
    if (submitting.current || status === "verified") return;
    if (value.length !== SIGNUP_CODE_LENGTH) {
      setError("incomplete");
      inputs.current[digits.findIndex((d) => !d)]?.focus();
      return;
    }
    submitting.current = true;
    lastTried.current = value;
    setStatus("verifying");
    setError(null);
    const result = await verifySignupCode(email, value);
    submitting.current = false;
    if (result.ok) {
      setStatus("verified");
      onVerified();
      return;
    }
    setStatus("idle");
    setError(result.error);
    // a wrong code is cleared so the next attempt starts clean
    if (result.error === "incorrect" || result.error === "expired") {
      setDigits(EMPTY);
      inputs.current[0]?.focus();
    }
  };

  const fill = (start: number, raw: string) => {
    const incoming = normalizeSignupCode(raw);
    if (!incoming) return;
    const next = [...digits];
    for (let i = 0; i < incoming.length && start + i < SIGNUP_CODE_LENGTH; i += 1) next[start + i] = incoming[i];
    setDigits(next);
    setError(null);
    const joined = next.join("");
    const focusAt = Math.min(start + incoming.length, SIGNUP_CODE_LENGTH - 1);
    inputs.current[focusAt]?.focus();
    if (joined.length === SIGNUP_CODE_LENGTH && !next.includes("") && joined !== lastTried.current) void submit(joined);
  };

  const onKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Backspace" && !digits[index] && index > 0) {
      event.preventDefault();
      const next = [...digits];
      next[index - 1] = "";
      setDigits(next);
      inputs.current[index - 1]?.focus();
    } else if (event.key === "ArrowLeft" && index > 0) {
      inputs.current[index - 1]?.focus();
    } else if (event.key === "ArrowRight" && index < SIGNUP_CODE_LENGTH - 1) {
      inputs.current[index + 1]?.focus();
    }
  };

  const onPaste = (index: number, event: ClipboardEvent<HTMLInputElement>) => {
    event.preventDefault();
    fill(index, event.clipboardData.getData("text"));
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit(code);
  };

  const errorText = error ? t(`emailCode.errors.${error}`) : "";
  const busy = status !== "idle";

  return (
    <form onSubmit={onSubmit} className="space-y-4" data-testid="email-code-form" noValidate>
      <fieldset disabled={busy} className="space-y-2">
        <legend className="mb-2 w-full text-center text-sm font-semibold text-[#163020]">{t("emailCode.label")}</legend>
        <div className="flex justify-center gap-1.5 sm:gap-2" role="group" aria-describedby={error ? "email-code-error" : undefined}>
          {digits.map((digit, index) => (
            <input
              key={index}
              ref={(el) => {
                inputs.current[index] = el;
              }}
              value={digit}
              onChange={(event) => {
                const value = event.target.value;
                if (!value) {
                  const next = [...digits];
                  next[index] = "";
                  setDigits(next);
                  return;
                }
                fill(index, value.length > 1 && value.startsWith(digit) ? value.slice(digit.length) : value);
              }}
              onKeyDown={(event) => onKeyDown(index, event)}
              onPaste={(event) => onPaste(index, event)}
              onFocus={(event) => event.currentTarget.select()}
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete={index === 0 ? "one-time-code" : "off"}
              aria-label={t("emailCode.digit").replace("{n}", String(index + 1)).replace("{total}", String(SIGNUP_CODE_LENGTH))}
              aria-invalid={error && error !== "rate_limited" && error !== "network" ? true : undefined}
              data-testid={`email-code-digit-${index}`}
              className={cn(
                "h-12 w-10 rounded-xl border bg-white text-center font-outfit text-xl font-bold text-[#163020] shadow-sm outline-none transition-colors sm:h-14 sm:w-12 sm:text-2xl",
                "focus:border-[#163020] focus:ring-2 focus:ring-[#8DA825]/40 disabled:opacity-60",
                error && error !== "rate_limited" && error !== "network" ? "border-rose-300" : "border-[#163020]/15",
              )}
            />
          ))}
        </div>
      </fieldset>

      <p
        id="email-code-error"
        role="alert"
        aria-live="assertive"
        className={cn("min-h-[1.25rem] text-center text-xs font-semibold", errorText ? "text-rose-700" : "text-transparent")}
      >
        {errorText || "."}
      </p>

      <button
        type="submit"
        disabled={busy}
        data-testid="email-code-submit"
        className="flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#163020] text-sm font-bold text-white shadow-md transition-colors hover:bg-[#163020]/90 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {status === "verifying" ? (
          <>
            <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
            {t("emailCode.verifying")}
          </>
        ) : status === "verified" ? (
          <>
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            {t("emailCode.verified")}
          </>
        ) : (
          t("emailCode.confirm")
        )}
      </button>
    </form>
  );
}
