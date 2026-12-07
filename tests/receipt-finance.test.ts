import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

import {
  formatAmountInput,
  formatMonthKey,
  parseReferenceMonth,
  receiptMonthKey,
  suggestReceiptAmount,
  type ReceiptInvoice,
} from "@/lib/receipt-finance";

const inv = (over: Partial<ReceiptInvoice> & { id: string }): ReceiptInvoice => ({
  amount_cents: 50000,
  status: "pending",
  due_date: "2026-12-10",
  ...over,
});

describe("período de referência do recibo", () => {
  it("entende os formatos usuais e ignora texto que não indica um mês", () => {
    expect(parseReferenceMonth("dezembro de 2026")).toBe("2026-12");
    expect(parseReferenceMonth("Março/2027")).toBe("2027-03");
    expect(parseReferenceMonth("December 2026")).toBe("2026-12");
    expect(parseReferenceMonth("12/2026")).toBe("2026-12");
    expect(parseReferenceMonth("2026-01")).toBe("2026-01");
    expect(parseReferenceMonth("13/2026")).toBeNull();
    expect(parseReferenceMonth("1º semestre")).toBeNull();
    expect(receiptMonthKey("", "2026-11-20")).toBe("2026-11");
    expect(receiptMonthKey("aulas avulsas", "2026-11-20")).toBe("2026-11");
    expect(formatMonthKey("2026-12", "pt")).toBe("dezembro de 2026");
    expect(formatMonthKey("2026-12", "en")).toBe("December 2026");
  });
});

describe("sugestão de valor pela parcela do Financeiro", () => {
  it("usa a parcela do mês; prefere a registrada como paga e depois o vencimento mais antigo", () => {
    const invoices = [
      inv({ id: "a", amount_cents: 64000, due_date: "2026-12-15" }),
      inv({ id: "b", amount_cents: 62000, due_date: "2026-12-05" }),
      inv({ id: "c", amount_cents: 60000, due_date: "2026-11-10", status: "paid" }),
    ];
    expect(suggestReceiptAmount(invoices, "2026-12")).toEqual({
      invoiceId: "b",
      amountCents: 62000,
      paid: false,
      dueDate: "2026-12-05",
      matches: 2,
    });
    const withPaid = [
      ...invoices,
      inv({ id: "d", amount_cents: 65000, due_date: "2026-12-20", status: "paid" }),
    ];
    expect(suggestReceiptAmount(withPaid, "2026-12")).toMatchObject({
      invoiceId: "d",
      paid: true,
      matches: 3,
    });
    expect(suggestReceiptAmount(invoices, "2026-11")).toMatchObject({
      invoiceId: "c",
      amountCents: 60000,
    });
  });

  it("período explícito na descrição vence o vencimento; recebimento no mês é o último recurso", () => {
    const invoices = [
      inv({ id: "p", description: "Mensalidade Period: 2027-01", due_date: "2026-12-28" }),
      inv({
        id: "r",
        amount_cents: 30000,
        status: "paid",
        due_date: "2026-09-10",
        payments: [{ received_at: "2026-10-02T10:00:00Z" }],
      }),
    ];
    expect(suggestReceiptAmount(invoices, "2027-01")?.invoiceId).toBe("p");
    expect(suggestReceiptAmount(invoices, "2026-12")).toBeNull();
    expect(suggestReceiptAmount(invoices, "2026-10")).toMatchObject({ invoiceId: "r", paid: true });
  });

  it("ignora canceladas e valores zerados; sem parcela ou sem mês não sugere nada", () => {
    expect(
      suggestReceiptAmount(
        [inv({ id: "x", status: "cancelled" }), inv({ id: "z", amount_cents: 0 })],
        "2026-12",
      ),
    ).toBeNull();
    expect(suggestReceiptAmount([], "2026-12")).toBeNull();
    expect(suggestReceiptAmount([inv({ id: "a" })], null)).toBeNull();
  });

  it("formata o valor no formato aceito pelo campo", () => {
    expect(formatAmountInput(64000, "pt")).toBe("640,00");
    expect(formatAmountInput(123456, "pt")).toBe("1234,56");
    expect(formatAmountInput(123456, "en")).toBe("1234.56");
  });
});
