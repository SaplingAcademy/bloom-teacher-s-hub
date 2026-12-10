import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { isExploreBlockedHost } from "../src/lib/explore-host";

describe("billing visual exploration", () => {
  test("never served on the official domain", () => {
    expect(isExploreBlockedHost("bloomtool.com.br")).toBe(true);
    expect(isExploreBlockedHost("WWW.bloomtool.com.br.")).toBe(true);
    expect(isExploreBlockedHost("localhost")).toBe(false);
    expect(isExploreBlockedHost("bloom-teacher-s-hub-git-x.vercel.app")).toBe(false);
  });

  test("uses only the original artwork, byte-identical", () => {
    expect(readdirSync("public/explore/billing")).toEqual(["original.webp"]);
    const sha = createHash("sha256").update(readFileSync("public/explore/billing/original.webp")).digest("hex");
    expect(sha).toBe("d6e1bc74acf5002c726c7e74ae198e4ca0b30e8b2e930702e09d691648b32403");
    const src = readFileSync("src/components/explore/BillingExplorations.tsx", "utf8");
    expect(src).not.toMatch(/filter:|mix-blend|backdrop-blur|grayscale|sepia|hue-rotate/);
  });

  test("CTAs are inert and nothing reaches billing", () => {
    const src = readFileSync("src/components/explore/BillingExplorations.tsx", "utf8");
    const imports = src.split("\n").filter((l) => l.startsWith("import ")).join("\n");
    expect(imports).not.toMatch(/supabase|abacatepay|checkout\.server|billing\/(?!checkout-return|pro-plan)/i);
    expect(src).not.toMatch(/startProCheckout|fetch\(|useMutation|useQuery/);
    expect(src).toMatch(/data-preview-cta/);
  });
});
