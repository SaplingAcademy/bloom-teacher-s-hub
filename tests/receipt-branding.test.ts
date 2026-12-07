import { describe, expect, it, vi } from "vitest";
import {
  advanceNextNumber,
  defaultReceiptPreferences,
  fitImage,
  normalizeReceiptPreferences,
  receiptBranding,
  RECEIPT_PALETTES,
  suggestedReceiptNumber,
  validateBranding,
} from "../src/lib/receipt-branding";
import { checkReceiptUpload } from "../src/lib/receipt-images";
import { buildReceiptModel, emptyReceipt } from "../src/lib/receipt";
import { renderReceiptPdf, receiptLogoBox, receiptSignatureBox } from "../src/lib/receipt-pdf";
import { t } from "../src/lib/i18n";

// 1×1 transparent PNG
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const img = (w = 400, h = 100) => ({ dataUrl: PNG, width: w, height: h });

describe("receipt preferences normalization", () => {
  it("keeps valid values and drops anything unsafe or unknown", () => {
    const p = normalizeReceiptPreferences({
      template: "purple",
      logo: img(),
      signature: {
        mode: "typed",
        typedName: "Mariana",
        typedFont: "sacramento",
        image: { dataUrl: "data:image/svg+xml;base64,PHN2Zz4=", width: 1, height: 1 },
      },
      nextNumber: 12,
    });
    expect(p).toMatchObject({
      template: "purple",
      nextNumber: 12,
      signature: { mode: "typed", typedName: "Mariana", typedFont: "sacramento", image: null },
    });
    expect(p.logo?.dataUrl).toBe(PNG);
    expect(
      normalizeReceiptPreferences({
        template: "pink",
        nextNumber: -3,
        logo: { dataUrl: "javascript:alert(1)", width: 1, height: 1 },
      }),
    ).toEqual(defaultReceiptPreferences());
    expect(normalizeReceiptPreferences(null)).toEqual(defaultReceiptPreferences());
    expect(normalizeReceiptPreferences({ nextNumber: "7" }).nextNumber).toBe(7);
    // A saved sequence is kept as is; a new account starts at 0.
    expect(normalizeReceiptPreferences({ nextNumber: 0 }).nextNumber).toBe(0);
    expect(defaultReceiptPreferences().nextNumber).toBe(0);
  });

  it("keeps the saved issuer as plain, size-capped strings", () => {
    expect(normalizeReceiptPreferences({}).issuer).toBeNull();
    expect(normalizeReceiptPreferences({ issuer: "Mariana" }).issuer).toBeNull();
    expect(
      normalizeReceiptPreferences({
        issuer: { name: "Mariana", document: 123, email: "m@x.com", city: "x".repeat(200) },
      }).issuer,
    ).toEqual({ name: "Mariana", document: "", email: "m@x.com", phone: "", city: "x".repeat(60) });
  });

  it("accepts only PNG/JPEG uploads up to 5 MB", () => {
    expect(checkReceiptUpload({ type: "image/png", size: 1000 })).toBeNull();
    expect(checkReceiptUpload({ type: "image/jpeg", size: 1000 })).toBeNull();
    expect(checkReceiptUpload({ type: "image/svg+xml", size: 1000 })).toBe("type");
    expect(checkReceiptUpload({ type: "image/png", size: 6 * 1024 * 1024 })).toBe("size");
  });
});

describe("signature rules", () => {
  it("typed needs a name, image needs an upload, none needs nothing", () => {
    const base = defaultReceiptPreferences();
    expect(validateBranding(base)).toEqual({});
    expect(
      validateBranding({
        ...base,
        signature: { ...base.signature, mode: "typed", typedName: "  " },
      }),
    ).toEqual({ signatureName: "required" });
    expect(validateBranding({ ...base, signature: { ...base.signature, mode: "image" } })).toEqual({
      signatureImage: "required",
    });
    expect(
      validateBranding({ ...base, signature: { ...base.signature, mode: "image", image: img() } }),
    ).toEqual({});
  });

  it("resolves which signature the document draws", () => {
    const base = defaultReceiptPreferences();
    const typed = img(300, 80);
    expect(receiptBranding(base, typed).signature).toBeNull();
    expect(
      receiptBranding(
        { ...base, signature: { ...base.signature, mode: "typed", typedName: "Ana" } },
        typed,
      ).signature,
    ).toBe(typed);
    const uploaded = img(500, 120);
    expect(
      receiptBranding(
        { ...base, signature: { ...base.signature, mode: "image", image: uploaded } },
        typed,
      ).signature,
    ).toBe(uploaded);
    expect(receiptBranding({ ...base, template: "orange" }, null).palette).toBe(
      RECEIPT_PALETTES.orange,
    );
  });
});

describe("receipt numbering", () => {
  it("suggests the next number and advances only for sequence numbers", () => {
    expect(suggestedReceiptNumber({ nextNumber: 1 })).toBe("1");
    expect(advanceNextNumber(1, "1")).toBe(2);
    expect(advanceNextNumber(2, "2")).toBe(3);
    expect(advanceNextNumber(3, "10")).toBe(11); // manual jump forward continues from there
    expect(advanceNextNumber(5, "2")).toBe(5); // re-issuing an old number keeps the sequence
    expect(advanceNextNumber(5, "2024/A")).toBe(5); // custom text keeps the sequence
    expect(advanceNextNumber(0, "0")).toBe(1); // first receipt of a new sequence
    expect(validateBranding(defaultReceiptPreferences(), "0")).toEqual({});
    expect(validateBranding(defaultReceiptPreferences(), "-1")).toEqual({
      nextNumber: "invalidNumber",
    });
    expect(validateBranding(defaultReceiptPreferences(), "")).toEqual({
      nextNumber: "invalidNumber",
    });
    expect(validateBranding(defaultReceiptPreferences(), "12")).toEqual({});
  });
});

describe("receipt layout with branding", () => {
  it("fits logo and signature in their boxes keeping the aspect ratio", () => {
    expect(fitImage({ width: 400, height: 100 }, 42, 16)).toEqual({ w: 42, h: 10.5 });
    expect(fitImage({ width: 100, height: 100 }, 42, 16)).toEqual({ w: 16, h: 16 });
    const logo = receiptLogoBox(img(400, 100))!;
    expect(logo.titleX).toBeGreaterThan(logo.x + logo.w);
    expect(receiptLogoBox(null)).toBeNull();
    const sig = receiptSignatureBox(img(700, 200), 200)!;
    expect(sig.y + sig.h).toBeLessThan(200);
  });

  it("draws the chosen template colours, logo and signature in the A4 PDF", async () => {
    const text = (k: string) => t(k, "pt");
    const data = {
      ...emptyReceipt("pt", { name: "Mariana" }),
      payerName: "Ana",
      amount: "640",
      description: "aulas",
    };
    const model = buildReceiptModel(data, "pt", text);
    const { jsPDF } = await import("jspdf");
    const addImage = vi.spyOn(jsPDF.API, "addImage");
    const purple = RECEIPT_PALETTES.purple;
    const doc = await renderReceiptPdf(model, {
      palette: purple,
      logo: img(400, 100),
      signature: img(600, 150),
    });
    expect(doc.getNumberOfPages()).toBe(1);
    expect(addImage).toHaveBeenCalledTimes(2);
    // Uncompressed page operators: fill colours as "r g b rg".
    const rg = (hex: string) =>
      [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(2)).join(" ") + " rg";
    const page = (d: typeof doc) =>
      (d.internal as unknown as { pages: string[][] }).pages[1].join("\n");
    expect(page(doc)).toContain(rg(purple.accent));
    expect(page(doc)).not.toContain(rg(RECEIPT_PALETTES.green.accent));
    addImage.mockClear();
    const plain = await renderReceiptPdf(model);
    expect(page(plain)).toContain(rg(RECEIPT_PALETTES.green.accent));
    expect(addImage).not.toHaveBeenCalled();
    addImage.mockRestore();
  });
});
