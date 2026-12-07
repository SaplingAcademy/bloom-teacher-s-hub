// @vitest-environment happy-dom
/* eslint-disable @typescript-eslint/no-explicit-any -- loose Supabase/test doubles */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t as translate } from "@/lib/i18n";
import { RECEIPT_PALETTES } from "@/lib/receipt-branding";

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

// settings double: reads return `db.saved` (or `db.readError`), updates are recorded.
const db = vi.hoisted(() => ({
  saved: null as unknown,
  readError: null as null | { code: string; message: string },
  updates: [] as unknown[],
  writes: [] as string[],
  reads: [] as string[],
  students: [] as { id: string; name: string }[],
  contracts: [] as any[],
  invoices: [] as any[],
}));
vi.mock("@/lib/supabase", () => {
  const builder = (table: string): any => {
    let op = "select";
    let payload: unknown = null;
    const chain: any = {};
    const filters: Record<string, unknown> = {};
    for (const m of ["select", "order", "limit", "maybeSingle", "single"]) chain[m] = () => chain;
    chain.eq = (column: string, value: unknown) => {
      filters[column] = value;
      return chain;
    };
    chain.update = (value: unknown) => {
      op = "update";
      payload = value;
      db.writes.push(`${table}.update`);
      return chain;
    };
    chain.insert = (value: unknown) => {
      op = "insert";
      payload = value;
      db.writes.push(`${table}.insert`);
      return chain;
    };
    chain.then = (resolve: (v: unknown) => void) => {
      db.reads.push(table);
      if (table === "invoices")
        return resolve({
          data: db.invoices.filter((i) => i.student_id === filters.student_id),
          error: null,
        });
      if (table === "student_contracts") return resolve({ data: db.contracts, error: null });
      if (table !== "settings") return resolve({ data: [], error: null });
      if (op === "update") {
        db.updates.push(payload);
        return resolve({ data: [{ teacher_id: "t1" }], error: null });
      }
      if (db.readError) return resolve({ data: null, error: db.readError });
      return resolve({
        data: db.saved === null ? null : { receipt_preferences: db.saved },
        error: null,
      });
    };
    return chain;
  };
  return { supabase: { from: (table: string) => builder(table) } };
});
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: { id: "t1", email: "mariana@escola.com" } }),
}));
vi.mock("@/hooks/use-language", () => ({
  useLanguage: () => ({ lang: "pt", t: (k: string) => translate(k, "pt") }),
}));
vi.mock("@/hooks/use-students-query", () => ({
  useStudentsQuery: () => ({ students: db.students, error: null }),
}));
vi.mock("@/components/layout/TeacherAvatar", () => ({
  useTeacherIdentity: () => ({
    name: "Mariana Albuquerque",
    email: "mariana@escola.com",
    avatarUrl: null,
  }),
}));
const pdf = vi.hoisted(() => ({ save: vi.fn(), render: vi.fn() }));
vi.mock("@/lib/receipt-pdf", async (orig) => ({
  ...(await orig<any>()),
  renderReceiptPdf: vi.fn(async (...args: unknown[]) => {
    pdf.render(...args);
    return { save: pdf.save };
  }),
}));
// Canvas/fonts are not available in happy-dom: images come back as a fixed small PNG.
vi.mock("@/lib/receipt-images", async (orig) => ({
  ...(await orig<any>()),
  ensureSignatureFonts: async () => {},
  renderTypedSignature: vi.fn(async (name: string) =>
    name.trim() ? { dataUrl: PNG, width: 300, height: 90 } : null,
  ),
  prepareReceiptImage: vi.fn(async () => ({ dataUrl: PNG, width: 400, height: 100 })),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
  unobserve() {}
} as any;
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.scrollIntoView ??= () => {};

import { ReceiptGenerator } from "@/components/resources/ReceiptGenerator";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  db.saved = null;
  db.readError = null;
  db.updates = [];
  db.writes = [];
  db.reads = [];
  db.students = [];
  db.contracts = [];
  db.invoices = [];
  pdf.save.mockClear();
  pdf.render.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const flush = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
const open = async () => {
  await act(async () =>
    root.render(createElement(ReceiptGenerator, { open: true, onOpenChange: () => {} })),
  );
  await flush();
};
const input = (id: string) => document.getElementById(id) as HTMLInputElement;
const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid=${id}]`);
const button = (text: string) =>
  [...document.body.querySelectorAll("button")].find((b) => b.textContent?.includes(text))!;
const click = (el: Element) => act(async () => (el as HTMLElement).click());
async function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const preview = () => byTestId("receipt-document")!;
async function fillRequired() {
  await type(input("receipt-payerName"), "Ana Lima");
  await type(input("receipt-amount"), "640,00");
  await type(
    document.getElementById("receipt-description") as HTMLTextAreaElement,
    "aulas de inglês",
  );
}
const saved = (over: Record<string, unknown> = {}) => ({
  template: "purple",
  logo: null,
  signature: { mode: "none", image: null, typedName: "", typedFont: "greatVibes" },
  nextNumber: 5,
  ...over,
});

describe("Gerador de recibos: identidade e numeração", () => {
  it("carrega as preferências: número sugerido da sequência e modelo salvo na prévia", async () => {
    db.saved = saved();
    await open();
    expect(input("receipt-number").value).toBe("5");
    expect(input("receipt-nextNumber").value).toBe("5");
    expect(sameColor(preview().style.background, RECEIPT_PALETTES.purple.page)).toBe(true);
    expect(sameColor(preview().style.background, RECEIPT_PALETTES.green.page)).toBe(false);
    expect(byTestId("receipt-template-purple")!.getAttribute("aria-checked")).toBe("true");
  });

  it("troca o modelo na hora e salva a preferência", async () => {
    db.saved = saved();
    await open();
    await click(byTestId("receipt-template-orange")!);
    expect(sameColor(preview().style.background, RECEIPT_PALETTES.orange.page)).toBe(true);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 800));
    });
    expect(db.updates.at(-1)).toMatchObject({ receipt_preferences: { template: "orange" } });
  });

  it("assinatura digitada: nome obrigatório, aparece na prévia e vai para o PDF; a sequência avança", async () => {
    db.saved = saved();
    await open();
    await fillRequired();
    await click(byTestId("receipt-signature-typed")!);
    await click(button("Baixar PDF"));
    expect(pdf.save).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Digite o nome para a assinatura.");

    const nameInput = [...document.querySelectorAll("input")].find((i) =>
      i.id.endsWith("-typed-name"),
    )!;
    await type(nameInput, "Mariana A.");
    await act(async () => {
      await new Promise((r) => setTimeout(r, 200));
    });
    expect(byTestId("receipt-signature")).not.toBeNull();
    await click(byTestId("receipt-font-sacramento")!);

    await click(button("Baixar PDF"));
    expect(pdf.save).toHaveBeenCalledWith("recibo-5-ana-lima.pdf");
    const [, branding] = pdf.render.mock.calls.at(-1)! as [
      unknown,
      { signature: { dataUrl: string } | null; palette: unknown },
    ];
    expect(branding.signature?.dataUrl).toBe(PNG);
    expect(branding.palette).toBe(RECEIPT_PALETTES.purple);
    await flush();
    expect(db.updates.at(-1)).toMatchObject({
      receipt_preferences: {
        nextNumber: 6,
        signature: { mode: "typed", typedName: "Mariana A.", typedFont: "sacramento" },
      },
    });
    expect(input("receipt-nextNumber").value).toBe("6");
  });

  it("assinatura por imagem: upload obrigatório; logo e assinatura aparecem na prévia e no PDF", async () => {
    db.saved = saved();
    await open();
    await fillRequired();
    await click(byTestId("receipt-signature-image")!);
    await click(button("Baixar PDF"));
    expect(pdf.save).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Envie a imagem da assinatura.");
    expect(document.body.textContent).toContain(
      "Para melhor resultado, prefira imagem com fundo transparente.",
    );
    expect(document.body.textContent).toContain(
      "Para melhor resultado, use uma imagem com fundo transparente.",
    );

    const files = [...document.querySelectorAll<HTMLInputElement>("input[type=file]")];
    expect(files).toHaveLength(2);
    for (const file of files) {
      Object.defineProperty(file, "files", {
        value: [new File(["x"], "a.png", { type: "image/png" })],
        configurable: true,
      });
      await act(async () => {
        file.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await flush();
    }
    expect(byTestId("receipt-logo")).not.toBeNull();
    expect(byTestId("receipt-signature")).not.toBeNull();

    await click(button("Baixar PDF"));
    const [, branding] = pdf.render.mock.calls.at(-1)! as [
      unknown,
      { logo: unknown; signature: unknown },
    ];
    expect(branding.logo).toMatchObject({ dataUrl: PNG });
    expect(branding.signature).toMatchObject({ dataUrl: PNG });
  });

  it("número editável: valor manual não avança a sequência e 'Usar sugerido' restaura", async () => {
    db.saved = saved();
    await open();
    await fillRequired();
    await type(input("receipt-number"), "2024/A");
    expect(preview().textContent).toContain("Nº 2024/A");
    await click(button("Baixar PDF"));
    expect(pdf.save).toHaveBeenCalledWith("recibo-2024-a-ana-lima.pdf");
    await flush();
    expect(db.updates).toEqual([]);
    await click(button("Usar sugerido (5)"));
    expect(input("receipt-number").value).toBe("5");
  });

  it("número inicial: mudar o próximo número atualiza a sugestão do recibo atual e é salvo", async () => {
    db.saved = saved({ template: "green" });
    await open();
    await type(input("receipt-nextNumber"), "1");
    expect(input("receipt-number").value).toBe("1");
    await act(async () => {
      await new Promise((r) => setTimeout(r, 800));
    });
    expect(db.updates.at(-1)).toMatchObject({ receipt_preferences: { nextNumber: 1 } });
  });

  it("sem a coluna de preferências (migration não aplicada): gera normalmente, sem gravar", async () => {
    db.readError = { code: "42703", message: "column settings.receipt_preferences does not exist" };
    await open();
    expect(byTestId("receipt-prefs-status")!.textContent).toContain("ainda não podem ser salvas");
    expect(input("receipt-nextNumber")).toBeNull();
    expect(input("receipt-number").value).toBe("0"); // never a date/time code
    await fillRequired();
    await click(byTestId("receipt-template-orange")!);
    await click(button("Baixar PDF"));
    expect(pdf.save).toHaveBeenCalledTimes(1);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 800));
    });
    expect(db.writes).toEqual([]);
  });
});

describe("Gerador de recibos: fluxo e prontidão", () => {
  const tab = (id: string) => document.getElementById(`receipt-tab-${id}`)!;
  const panel = (id: string) => document.getElementById(`receipt-panel-${id}`)!;

  it("mostra o que falta, leva ao campo e fica pronto quando tudo está preenchido", async () => {
    db.saved = saved();
    await open();
    const readiness = () => byTestId("receipt-readiness")!.textContent ?? "";
    expect(readiness()).toContain("Para gerar o PDF, falta:");
    expect(byTestId("receipt-missing-payerName")).not.toBeNull();
    expect(byTestId("receipt-missing-amount")).not.toBeNull();

    await click(byTestId("receipt-missing-amount")!);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(document.activeElement).toBe(input("receipt-amount"));

    await fillRequired();
    expect(readiness()).toContain("Tudo pronto para gerar o PDF.");
  });

  it("personalização em aba separada: valores preservados e assinatura pendente leva à aba certa", async () => {
    db.saved = saved();
    await open();
    expect(panel("customize").hidden).toBe(true);
    expect(panel("data").hidden).toBe(false);
    await fillRequired();

    await click(tab("customize"));
    expect(panel("data").hidden).toBe(true);
    await click(byTestId("receipt-signature-typed")!);
    await click(tab("data"));
    expect(input("receipt-payerName").value).toBe("Ana Lima");
    expect(input("receipt-amount").value).toBe("640,00");

    await click(button("Baixar PDF"));
    expect(pdf.save).not.toHaveBeenCalled();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(tab("customize").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement?.id.endsWith("-typed-name")).toBe(true);
    expect(byTestId("receipt-template-purple")!.getAttribute("aria-checked")).toBe("true");
  });

  it("emitente recolhido com resumo; abre sozinho quando o nome falta", async () => {
    db.saved = saved();
    await open();
    expect(document.getElementById("receipt-issuer")!.hidden).toBe(true);
    expect(document.body.textContent).toContain("Mariana Albuquerque · mariana@escola.com");
    await click(button("Editar"));
    expect(document.getElementById("receipt-issuer")!.hidden).toBe(false);
    await click(button("Ocultar"));
    await type(input("receipt-issuerName"), "");
    await click(button("Baixar PDF"));
    expect(document.getElementById("receipt-issuer")!.hidden).toBe(false);
  });
});

describe("Gerador de recibos: emitente salvo e número inicial", () => {
  const issuer = () => document.getElementById("receipt-issuer")!;

  it("abre com os dados do emitente salvos, preenchidos e recolhidos", async () => {
    db.saved = saved({
      issuer: {
        name: "Escola Bloom Ltda",
        document: "12.345.678/0001-90",
        email: "contato@bloom.com",
        phone: "(11) 99999-0000",
        city: "São Paulo/SP",
      },
    });
    await open();
    expect(input("receipt-issuerName").value).toBe("Escola Bloom Ltda");
    expect(input("receipt-issuerDocument").value).toBe("12.345.678/0001-90");
    expect(input("receipt-issuerCity").value).toBe("São Paulo/SP");
    expect(issuer().hidden).toBe(true);
    expect(document.body.textContent).toContain("Escola Bloom Ltda · 12.345.678/0001-90");
    expect(preview().textContent).toContain("Escola Bloom Ltda");
  });

  it("salva alterações do emitente nas preferências do recibo (nunca no perfil)", async () => {
    db.saved = saved();
    await open();
    await click(button("Editar"));
    await type(input("receipt-issuerDocument"), "123.456.789-00");
    await type(input("receipt-issuerCity"), "Recife/PE");
    await act(async () => {
      await new Promise((r) => setTimeout(r, 800));
    });
    expect(db.updates.at(-1)).toMatchObject({
      receipt_preferences: {
        issuer: {
          name: "Mariana Albuquerque",
          email: "mariana@escola.com",
          document: "123.456.789-00",
          city: "Recife/PE",
        },
      },
    });
    expect(db.writes.every((w) => w.startsWith("settings."))).toBe(true);
  });

  it("sem sequência salva o número começa em 0 e o próximo passa a 1", async () => {
    await open();
    expect(input("receipt-number").value).toBe("0");
    expect(input("receipt-nextNumber").value).toBe("0");
    await fillRequired();
    await click(button("Baixar PDF"));
    expect(pdf.save).toHaveBeenCalledWith("recibo-0-ana-lima.pdf");
    await flush();
    expect(db.updates.at(-1)).toMatchObject({ receipt_preferences: { nextNumber: 1 } });
    expect(input("receipt-nextNumber").value).toBe("1");
  });

  it("respeita a sequência já salva", async () => {
    db.saved = saved({ nextNumber: 42 });
    await open();
    expect(input("receipt-number").value).toBe("42");
  });
});

describe("Gerador de recibos: campo Nome e valor sugerido pelo Financeiro", () => {
  const amount = () => input("receipt-amount").value;
  const hint = () => byTestId("receipt-amount-hint")?.textContent ?? "";
  async function pick(name: string) {
    await type(input("receipt-payerName"), name.slice(0, 3));
    const option = [...document.querySelectorAll<HTMLElement>("[role=option]")].find(
      (o) => o.textContent === name,
    )!;
    await act(async () => {
      option.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      option.click();
    });
    await flush();
  }
  const lucas = [
    {
      id: "i-dez",
      student_id: "s1",
      amount_cents: 64000,
      status: "pending",
      due_date: "2026-12-10",
    },
    {
      id: "i-nov",
      student_id: "s1",
      amount_cents: 60000,
      status: "paid",
      due_date: "2026-11-10",
      paid_at: "2026-11-08T12:00:00Z",
    },
    {
      id: "i-x",
      student_id: "s1",
      amount_cents: 99900,
      status: "cancelled",
      due_date: "2026-12-05",
    },
  ];

  beforeEach(() => {
    db.saved = saved();
    db.students = [
      { id: "s1", name: "Lucas Ferreira" },
      { id: "s2", name: "Bia Souza" },
    ];
    db.invoices = [
      ...lucas,
      {
        id: "i-bia",
        student_id: "s2",
        amount_cents: 45000,
        status: "paid",
        due_date: "2026-12-05",
      },
    ];
  });

  it("aluno cadastrado: preenche a parcela do período e acompanha a mudança de período", async () => {
    await open();
    await type(input("receipt-period"), "dezembro de 2026");
    expect(document.querySelector("label[for=receipt-payerName]")!.textContent).toBe("Nome");
    await pick("Lucas Ferreira");
    expect(input("receipt-payerName").value).toBe("Lucas Ferreira");
    expect(document.body.textContent).toContain("Aluno: Lucas Ferreira");
    expect(amount()).toBe("640,00");
    // Exists in Finance but is not recorded as paid: suggestion only, never "paid".
    expect(hint()).toContain("ainda não registrada como paga");

    await type(input("receipt-period"), "Novembro/2026");
    expect(amount()).toBe("600,00");
    expect(hint()).toContain("registrada como paga");
    expect(preview().textContent).toContain("seiscentos reais");
    expect(db.reads).toContain("invoices");
    expect(db.writes.filter((w) => !w.startsWith("settings."))).toEqual([]);
  });

  it("valor alterado à mão não é sobrescrito; 'Usar valor do Financeiro' restaura", async () => {
    await open();
    await type(input("receipt-period"), "dezembro de 2026");
    await pick("Lucas Ferreira");
    await type(input("receipt-amount"), "700,00");
    await type(input("receipt-period"), "novembro de 2026");
    expect(amount()).toBe("700,00");
    await click(button("Usar valor do Financeiro"));
    expect(amount()).toBe("600,00");
  });

  it("troca de aluno não mantém o valor do anterior; aluno sem parcela deixa vazio", async () => {
    await open();
    await type(input("receipt-period"), "dezembro de 2026");
    await pick("Lucas Ferreira");
    expect(amount()).toBe("640,00");
    await type(input("receipt-payerName"), "");
    await pick("Bia Souza");
    expect(amount()).toBe("450,00");
    expect(hint()).toContain("registrada como paga");

    db.invoices = [];
    await type(input("receipt-payerName"), "");
    await pick("Lucas Ferreira");
    expect(amount()).toBe("");
    expect(hint()).toContain("Nenhuma parcela de dezembro de 2026");
  });

  it("pagador manual: nome livre, sem consultar o Financeiro; desvincular limpa o valor sugerido", async () => {
    await open();
    await type(input("receipt-payerName"), "Empresa Acme");
    expect(document.querySelectorAll("[role=option]")).toHaveLength(0);
    expect(byTestId("receipt-amount-hint")).toBeNull();
    expect(db.reads).not.toContain("invoices");

    await type(input("receipt-period"), "dezembro de 2026");
    await type(input("receipt-payerName"), "");
    await pick("Lucas Ferreira");
    expect(amount()).toBe("640,00");
    await click(document.querySelector<HTMLElement>("[aria-label='Desvincular aluno']")!);
    expect(amount()).toBe("");
    expect(byTestId("receipt-amount-hint")).toBeNull();
    expect(input("receipt-payerName").value).toBe("Lucas Ferreira");
  });
});

/** True when a CSS colour value is `hex`, whether kept as hex or normalised to rgb(). */
function sameColor(value: string, hex: string) {
  const [r, g, b] = [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16));
  const v = value.toLowerCase().replace(/\s+/g, "");
  return v.includes(hex.toLowerCase()) || v.includes(`rgb(${r},${g},${b})`);
}
