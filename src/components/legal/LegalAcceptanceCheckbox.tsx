import { Checkbox } from "@/components/ui/checkbox";
import { useLanguage } from "@/hooks/use-language";
import { LEGAL_PRIVACY_PATH, LEGAL_TERMS_PATH } from "@/lib/legal-documents";

/**
 * Mandatory, unchecked-by-default acceptance of the Terms of Use and the Privacy Policy (with the
 * 18+ declaration). The documents open in a new tab so nothing typed in the form is lost.
 */
export function LegalAcceptanceCheckbox({
  id,
  checked,
  onChange,
  error,
  compact = false,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  error?: string;
  /** Sign-up form: smaller, shorter wording (same documents and 18+ declaration). */
  compact?: boolean;
}) {
  const { t } = useLanguage();
  const errorId = `${id}-error`;
  const link = (href: string, label: string) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="font-semibold text-[#163020] underline underline-offset-2 hover:text-emerald-900"
    >
      {label}
      <span className="sr-only"> {t("legal.opensInNewTab")}</span>
    </a>
  );
  return (
    <div className="space-y-1.5">
      <div className={compact ? "flex items-start gap-2.5" : "flex items-start gap-3"}>
        <Checkbox
          id={id}
          checked={checked}
          onCheckedChange={(value) => onChange(value === true)}
          aria-required="true"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className={compact ? "mt-px h-4 w-4" : "mt-0.5"}
        />
        <label
          htmlFor={id}
          className={
            compact
              ? "text-xs leading-snug text-muted-foreground"
              : "text-sm leading-snug text-foreground"
          }
        >
          {t("legal.acceptPrefix")}
          {link(LEGAL_TERMS_PATH, t("legal.terms"))}
          {t("legal.and")}
          {link(LEGAL_PRIVACY_PATH, t("legal.privacy"))}
          {t(compact ? "legal.acceptSuffixShort" : "legal.acceptSuffix")}
        </label>
      </div>
      {error && (
        <p id={errorId} role="alert" className="text-xs font-semibold text-rose-600">
          {error}
        </p>
      )}
    </div>
  );
}
