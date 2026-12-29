import { describe, expect, it } from "vitest";
import {
  customPaymentMethods, decodePackageMethods, dedupePaymentMethods, encodePackageMethods,
  finalOnboardingPaymentMethods, normalizeCustomPaymentMethod, paymentMethodChoices,
} from "../src/lib/teacher-payment-methods";
import { canonicalLanguageId, customLanguages, dedupeLanguages, finalOnboardingLanguages } from "../src/lib/teacher-languages";

describe("teacher payment methods (students paying the teacher)", () => {
  it("onboarding saves built-ins, Permuta and custom labels once, never the 'Other' toggle", () => {
    expect(finalOnboardingPaymentMethods(["PIX", "Barter", "Other"], ["Vale-presente", "vale presente", "  Vale-Presente "]))
      .toEqual(["PIX", "Barter", "Vale-presente", "vale presente"]);
    expect(finalOnboardingPaymentMethods(["PIX", "Other"], ["pix", "Permuta", "Dinheiro"])).toEqual(["PIX", "Barter", "Cash"]);
    // custom labels only count while "Outro" is selected
    expect(finalOnboardingPaymentMethods(["Cash"], ["Vale-presente"])).toEqual(["Cash"]);
  });

  it("custom labels are cleaned (spaces, separator, length) and empty ones dropped", () => {
    expect(normalizeCustomPaymentMethod("  Vale |  ticket ")).toBe("Vale ticket");
    expect(normalizeCustomPaymentMethod("x".repeat(60))).toHaveLength(40);
    expect(normalizeCustomPaymentMethod("   ")).toBeNull();
    expect(dedupePaymentMethods(["Pix", "PIX", "Transferência bancária", "Bank Transfer"])).toEqual(["Pix", "Transferência bancária"]);
  });

  it("reads custom methods from the stored list (settings.notification_preferences.payment_methods)", () => {
    expect(customPaymentMethods(["PIX", "Other", "Barter", "Vale-presente", "Cartão de crédito"])).toEqual(["Vale-presente"]);
    expect(customPaymentMethods(null)).toEqual([]);
  });

  it("forms keep their own stored values, then Permuta, custom methods and the record's current value", () => {
    expect(paymentMethodChoices(["Pix", "Bank Transfer", "Cash"], ["Vale-presente", "pix"], ["Credit Card"]))
      .toEqual(["Pix", "Bank Transfer", "Cash", "Barter", "Vale-presente", "Credit Card"]);
  });

  it("packages.method keeps one or several methods; legacy single values still read", () => {
    expect(encodePackageMethods(["Pix", "Barter", "Vale-presente", "PIX"])).toBe("Pix | Barter | Vale-presente");
    expect(decodePackageMethods("Pix | Barter | Vale-presente")).toEqual(["Pix", "Barter", "Vale-presente"]);
    expect(decodePackageMethods("Credit Card")).toEqual(["Credit Card"]);
    expect(decodePackageMethods(null)).toEqual([]);
    expect(encodePackageMethods([])).toBeNull();
  });
});

describe("teacher languages (tags)", () => {
  it("a typed language becomes a tag; listed languages map to their id; no duplicates", () => {
    expect(finalOnboardingLanguages(["English", "Other"], "  Libras ")).toEqual(["English", "Libras"]);
    expect(finalOnboardingLanguages(["English", "Other"], "inglês")).toEqual(["English"]);
    expect(finalOnboardingLanguages(["Spanish", "Other"], "Mandarim")).toEqual(["Spanish", "Mandarin"]);
    expect(finalOnboardingLanguages(["English", "Other"], "")).toEqual(["English"]);
    expect(finalOnboardingLanguages(["English"], "Libras")).toEqual(["English"]);
    expect(dedupeLanguages(["Libras", "libras", "LIBRAS"])).toEqual(["Libras"]);
    expect(canonicalLanguageId("ÁRABE")).toBe("Arabic");
    expect(customLanguages(["English", "Libras", "Esperanto"])).toEqual(["Libras", "Esperanto"]);
  });
});
