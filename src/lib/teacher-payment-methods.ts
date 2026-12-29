/**
 * How a teacher's STUDENTS pay the teacher (Pix, cash, barter…) — never the Bloom subscription.
 * Pure: the built-in keys, the teacher's custom labels and how both become select options.
 *
 * Source of truth for the teacher's declared methods is the existing
 * `settings.notification_preferences.payment_methods` list written by the onboarding: built-in
 * keys are stored as their key, custom methods as the label the teacher typed. Records that
 * already store a method (packages.method, payments.method, renewals) keep their own values;
 * these helpers only add Permuta and the custom labels next to the values each form already uses.
 */

/** Built-in key for barter ("Permuta"); translated for display only. */
export const BARTER_PAYMENT_METHOD = "Barter";
/** Onboarding-only toggle that reveals the custom field; never stored as a method. */
export const OTHER_PAYMENT_METHOD = "Other";

/** Built-in keys offered by the onboarding question, in display order. */
export const ONBOARDING_PAYMENT_METHODS = [
  "PIX",
  "Bank transfer",
  "Credit card",
  "Debit card",
  "Cash",
  "Invoice (Boleto)",
  BARTER_PAYMENT_METHOD,
  OTHER_PAYMENT_METHOD,
] as const;

export const CUSTOM_PAYMENT_METHOD_MAX = 40;
export const CUSTOM_PAYMENT_METHODS_LIMIT = 12;
/** Separator used to keep several methods in the single `packages.method` text column. */
export const PACKAGE_METHOD_SEPARATOR = " | ";

/** Every spelling Bloom already stores for the same built-in method, folded to one key. */
const SYNONYMS: Record<string, string> = {
  pix: "PIX",
  "bank transfer": "Bank transfer",
  "transferencia bancaria": "Bank transfer",
  transferencia: "Bank transfer",
  "credit card": "Credit card",
  "cartao de credito": "Credit card",
  "debit card": "Debit card",
  "cartao de debito": "Debit card",
  cash: "Cash",
  dinheiro: "Cash",
  "invoice (boleto)": "Invoice (Boleto)",
  boleto: "Invoice (Boleto)",
  invoice: "Invoice (Boleto)",
  barter: BARTER_PAYMENT_METHOD,
  permuta: BARTER_PAYMENT_METHOD,
  other: OTHER_PAYMENT_METHOD,
  outro: OTHER_PAYMENT_METHOD,
};

/** Case-, accent- and spacing-insensitive comparison key. */
export function foldMethod(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Built-in key for any known spelling, or null for a custom label. */
export function builtinPaymentMethodKey(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  return SYNONYMS[foldMethod(value)] ?? null;
}

/** Identity used to avoid duplicates: built-ins by key, custom labels by their folded text. */
export function paymentMethodIdentity(value: string): string {
  return builtinPaymentMethodKey(value) ?? `custom:${foldMethod(value)}`;
}

/** Cleans a typed custom label: trimmed, single spaces, no separator, capped. Empty → null. */
export function normalizeCustomPaymentMethod(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value.replace(/\|/g, " ").replace(/\s+/g, " ").trim().slice(0, CUSTOM_PAYMENT_METHOD_MAX).trim();
  return clean.length > 0 ? clean : null;
}

/** Keeps the first spelling of each method (built-in or custom); drops blanks. */
export function dedupePaymentMethods(values: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const builtin = typeof raw === "string" ? builtinPaymentMethodKey(raw) : null;
    const value = builtin ?? normalizeCustomPaymentMethod(raw);
    if (!value) continue;
    const id = paymentMethodIdentity(value);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(builtin ? (raw as string).replace(/\s+/g, " ").trim() : value);
  }
  return out;
}

/** Custom labels among a stored list (anything that is not a built-in method). */
export function customPaymentMethods(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return dedupePaymentMethods(values).filter((v) => builtinPaymentMethodKey(v) === null).slice(0, CUSTOM_PAYMENT_METHODS_LIMIT);
}

/**
 * Final list saved by the onboarding: the chosen built-ins (without the "Other" toggle) followed by
 * the custom labels, which are kept only while "Other" is selected. A custom label equal to a
 * built-in becomes that built-in; repeated labels are saved once.
 */
export function finalOnboardingPaymentMethods(selected: readonly string[], customs: readonly string[]): string[] {
  const withOther = selected.includes(OTHER_PAYMENT_METHOD);
  const builtins = selected.filter((m) => m !== OTHER_PAYMENT_METHOD);
  // A typed label that names a built-in ("permuta", "pix") is saved as that built-in's key.
  const typed = (withOther ? customs : []).map((c) => builtinPaymentMethodKey(c) ?? c);
  return dedupePaymentMethods([...builtins, ...typed]);
}

/**
 * Options for a form that already has its own stored values (e.g. "Pix", "Cash"): those first,
 * then Permuta and the teacher's custom methods that are not already there. The current value of
 * a record is kept even when it is no longer offered, so editing never loses it.
 */
export function paymentMethodChoices(
  base: readonly string[],
  customs: readonly string[] = [],
  current: readonly string[] = [],
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of [...base, BARTER_PAYMENT_METHOD, ...customs, ...current]) {
    const clean = builtinPaymentMethodKey(value) ? value : normalizeCustomPaymentMethod(value);
    if (!clean) continue;
    const id = paymentMethodIdentity(clean);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(clean);
  }
  return out;
}

/** `packages.method` (one value, or several joined by the separator) → list of methods. */
export function decodePackageMethods(value: unknown): string[] {
  if (typeof value !== "string" || !value.trim()) return [];
  return dedupePaymentMethods(value.split("|"));
}

/** List of methods → `packages.method`; an empty list becomes null (nothing invented). */
export function encodePackageMethods(values: readonly string[]): string | null {
  const list = dedupePaymentMethods(values);
  return list.length > 0 ? list.join(PACKAGE_METHOD_SEPARATOR) : null;
}
