import { describe, expect, it } from "vitest";
import {
  RETURN_TO_STORAGE_KEY,
  RETURN_TO_TTL_MS,
  consumeReturnTo,
  formatReturnTo,
  parseReturnTo,
  peekReturnTo,
  rememberReturnTo,
} from "../src/lib/post-auth-redirect";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

describe("post-auth destination allowlist", () => {
  it("accepts only the subscription page and its payment method", () => {
    expect(parseReturnTo("/assinatura")).toEqual({ to: "/assinatura" });
    expect(parseReturnTo("/assinatura?metodo=pix")).toEqual({ to: "/assinatura", metodo: "pix" });
    expect(parseReturnTo("/assinatura?metodo=cartao")).toEqual({
      to: "/assinatura",
      metodo: "cartao",
    });
    // unknown method or extra parameters are dropped, never forwarded
    expect(parseReturnTo("/assinatura?metodo=boleto&x=1")).toEqual({ to: "/assinatura" });
    expect(formatReturnTo({ to: "/assinatura", metodo: "pix" })).toBe("/assinatura?metodo=pix");
  });

  it.each([
    "https://evil.example/assinatura",
    "//evil.example/assinatura",
    "/\\evil.example/assinatura",
    "javascript:alert(1)",
    "/%2F%2Fevil.example",
    "/assinatura/../admin",
    "/admin",
    "/assinatura/retorno",
    "assinatura",
    "",
    42,
    null,
  ])("refuses %s", (value) => {
    expect(parseReturnTo(value)).toBeNull();
  });
});

describe("pending destination storage", () => {
  it("is single use and keeps only the sanitized path", () => {
    const storage = memoryStorage();
    rememberReturnTo("/assinatura?metodo=cartao&utm=x", 1000, storage);
    expect(JSON.parse(storage.data.get(RETURN_TO_STORAGE_KEY)!).path).toBe(
      "/assinatura?metodo=cartao",
    );
    expect(consumeReturnTo(2000, storage)).toEqual({ to: "/assinatura", metodo: "cartao" });
    expect(consumeReturnTo(3000, storage)).toBeNull();
  });

  it("never stores a refused destination and drops expired or tampered values", () => {
    const storage = memoryStorage();
    rememberReturnTo("https://evil.example", 1000, storage);
    expect(storage.data.size).toBe(0);
    rememberReturnTo("/assinatura", 1000, storage);
    expect(consumeReturnTo(1000 + RETURN_TO_TTL_MS + 1, storage)).toBeNull();
    storage.setItem(RETURN_TO_STORAGE_KEY, JSON.stringify({ path: "//evil.example", at: 1000 }));
    expect(consumeReturnTo(2000, storage)).toBeNull();
    storage.setItem(RETURN_TO_STORAGE_KEY, "not json");
    expect(consumeReturnTo(2000, storage)).toBeNull();
  });
});

describe("peekReturnTo", () => {
  it("reads the pending destination without consuming it and drops expired values", () => {
    const storage = memoryStorage();
    rememberReturnTo("/assinatura?metodo=cartao", 1_000, storage);
    expect(peekReturnTo(2_000, storage)).toEqual({ to: "/assinatura", metodo: "cartao" });
    expect(peekReturnTo(2_000, storage)).toEqual({ to: "/assinatura", metodo: "cartao" });
    expect(consumeReturnTo(2_000, storage)).toEqual({ to: "/assinatura", metodo: "cartao" });
    expect(peekReturnTo(2_000, storage)).toBeNull();
    rememberReturnTo("/assinatura", 1_000, storage);
    expect(peekReturnTo(1_000 + RETURN_TO_TTL_MS + 1, storage)).toBeNull();
    storage.setItem(RETURN_TO_STORAGE_KEY, JSON.stringify({ path: "https://evil.example", at: 1_000 }));
    expect(peekReturnTo(2_000, storage)).toBeNull();
  });
});
