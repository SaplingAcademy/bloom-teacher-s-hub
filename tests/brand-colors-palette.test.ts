import { describe, expect, it } from "vitest";
import { BRAND_COLOR_PALETTE, getBrandColorMeta } from "../src/lib/brand-colors";
import { calendarColorMeta } from "../src/lib/calendar-colors";
import { isStudentColorKey } from "../src/lib/student-color";

describe("student identification palette", () => {
  it("shows the six Bloom colors in order, with their names and tones", () => {
    expect(
      Object.values(BRAND_COLOR_PALETTE).map(({ key, label, swatchHex }) => [key, label, swatchHex]),
    ).toEqual([
      ["default", "Verde Floresta", "#193D2B"],
      ["olive", "Verde Oliva", "#829447"],
      ["terracotta", "Terracota", "#C46845"],
      ["sand", "Mostarda", "#D5AD50"],
      ["sage", "Azul Petróleo", "#38768A"],
      ["moss", "Malva", "#94718E"],
    ]);
  });

  it("keeps every saved key valid (no data migration), unknown keys fall back to the default", () => {
    for (const key of ["default", "moss", "sage", "terracotta", "sand", "olive"]) {
      expect(isStudentColorKey(key)).toBe(true);
      expect(getBrandColorMeta(key).key).toBe(key);
    }
    expect(getBrandColorMeta("unknown").key).toBe("default");
  });

  it("the calendar uses the same tones for the shared keys", () => {
    expect(calendarColorMeta("olive")?.swatchHex).toBe("#829447");
    expect(calendarColorMeta("sage")?.swatchHex).toBe("#38768A");
    expect(calendarColorMeta("moss")?.swatchHex).toBe("#94718E");
  });
});
