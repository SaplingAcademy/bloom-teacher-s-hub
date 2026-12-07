/**
 * Browser-only helpers for receipt images: resize an uploaded PNG/JPEG into a small inline data URL
 * and draw a typed signature with a script web font. Nothing here touches the network or Supabase.
 */
import {
  RECEIPT_IMAGE_MAX_CHARS,
  SIGNATURE_FONT_FAMILIES,
  type ReceiptImage,
  type SignatureFont,
} from "@/lib/receipt-branding";

export const RECEIPT_UPLOAD_TYPES = ["image/png", "image/jpeg"] as const;
export const RECEIPT_UPLOAD_MAX_BYTES = 5 * 1024 * 1024;

export type ReceiptImageError = "type" | "size" | "read";

export class ReceiptImageUploadError extends Error {
  constructor(public readonly code: ReceiptImageError) {
    super(`Receipt image upload failed: ${code}`);
    this.name = "ReceiptImageUploadError";
  }
}

/** Accepts only PNG/JPEG up to 5 MB (checked before decoding). */
export function checkReceiptUpload(file: Pick<File, "type" | "size">): ReceiptImageError | null {
  if (!(RECEIPT_UPLOAD_TYPES as readonly string[]).includes(file.type)) return "type";
  if (file.size > RECEIPT_UPLOAD_MAX_BYTES) return "size";
  return null;
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new ReceiptImageUploadError("read"));
    };
    img.src = url;
  });
}

/**
 * Resizes to fit maxW × maxH pixels, keeping transparency for PNG (JPEG stays JPEG), and shrinks
 * further until the data URL fits the stored-size cap.
 */
export async function prepareReceiptImage(
  file: File,
  maxW: number,
  maxH: number,
): Promise<ReceiptImage> {
  const problem = checkReceiptUpload(file);
  if (problem) throw new ReceiptImageUploadError(problem);
  const img = await loadImage(file);
  if (!img.naturalWidth || !img.naturalHeight) throw new ReceiptImageUploadError("read");
  const type = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
  let scale = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
  for (let attempt = 0; attempt < 6; attempt++) {
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new ReceiptImageUploadError("read");
    if (type === "image/jpeg") {
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(img, 0, 0, width, height);
    const dataUrl = canvas.toDataURL(type, 0.9);
    if (dataUrl.length <= RECEIPT_IMAGE_MAX_CHARS) return { dataUrl, width, height };
    scale *= 0.75;
  }
  throw new ReceiptImageUploadError("size");
}

const FONT_STYLESHEET =
  "https://fonts.googleapis.com/css2?family=Dancing+Script:wght@600&family=Great+Vibes&family=Sacramento&display=swap";

let fontsReady: Promise<void> | null = null;

/**
 * Adds the signature fonts stylesheet once (same Google Fonts origin the app already uses) and
 * resolves when it has loaded (or failed / timed out): only then are the @font-face rules known,
 * so `document.fonts.load` can actually fetch the script fonts.
 */
export function ensureSignatureFonts(): Promise<void> {
  if (typeof document === "undefined") return Promise.resolve();
  if (fontsReady) return fontsReady;
  fontsReady = new Promise<void>((resolve) => {
    const done = () => resolve();
    const link = document.createElement("link");
    link.id = "bloom-signature-fonts";
    link.rel = "stylesheet";
    link.href = FONT_STYLESHEET;
    link.addEventListener("load", done, { once: true });
    link.addEventListener("error", done, { once: true });
    setTimeout(done, 5000);
    document.head.appendChild(link);
  });
  return fontsReady;
}

const SIGNATURE_PX = 64;

/** Draws the typed name with the chosen script font into a transparent PNG (null if unavailable). */
export async function renderTypedSignature(
  name: string,
  font: SignatureFont,
  color: string,
): Promise<ReceiptImage | null> {
  const text = name.trim();
  if (!text || typeof document === "undefined") return null;
  const family = SIGNATURE_FONT_FAMILIES[font];
  const weight = font === "dancingScript" ? "600" : "400";
  const css = `${weight} ${SIGNATURE_PX}px "${family}"`;
  try {
    await ensureSignatureFonts();
    await document.fonts?.load(css, text);
  } catch {
    // Falls back to the browser's cursive font below.
  }
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const fontCss = `${css}, cursive`;
  ctx.font = fontCss;
  const pad = SIGNATURE_PX * 0.3;
  const width = Math.ceil(ctx.measureText(text).width + pad * 2);
  const height = Math.ceil(SIGNATURE_PX * 1.6);
  canvas.width = Math.min(width, 2400);
  canvas.height = height;
  ctx.font = fontCss;
  ctx.fillStyle = color;
  ctx.textBaseline = "middle";
  ctx.fillText(text, pad, height / 2);
  return { dataUrl: canvas.toDataURL("image/png"), width: canvas.width, height: canvas.height };
}
