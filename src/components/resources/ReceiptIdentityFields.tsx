import { useId, useRef, useState, type DragEvent, type ReactNode } from "react";
import {
  Check,
  CheckCircle2,
  ImagePlus,
  ImageUp,
  Loader2,
  PenLine,
  PenOff,
  RefreshCw,
  Trash2,
  Type,
} from "lucide-react";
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
  type ReceiptPalette,
  type ReceiptPreferences,
  type SignatureMode,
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

const MODE_ICONS: Record<SignatureMode, typeof PenOff> = {
  none: PenOff,
  image: ImageUp,
  typed: Type,
};

type Props = {
  prefs: ReceiptPreferences;
  onChange: (update: (prev: ReceiptPreferences) => ReceiptPreferences) => void;
  errors: BrandingErrors;
  showErrors: boolean;
};

const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1";

function Block({
  title,
  hint,
  children,
  id,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
  id: string;
}) {
  return (
    <section aria-labelledby={id} className="space-y-2.5">
      <div>
        <h3 id={id} className="text-sm font-semibold text-foreground">
          {title}
        </h3>
        {hint && <p className="text-[0.6875rem] text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

/** Miniature of the receipt in a template's colours (header bar, title, rows, footer band). */
function TemplateThumb({ palette }: { palette: ReceiptPalette }) {
  return (
    <span
      aria-hidden="true"
      className="relative block h-[4.5rem] w-full overflow-hidden rounded-md ring-1 ring-black/10"
      style={{ background: palette.page }}
    >
      <span className="absolute inset-x-0 top-0 h-1" style={{ background: palette.accent }} />
      <span
        className="absolute left-2 top-2.5 h-1.5 w-7 rounded-sm"
        style={{ background: palette.accent }}
      />
      <span
        className="absolute right-2 top-2.5 h-2 w-5 rounded-sm"
        style={{ background: palette.accent }}
      />
      <span
        className="absolute inset-x-2 top-6 h-6 rounded-sm"
        style={{ background: palette.white, boxShadow: `inset 0 0 0 1px ${palette.border}` }}
      >
        <span className="absolute inset-x-1 top-1.5 h-px" style={{ background: palette.border }} />
        <span className="absolute inset-x-1 top-3 h-px" style={{ background: palette.border }} />
        <span
          className="absolute inset-x-1 top-[1.125rem] h-px"
          style={{ background: palette.border }}
        />
      </span>
      <span className="absolute inset-x-0 bottom-0 h-2.5" style={{ background: palette.accent }} />
    </span>
  );
}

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
  const [dragging, setDragging] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setUploadError(null);
    setNotice(null);
    try {
      onChange(await prepareReceiptImage(file, maxPx.w, maxPx.h));
      setNotice(B("imageUpdated"));
    } catch (err) {
      const code = err instanceof ReceiptImageUploadError ? err.code : "read";
      setUploadError(B(`imageErrors.${code}`));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void pick(e.dataTransfer.files?.[0]);
  };
  const remove = () => {
    onChange(null);
    setUploadError(null);
    setNotice(B("imageRemoved"));
  };

  const message = uploadError ?? error ?? null;
  return (
    <div className="space-y-1.5">
      <input
        ref={inputRef}
        id={id}
        type="file"
        accept={RECEIPT_UPLOAD_TYPES.join(",")}
        className="sr-only"
        aria-label={label}
        aria-describedby={`${id}-help`}
        aria-invalid={Boolean(message)}
        onChange={(e) => void pick(e.target.files?.[0])}
      />
      {value ? (
        <div className="flex items-center gap-3 rounded-xl border border-border bg-card p-2.5">
          {/* Checkerboard shows whether the image has a transparent background. */}
          <div className="flex h-14 w-28 shrink-0 items-center justify-center rounded-lg bg-[repeating-conic-gradient(#efefef_0_25%,#fff_0_50%)] bg-[length:10px_10px] p-1.5 ring-1 ring-black/5">
            <img src={value.dataUrl} alt={label} className="max-h-full max-w-full object-contain" />
          </div>
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-1">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={busy}
              className={cn(
                "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-foreground hover:bg-secondary disabled:cursor-wait disabled:opacity-70",
                focusRing,
              )}
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {busy ? B("uploading") : B("replace")}
            </button>
            <button
              type="button"
              onClick={remove}
              disabled={busy}
              className={cn(
                "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-muted-foreground hover:bg-destructive/10 hover:text-destructive",
                focusRing,
              )}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> {B("remove")}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          disabled={busy}
          aria-describedby={`${id}-help`}
          className={cn(
            "flex w-full cursor-pointer items-center gap-3 rounded-xl border border-dashed px-3 py-3 text-left transition-colors disabled:cursor-wait",
            dragging
              ? "border-primary bg-primary/5"
              : message
                ? "border-destructive/60 bg-destructive/5"
                : "border-border bg-card hover:border-primary/50 hover:bg-secondary/40",
            focusRing,
          )}
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <ImagePlus className="h-4 w-4" aria-hidden="true" />
            )}
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-foreground">
              {busy ? B("uploading") : B("upload")}
            </span>
            <span className="block text-[0.6875rem] text-muted-foreground">{B("dropHint")}</span>
          </span>
        </button>
      )}
      <p id={`${id}-help`} className="text-[0.6875rem] text-muted-foreground">
        {help} {B("uploadTypes")}
      </p>
      {message ? (
        <p role="alert" className="text-[0.6875rem] font-medium text-destructive">
          {message}
        </p>
      ) : notice ? (
        <p role="status" className="flex items-center gap-1 text-[0.6875rem] font-medium text-primary">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> {notice}
        </p>
      ) : null}
    </div>
  );
}

/** Personalization panel: template thumbnails, optional logo and signature (none / image / typed). */
export function ReceiptIdentityFields({ prefs, onChange, errors, showErrors }: Props) {
  const { t } = useLanguage();
  const B = (k: string) => t(`receiptBranding.${k}`);
  const uid = useId();
  const sig = prefs.signature;
  const setSignature = (patch: Partial<ReceiptPreferences["signature"]>) =>
    onChange((p) => ({ ...p, signature: { ...p.signature, ...patch } }));
  const nameError = showErrors && errors.signatureName ? B("signatureNameRequired") : null;
  const imageError = showErrors && errors.signatureImage ? B("signatureImageRequired") : null;
  const typedPreview = sig.typedName.trim() || B("typedPlaceholder");

  return (
    <div className="space-y-6">
      <Block id={`${uid}-template`} title={B("template")}>
        <div
          role="radiogroup"
          aria-labelledby={`${uid}-template`}
          className="grid grid-cols-3 gap-2 sm:gap-3"
        >
          {RECEIPT_TEMPLATES.map((template) => {
            const selected = prefs.template === template;
            return (
              <button
                key={template}
                type="button"
                role="radio"
                aria-checked={selected}
                data-testid={`receipt-template-${template}`}
                onClick={() => onChange((p) => ({ ...p, template }))}
                className={cn(
                  "group relative cursor-pointer rounded-xl border bg-card p-1.5 text-left transition-all",
                  selected
                    ? "border-primary ring-2 ring-primary/25"
                    : "border-border hover:border-primary/40 hover:shadow-[var(--shadow-sm)]",
                  focusRing,
                )}
              >
                <TemplateThumb palette={RECEIPT_PALETTES[template]} />
                <span className="mt-1.5 flex items-center justify-between gap-1 px-0.5 text-xs font-semibold text-foreground">
                  {B(`templates.${template}`)}
                  {selected && (
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
                      <Check className="h-3 w-3" aria-hidden="true" />
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </Block>

      <Block id={`${uid}-logo-title`} title={B("logo")}>
        <ImageUpload
          id={`${uid}-logo`}
          label={B("logo")}
          help={B("logoHelp")}
          value={prefs.logo}
          maxPx={LOGO_PX}
          onChange={(logo) => onChange((p) => ({ ...p, logo }))}
        />
      </Block>

      <Block id={`${uid}-signature`} title={B("signature")}>
        <div
          role="radiogroup"
          aria-labelledby={`${uid}-signature`}
          className="grid grid-cols-3 gap-2"
        >
          {SIGNATURE_MODES.map((mode) => {
            const Icon = MODE_ICONS[mode];
            const selected = sig.mode === mode;
            return (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={selected}
                data-testid={`receipt-signature-${mode}`}
                onClick={() => setSignature({ mode })}
                className={cn(
                  "flex cursor-pointer flex-col items-center gap-1 rounded-xl border px-2 py-2.5 text-xs font-semibold transition-colors",
                  selected
                    ? "border-primary bg-primary/5 text-foreground"
                    : "border-border bg-card text-muted-foreground hover:bg-secondary/50 hover:text-foreground",
                  focusRing,
                )}
              >
                <Icon className={cn("h-4 w-4", selected && "text-primary")} aria-hidden="true" />
                {B(`signatureModes.${mode}`)}
              </button>
            );
          })}
        </div>

        {sig.mode === "image" && (
          <ImageUpload
            id={`${uid}-signature-image`}
            label={B("signatureImage")}
            help={B("signatureImageHelp")}
            value={sig.image}
            maxPx={SIGNATURE_PX}
            onChange={(image) => setSignature({ image })}
            error={imageError}
          />
        )}

        {sig.mode === "typed" && (
          <div className="space-y-3 rounded-xl border border-border bg-card/60 p-3">
            <div className="space-y-1">
              <Label
                htmlFor={`${uid}-typed-name`}
                className="text-xs font-semibold text-foreground"
              >
                {B("typedName")}
              </Label>
              <div className="relative">
                <PenLine
                  className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  id={`${uid}-typed-name`}
                  value={sig.typedName}
                  maxLength={RECEIPT_TYPED_NAME_MAX}
                  placeholder={B("typedPlaceholder")}
                  onChange={(e) => setSignature({ typedName: e.target.value })}
                  aria-invalid={Boolean(nameError)}
                  aria-describedby={nameError ? `${uid}-typed-name-error` : undefined}
                  className={cn("h-9 rounded-xl pl-8 text-sm", nameError && "border-destructive")}
                />
              </div>
              {nameError && (
                <p
                  id={`${uid}-typed-name-error`}
                  role="alert"
                  className="text-[0.6875rem] font-medium text-destructive"
                >
                  {nameError}
                </p>
              )}
            </div>
            <div
              role="radiogroup"
              aria-label={B("typedFont")}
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
                      "relative flex h-14 min-w-0 cursor-pointer items-center justify-center overflow-hidden rounded-lg border bg-card px-3 transition-colors",
                      selected
                        ? "border-primary ring-2 ring-primary/20"
                        : "border-border hover:bg-secondary/50",
                      focusRing,
                    )}
                  >
                    <span
                      className={cn(
                        "truncate text-[1.6rem] leading-none",
                        sig.typedName.trim() ? "text-foreground" : "text-muted-foreground/70",
                      )}
                      style={{
                        fontFamily: `"${SIGNATURE_FONT_FAMILIES[font]}", cursive`,
                        fontWeight: font === "dancingScript" ? 600 : 400,
                      }}
                    >
                      {typedPreview}
                    </span>
                    {selected && (
                      <span className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
                        <Check className="h-3 w-3" aria-hidden="true" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </Block>
    </div>
  );
}
