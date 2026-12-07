/**
 * Receipt identity (template, logo, signature) and numbering preferences. Pure: no DOM, no Supabase.
 * Preferences live in `settings.receipt_preferences` (see receipt-preferences.ts); images are stored
 * inline as small PNG/JPEG data URLs already resized in the browser, so no Storage bucket is needed.
 * Only PNG/JPEG data URLs are accepted (never SVG or other types), with a hard size cap.
 */

export const RECEIPT_TEMPLATES = ["green", "purple", "orange"] as const;
export type ReceiptTemplate = (typeof RECEIPT_TEMPLATES)[number];

export const SIGNATURE_MODES = ["none", "image", "typed"] as const;
export type SignatureMode = (typeof SIGNATURE_MODES)[number];

export const SIGNATURE_FONTS = ["greatVibes", "dancingScript", "sacramento"] as const;
export type SignatureFont = (typeof SIGNATURE_FONTS)[number];

/** CSS font-family for each typed-signature font (loaded from Google Fonts on demand). */
export const SIGNATURE_FONT_FAMILIES: Record<SignatureFont, string> = {
  greatVibes: "Great Vibes",
  dancingScript: "Dancing Script",
  sacramento: "Sacramento",
};

export interface ReceiptPalette {
  page: string;
  accent: string;
  accentText: string;
  text: string;
  muted: string;
  border: string;
  white: string;
  footerMuted: string;
}

/** Green is the original Bloom receipt palette; purple/orange keep the same contrast levels. */
export const RECEIPT_PALETTES: Record<ReceiptTemplate, ReceiptPalette> = {
  green: {
    page: "#EEF4EC",
    accent: "#163020",
    accentText: "#F4EBE1",
    text: "#1F2A22",
    muted: "#5E6E61",
    border: "#CAD8C6",
    white: "#FFFFFF",
    footerMuted: "#C9D6C4",
  },
  purple: {
    page: "#F3F0F8",
    accent: "#3F2A6B",
    accentText: "#F3ECFA",
    text: "#241F2E",
    muted: "#665E78",
    border: "#D8CEEA",
    white: "#FFFFFF",
    footerMuted: "#D3C8E6",
  },
  orange: {
    page: "#FBF3EC",
    accent: "#A8441A",
    accentText: "#FFF3EA",
    text: "#2B1E16",
    muted: "#77604F",
    border: "#EDD6C5",
    white: "#FFFFFF",
    footerMuted: "#F4D4BE",
  },
};

export interface ReceiptImage {
  dataUrl: string;
  /** Pixel size of the stored image (keeps the aspect ratio for layout). */
  width: number;
  height: number;
}

export interface ReceiptPreferences {
  template: ReceiptTemplate;
  logo: ReceiptImage | null;
  signature: {
    mode: SignatureMode;
    image: ReceiptImage | null;
    typedName: string;
    typedFont: SignatureFont;
  };
  /** Number suggested for the next receipt (integer ≥ 0; a new account starts at 0). */
  nextNumber: number;
  /** Teacher's issuer details saved for the next receipts (null = not saved yet: profile prefill). */
  issuer: ReceiptIssuer | null;
}

/** Issuer block of the receipt, saved only in the receipt preferences (never in profiles). */
export interface ReceiptIssuer {
  name: string;
  document: string;
  email: string;
  phone: string;
  city: string;
}

/** Same limits as the receipt form (RECEIPT_LIMITS in receipt.ts). */
export const RECEIPT_ISSUER_LIMITS: Record<keyof ReceiptIssuer, number> = {
  name: 120,
  document: 24,
  email: 80,
  phone: 30,
  city: 60,
};

export const RECEIPT_IMAGE_MAX_CHARS = 450_000;
export const RECEIPT_TYPED_NAME_MAX = 60;
export const RECEIPT_NEXT_NUMBER_MAX = 999_999_999;

export function defaultReceiptPreferences(): ReceiptPreferences {
  return {
    template: "green",
    logo: null,
    signature: { mode: "none", image: null, typedName: "", typedFont: "greatVibes" },
    nextNumber: 0,
    issuer: null,
  };
}

const DATA_URL = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;

export function isSafeReceiptImage(value: unknown): value is ReceiptImage {
  if (!value || typeof value !== "object") return false;
  const img = value as Record<string, unknown>;
  return (
    typeof img.dataUrl === "string" &&
    img.dataUrl.length <= RECEIPT_IMAGE_MAX_CHARS &&
    DATA_URL.test(img.dataUrl) &&
    typeof img.width === "number" &&
    typeof img.height === "number" &&
    Number.isFinite(img.width) &&
    Number.isFinite(img.height) &&
    img.width > 0 &&
    img.height > 0 &&
    img.width <= 4000 &&
    img.height <= 4000
  );
}

const oneOf = <T extends string>(list: readonly T[], value: unknown, fallback: T): T =>
  typeof value === "string" && (list as readonly string[]).includes(value)
    ? (value as T)
    : fallback;

export function normalizeNextNumber(value: unknown): number {
  const n = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= RECEIPT_NEXT_NUMBER_MAX
    ? n
    : 0;
}

export function normalizeReceiptIssuer(value: unknown): ReceiptIssuer | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  const pick = (k: keyof ReceiptIssuer) =>
    typeof r[k] === "string" ? (r[k] as string).slice(0, RECEIPT_ISSUER_LIMITS[k]) : "";
  return {
    name: pick("name"),
    document: pick("document"),
    email: pick("email"),
    phone: pick("phone"),
    city: pick("city"),
  };
}

/** Stored JSON → safe preferences. Anything unknown or unsafe falls back to its default. */
export function normalizeReceiptPreferences(raw: unknown): ReceiptPreferences {
  const base = defaultReceiptPreferences();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return base;
  const r = raw as Record<string, unknown>;
  const sig =
    r.signature && typeof r.signature === "object" ? (r.signature as Record<string, unknown>) : {};
  return {
    template: oneOf(RECEIPT_TEMPLATES, r.template, base.template),
    logo: isSafeReceiptImage(r.logo) ? r.logo : null,
    signature: {
      mode: oneOf(SIGNATURE_MODES, sig.mode, base.signature.mode),
      image: isSafeReceiptImage(sig.image) ? sig.image : null,
      typedName:
        typeof sig.typedName === "string" ? sig.typedName.slice(0, RECEIPT_TYPED_NAME_MAX) : "",
      typedFont: oneOf(SIGNATURE_FONTS, sig.typedFont, base.signature.typedFont),
    },
    nextNumber: normalizeNextNumber(r.nextNumber),
    issuer: normalizeReceiptIssuer(r.issuer),
  };
}

export type BrandingErrors = Partial<
  Record<"signatureImage" | "signatureName" | "nextNumber", "required" | "invalidNumber">
>;

/** Typed signature needs a name; image signature needs an uploaded image. */
export function validateBranding(
  prefs: ReceiptPreferences,
  nextNumberInput?: string,
): BrandingErrors {
  const errors: BrandingErrors = {};
  if (prefs.signature.mode === "typed" && !prefs.signature.typedName.trim())
    errors.signatureName = "required";
  if (prefs.signature.mode === "image" && !prefs.signature.image)
    errors.signatureImage = "required";
  if (nextNumberInput !== undefined) {
    const v = nextNumberInput.trim();
    if (!/^\d+$/.test(v) || Number(v) < 0 || Number(v) > RECEIPT_NEXT_NUMBER_MAX)
      errors.nextNumber = "invalidNumber";
  }
  return errors;
}

/** The number suggested for the current receipt. */
export function suggestedReceiptNumber(prefs: Pick<ReceiptPreferences, "nextNumber">): string {
  return String(prefs.nextNumber);
}

/**
 * Sequence after a receipt is issued: a plain integer number at or above the sequence moves it to
 * that number + 1 (0 → suggests 1, then 2…). Custom text numbers ("2024/A") or lower numbers
 * (re-issuing an old receipt) leave the sequence unchanged.
 */
export function advanceNextNumber(current: number, issuedNumber: string): number {
  const value = issuedNumber.trim();
  if (!/^\d+$/.test(value)) return current;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < current || n >= RECEIPT_NEXT_NUMBER_MAX) return current;
  return n + 1;
}

/** Largest size that keeps the aspect ratio inside maxW × maxH (same units as the result). */
export function fitImage(
  image: Pick<ReceiptImage, "width" | "height">,
  maxW: number,
  maxH: number,
): { w: number; h: number } {
  const ratio = image.width / image.height;
  let w = maxW;
  let h = w / ratio;
  if (h > maxH) {
    h = maxH;
    w = h * ratio;
  }
  return { w, h };
}

/** What the document draws: palette, optional logo and the resolved signature image (if any). */
export interface ReceiptBranding {
  palette: ReceiptPalette;
  logo: ReceiptImage | null;
  signature: ReceiptImage | null;
}

export function receiptBranding(
  prefs: Pick<ReceiptPreferences, "template" | "logo" | "signature">,
  typedSignature: ReceiptImage | null,
): ReceiptBranding {
  const signature =
    prefs.signature.mode === "image"
      ? prefs.signature.image
      : prefs.signature.mode === "typed" && prefs.signature.typedName.trim()
        ? typedSignature
        : null;
  return { palette: RECEIPT_PALETTES[prefs.template], logo: prefs.logo, signature };
}

/** Header/signature boxes (mm) shared by the PDF and the preview. */
export const RECEIPT_BRANDING_LAYOUT = {
  logo: { maxW: 42, maxH: 16, centerY: 25.5, gap: 5 },
  signature: { maxW: 70, maxH: 18, gapAboveLine: 1.2 },
} as const;
