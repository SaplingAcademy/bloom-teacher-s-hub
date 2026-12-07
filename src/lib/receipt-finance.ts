/**
 * Read-only amount suggestion for the receipt generator, taken from the student's existing
 * Finance installments (`public.invoices`). Nothing here writes: issuing a receipt never marks an
 * installment as paid, and an installment that merely exists is only a suggestion, never proof
 * that the payment was received.
 */
import { supabase } from "@/lib/supabase";
import { extractBillingPeriod } from "@/lib/finance-engine";
import { monthKeyOf } from "@/lib/finance-cashflow";
import type { ReceiptLang } from "@/lib/receipt";

export interface ReceiptInvoice {
  id: string;
  amount_cents: number | null;
  status: string | null;
  due_date: string | null;
  description?: string | null;
  created_at?: string | null;
  paid_at?: string | null;
  payments?: { received_at?: string | null }[] | null;
}

export interface ReceiptAmountSuggestion {
  invoiceId: string;
  amountCents: number;
  /** Finance records this installment as paid (still a suggestion for the receipt). */
  paid: boolean;
  dueDate: string | null;
  /** Installments that matched the month; the rule below picked one of them. */
  matches: number;
}

const MONTHS: Record<string, number> = {
  janeiro: 1,
  fevereiro: 2,
  marco: 3,
  abril: 4,
  maio: 5,
  junho: 6,
  julho: 7,
  agosto: 8,
  setembro: 9,
  outubro: 10,
  novembro: 11,
  dezembro: 12,
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
  jan: 1,
  fev: 2,
  feb: 2,
  mar: 3,
  abr: 4,
  apr: 4,
  mai: 5,
  jun: 6,
  jul: 7,
  ago: 8,
  aug: 8,
  set: 9,
  sep: 9,
  out: 10,
  oct: 10,
  nov: 11,
  dez: 12,
  dec: 12,
};

const key = (year: number, month: number) => `${year}-${String(month).padStart(2, "0")}`;

/**
 * Month (YYYY-MM) of the reference period typed in the receipt: "dezembro de 2026", "Dezembro/2026",
 * "December 2026", "12/2026" or "2026-12". Free text that names no single month returns null.
 */
export function parseReferenceMonth(period: string): string | null {
  const text = period.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (!text) return null;
  let m = text.match(/^(\d{4})[-/](\d{1,2})$/);
  if (m) return Number(m[2]) >= 1 && Number(m[2]) <= 12 ? key(Number(m[1]), Number(m[2])) : null;
  m = text.match(/^(\d{1,2})[-/](\d{4})$/);
  if (m) return Number(m[1]) >= 1 && Number(m[1]) <= 12 ? key(Number(m[2]), Number(m[1])) : null;
  m = text.match(/^([a-z]+)\.?(?:\s+de\s+|\s*[/-]\s*|\s+)(\d{4})$/);
  if (m && MONTHS[m[1]]) return key(Number(m[2]), MONTHS[m[1]]);
  return null;
}

/** Reference month for the suggestion: the typed period, else the payment date's month. */
export function receiptMonthKey(period: string, paymentDate: string): string | null {
  return parseReferenceMonth(period) ?? monthKeyOf(paymentDate || null);
}

/**
 * Installment for `monthKey`, with a predictable rule:
 * 1. installments billed for that month (Finance billing period), else paid installments whose
 *    money was received in that month;
 * 2. among them, one Finance records as paid comes first;
 * 3. then the earliest due date (then id), so the same data always yields the same suggestion.
 * Cancelled or zero-amount installments are ignored. No match → null (the amount stays empty).
 */
export function suggestReceiptAmount(
  invoices: ReceiptInvoice[],
  monthKey: string | null,
): ReceiptAmountSuggestion | null {
  if (!monthKey) return null;
  const usable = invoices.filter((i) => i.status !== "cancelled" && (i.amount_cents ?? 0) > 0);
  let matches = usable.filter((i) => extractBillingPeriod(i) === monthKey);
  if (matches.length === 0) {
    matches = usable.filter(
      (i) =>
        i.status === "paid" &&
        monthKeyOf(i.payments?.[0]?.received_at ?? i.paid_at ?? null) === monthKey,
    );
  }
  if (matches.length === 0) return null;
  const [best] = [...matches].sort(
    (a, b) =>
      Number(b.status === "paid") - Number(a.status === "paid") ||
      (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999") ||
      a.id.localeCompare(b.id),
  );
  return {
    invoiceId: best.id,
    amountCents: best.amount_cents!,
    paid: best.status === "paid",
    dueDate: best.due_date,
    matches: matches.length,
  };
}

/** Cents → the amount input format accepted by parseAmountToCents ("640,00" / "640.00"). */
export function formatAmountInput(cents: number, lang: ReceiptLang): string {
  const value = (cents / 100).toFixed(2);
  return lang === "pt" ? value.replace(".", ",") : value;
}

/** "2026-12" → "dezembro de 2026" / "December 2026". */
export function formatMonthKey(monthKey: string, lang: ReceiptLang): string {
  const [y, m] = monthKey.split("-").map(Number);
  const month = new Intl.DateTimeFormat(lang === "pt" ? "pt-BR" : "en-US", {
    month: "long",
  }).format(new Date(y, m - 1, 1));
  return lang === "pt" ? `${month} de ${y}` : `${month[0].toUpperCase()}${month.slice(1)} ${y}`;
}

/** The student's installments, read with the session client under the invoices RLS. Read-only. */
export async function fetchStudentReceiptInvoices(
  teacherId: string,
  studentId: string,
): Promise<ReceiptInvoice[]> {
  const { data, error } = await supabase
    .from("invoices")
    .select(
      "id, amount_cents, status, due_date, description, created_at, paid_at, payments(received_at)",
    )
    .eq("teacher_id", teacherId)
    .eq("student_id", studentId);
  if (error) throw error;
  return (data ?? []) as ReceiptInvoice[];
}
