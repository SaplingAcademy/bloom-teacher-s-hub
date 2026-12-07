import { useId, useRef, useState } from "react";
import { Check, ImageUp, Loader2, Trash2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLanguage } from "@/hooks/use-language";
import {
  RECEIPT_PALETTES,
  RECEIPT_TEMPLATES,
  RECEIPT_TYPED_NAME_MAX,
  SIGNATURE_FONT_FAMILIES,
  SIGNATURE_FONTS,
  SIGNATURE_MODES,
  type BrandingErrors,
  type ReceiptImage,
  type ReceiptPreferences,
} from "@/lib/receipt-branding";
import {
  prepareReceiptImage,
  ReceiptImageUploadError,
  RECEIPT_UPLOAD_TYPES,
} from "@/lib/receipt-images";
import { cn } from "@/lib/utils";

/** Pixel caps for stored images: enough for a sharp A4 print at the drawn size. */
const LOGO_PX = { w: 640, h: 260 };
const SIGNATURE_PX = { w: 720, h: 220 };

type Props = {
  prefs: ReceiptPreferences;
  onChange: (update: (prev: ReceiptPreferences) => ReceiptPreferences) => void;
  errors: BrandingErrors;
  showErrors: boolean;
};

function ImageUpload({
  id,
  label,
  help,
  value,
  onChange,
  maxPx,
  error,
}: {
  id: string;
  label: string;
  help: string;
  value: ReceiptImage | null;
  onChange: (image: ReceiptImage | null) => void;
  maxPx: { w: number; h: number };
  error?: string | null;
}) {
  const { t } = useLanguage();
  const B = (k: string) => t(`receiptBranding.${k}`);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setUploadError(null);
    try {
      onChange(await prepareReceiptImage(file, maxPx.w, maxPx.h));
    } catch (err) {
      const code = err instanceof ReceiptImageUploadError ? err.code : "read";
      setUploadError(B(`imageErrors.${code}`));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const message = uploadError ?? error ?? null;
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id} className="text-xs font-semibold text-foreground">
        {label}
      </Label>
      <div className="flex flex-wrap items-center gap-2">
        {value && (
          <div className="flex h-12 max-w-[11rem] items-center rounded-lg border border-border bg-[repeating-conic-gradient(#f1f1f1_0_25%,#fff_0_50%)] bg-[length:12px_12px] px-2">
            <img src={value.dataUrl} alt="" className="max-h-10 max-w-full object-contain" />
          </div>
        )}
        <input
          ref={inputRef}
          id={id}
          type="file"
          accept={RECEIPT_UPLOAD_TYPES.join(",")}
          className="sr-only"
          aria-describedby={`${id}-help`}
          aria-invalid={Boolean(message)}
          onChange={(e) => void pick(e.target.files?.[0])}
        />
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={busy}
          className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-foreground hover:bg-secondary disabled:cursor-wait disabled:opacity-70"
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <ImageUp className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {busy ? B("uploading") : value ? B("replace") : B("upload")}
        </button>
        {value && !busy && (
          <button
            type="button"
            onClick={() => onChange(null)}
            className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-xl px-2.5 text-xs font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> {B("remove")}
          </button>
        )}
      </div>
      <p id={`${id}-help`} className="text-[11px] text-muted-foreground">
        {help} {B("uploadTypes")}
      </p>
      {message && (
        <p role="alert" className="text-[11px] text-destructive">
          {message}
        </p>
      )}
    </div>
  );
}

/** "Identidade do recibo": template, optional logo and signature (none / image / typed). */
export function ReceiptIdentityFields({ prefs, onChange, errors, showErrors }: Props) {
  const { t } = useLanguage();
  const B = (k: string) => t(`receiptBranding.${k}`);
  const uid = useId();
  const sig = prefs.signature;
  const setSignature = (patch: Partial<ReceiptPreferences["signature"]>) =>
    onChange((p) => ({ ...p, signature: { ...p.signature, ...patch } }));
  const errorOf = (key: keyof BrandingErrors, message: string) =>
    showErrors && errors[key] ? message : null;
  const typedPreview = sig.typedName.trim() || t("receiptBranding.typedName");

  return (
    <section className="space-y-3">
      <h3 className="border-b border-border/60 pb-1 text-xs font-bold uppercase tracking-wider text-muted-foreground">
        {B("sectionIdentity")}
      </h3>

      {/* Template */}
      <div className="space-y-1.5">
        <p id={`${uid}-template`} className="text-xs font-semibold text-foreground">
          {B("template")}
        </p>
        <div role="radiogroup" aria-labelledby={`${uid}-template`} className="flex flex-wrap gap-2">
          {RECEIPT_TEMPLATES.map((template) => {
            const selected = prefs.template === template;
            const palette = RECEIPT_PALETTES[template];
            return (
              <button
                key={template}
                type="button"
                role="radio"
                aria-checked={selected}
                data-testid={`receipt-template-${template}`}
                onClick={() => onChange((p) => ({ ...p, template }))}
                className={cn(
                  "inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl border px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  selected
                    ? "border-primary bg-primary/5 text-foreground"
                    : "border-border bg-card text-foreground/80 hover:bg-secondary",
                )}
              >
                <span
                  aria-hidden="true"
                  className="h-4 w-4 rounded-full ring-1 ring-black/10"
                  style={{
                    background: `linear-gradient(135deg, ${palette.accent} 55%, ${palette.page} 55%)`,
                  }}
                />
                {B(`templates.${template}`)}
                {selected && <Check className="h-3.5 w-3.5 text-primary" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Logo */}
      <ImageUpload
        id={`${uid}-logo`}
        label={B("logo")}
        help={B("logoHelp")}
        value={prefs.logo}
        maxPx={LOGO_PX}
        onChange={(logo) => onChange((p) => ({ ...p, logo }))}
      />

      {/* Signature */}
      <div className="space-y-2">
        <p id={`${uid}-signature`} className="text-xs font-semibold text-foreground">
          {B("signature")}
        </p>
        <div
          role="radiogroup"
          aria-labelledby={`${uid}-signature`}
          className="flex w-fit max-w-full flex-wrap gap-1 rounded-xl bg-secondary/50 p-1"
        >
          {SIGNATURE_MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={sig.mode === mode}
              data-testid={`receipt-signature-${mode}`}
              onClick={() => setSignature({ mode })}
              className={cn(
                "h-7 cursor-pointer rounded-lg px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                sig.mode === mode
                  ? "bg-card text-foreground shadow-[var(--shadow-sm)]"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {B(`signatureModes.${mode}`)}
            </button>
          ))}
        </div>

        {sig.mode === "image" && (
          <ImageUpload
            id={`${uid}-signature-image`}
            label={B("signatureImage")}
            help={B("signatureImageHelp")}
            value={sig.image}
            maxPx={SIGNATURE_PX}
            onChange={(image) => setSignature({ image })}
            error={errorOf("signatureImage", B("signatureImageRequired"))}
          />
        )}

        {sig.mode === "typed" && (
          <div className="space-y-2">
            <div className="min-w-0 space-y-1">
              <Label
                htmlFor={`${uid}-typed-name`}
                className="text-xs font-semibold text-foreground"
              >
                {B("typedName")}
              </Label>
              <Input
                id={`${uid}-typed-name`}
                value={sig.typedName}
                maxLength={RECEIPT_TYPED_NAME_MAX}
                onChange={(e) => setSignature({ typedName: e.target.value })}
                aria-invalid={Boolean(errorOf("signatureName", "x"))}
                className={cn(
                  "h-9 rounded-xl text-sm",
                  errorOf("signatureName", "x") && "border-destructive",
                )}
              />
              {errorOf("signatureName", B("signatureNameRequired")) && (
                <p role="alert" className="text-[11px] text-destructive">
                  {B("signatureNameRequired")}
                </p>
              )}
            </div>
            <p id={`${uid}-font`} className="text-xs font-semibold text-foreground">
              {B("typedFont")}
            </p>
            <div
              role="radiogroup"
              aria-labelledby={`${uid}-font`}
              className="grid grid-cols-1 gap-2 sm:grid-cols-3"
            >
              {SIGNATURE_FONTS.map((font, index) => {
                const selected = sig.typedFont === font;
                return (
                  <button
                    key={font}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={B("fontOption").replace("{n}", String(index + 1))}
                    data-testid={`receipt-font-${font}`}
                    onClick={() => setSignature({ typedFont: font })}
                    className={cn(
                      "flex h-14 min-w-0 cursor-pointer items-center justify-center overflow-hidden rounded-xl border px-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      selected
                        ? "border-primary bg-primary/5"
                        : "border-border bg-card hover:bg-secondary",
                    )}
                  >
                    <span
                      className="truncate text-2xl leading-none text-foreground"
                      style={{
                        fontFamily: `"${SIGNATURE_FONT_FAMILIES[font]}", cursive`,
                        fontWeight: font === "dancingScript" ? 600 : 400,
                      }}
                    >
                      {typedPreview}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
